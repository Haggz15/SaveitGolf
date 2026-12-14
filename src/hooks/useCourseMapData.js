import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Keyboard, Platform } from 'react-native';
import * as Location from 'expo-location';
import { stateCenters, allStateAbbreviations } from '../data/courses';
import { dedupeCourseResults, getCourseById, searchCourses, RateLimitError, ApiKeyError } from '../services/golfCourseApi';
import { getPostsForCourse, isMainEighteenAlias, normalizeNineName, updatePostCoordinates } from '../services/posts';
import { geocodeCourseCoordinates, reverseGeocode } from '../services/geocoding';
import { saveCourseLocation, CourseAlreadyPinnedError } from '../services/courseLocations';
import { getMyCourses, updateMyCourseCoordinates, getSavedCourseCoordinates } from '../services/myCourses';
import { getFriendMyCourses } from '../services/friendMap';
import { getCourseRankings, sortCoursesByRanking } from '../services/courseRankings';
import { getAllCoursesInState } from '../services/stateCourses';
import { courseHasValidCoordinates } from '../utils/mapCoords';
import { haversineMiles } from '../utils/distance';
import { isCustomCourseId } from '../services/customCourses';
import { getStateZoomCenter, zoomLevelToDelta, STATE_ZOOM_LEVEL } from '../utils/stateZoomCenters';

// Zoomed-out default view — the whole contiguous US, so the map opens on the
// Level 1 "50 state pins, no course data" view described in the map's
// zoom-based loading system (see ZOOM_LEVEL below).
export const US_INITIAL_REGION = {
  latitude: 39.5,
  longitude: -98.35,
  latitudeDelta: 32,
  longitudeDelta: 55,
};

// How far out the map is allowed to zoom via the in-app zoom-out control.
export const MAX_MAP_DELTA = 45;

export const USER_LOCATION_FOCUS_DELTA = 2;

// How tight the map zooms in when a search result or feed course is
// focused/selected.
export const SEARCH_FOCUS_DELTA = 0.02;
export const STATE_FOCUS_DELTA = 4;
const SEARCH_DEBOUNCE_MS = 400;

// How long the feed course-name-tap flow waits, once the flag is down,
// before showing the "View Holes and Shots" popup card.
const FEED_POPUP_DELAY_MS = 1000;

export const MAP_FILTERS = { NEAR: 'near', PLAYED: 'played' };

// "Courses Near Me" radius, and how many of the closest state centroids to
// pull courses from — the app has no state-boundary polygons, so loading a
// few neighbors covers a user near a border whose 30-mile circle spills over.
export const NEAR_ME_RADIUS_MILES = 30;
const NEAR_ME_STATE_COUNT = 3;
// Roughly a 30-mile radius on screen (1° latitude ≈ 69 miles), with margin.
const NEAR_ME_FOCUS_DELTA = 1;

// Two zoom tiers: COUNTRY (full US view — 50 one-per-state pins, no course
// data) and everything more zoomed-in, where the search bar takes over.
// golfcourseapi.com can't be searched reliably by state name (it returns
// mismatched results), so there's no bulk "load every course in this state"
// step anymore — courses only appear on the map via search or the "Played"
// filter.
export const ZOOM_LEVEL = { COUNTRY: 'country', STATE: 'state', REGION: 'region' };
const COUNTRY_ZOOM_DELTA = 15;
const STATE_ZOOM_DELTA = 1.2;

// RN's Alert.alert is a no-op on web, so web gets window.alert instead.
function showAlert(title, message) {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n\n${message}`);
  } else {
    Alert.alert(title, message);
  }
}

function getZoomLevel(region) {
  if (region.latitudeDelta >= COUNTRY_ZOOM_DELTA) return ZOOM_LEVEL.COUNTRY;
  if (region.latitudeDelta >= STATE_ZOOM_DELTA) return ZOOM_LEVEL.STATE;
  return ZOOM_LEVEL.REGION;
}

// The app has no state-boundary polygons, so "which state is the map
// centered on" is approximated as the nearest state centroid to the
// viewport center — accurate enough once the viewport is state-sized or smaller.
function nearestState(region) {
  let best = null;
  let bestDist = Infinity;
  for (const abbr of allStateAbbreviations) {
    const c = stateCenters[abbr];
    const d = Math.hypot(c.lat - region.latitude, c.lng - region.longitude);
    if (d < bestDist) {
      bestDist = d;
      best = abbr;
    }
  }
  return best;
}

// The `count` state centroids closest to `point`, nearest first.
function nearestStates(point, count) {
  return allStateAbbreviations
    .map((abbr) => ({
      abbr,
      d: Math.hypot(stateCenters[abbr].lat - point.latitude, stateCenters[abbr].lng - point.longitude),
    }))
    .sort((a, b) => a.d - b.d)
    .slice(0, count)
    .map((s) => s.abbr);
}

// Platform-agnostic course map state/logic (zoom-based state loading, course
// selection, search, and the played-courses filter). Both MapScreen.js
// (react-native-maps) and MapScreen.web.js (react-leaflet) drive this same
// hook and only differ in how they render the map surface and markers.
const normName = (value) => (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const courseKey = (c) => `${normName(c.name)}|${normName(c.city)}`;

// Best-guess position for a search result: its own coordinates when the API
// gave some, otherwise its state's center. Null when neither is known.
function approxCoords(course) {
  if (courseHasValidCoordinates(course)) return { lat: course.lat, lng: course.lng };
  // stateCenters only covers US states; an Australian "WA" isn't Washington.
  const country = (course.country ?? '').toLowerCase();
  const inUS = !country || country === 'usa' || country === 'us' || country.includes('united states');
  const center = inUS && course.state ? stateCenters[course.state.toUpperCase()] : null;
  return center ? { lat: center.lat, lng: center.lng } : null;
}

// Orders course search results: courses the user has played first (any
// played course whose name contains the query is added even if the API
// didn't return it), then the rest nearest-first from the user's location.
// Courses with no known location go last. Without a location fix the API's
// order is kept after the played courses.
export function rankSearchResults(results, query, playedCourses = [], origin = null) {
  const q = normName(query);
  const playedIds = new Set(playedCourses.map((c) => c.id).filter(Boolean));
  const playedKeys = new Set(playedCourses.map(courseKey));
  const isPlayed = (c) => (c.id && playedIds.has(c.id)) || playedKeys.has(courseKey(c));

  const played = [];
  const seen = new Set();
  for (const c of results) {
    if (isPlayed(c)) {
      played.push({ ...c, played: true });
      seen.add(c.id ?? courseKey(c));
      seen.add(courseKey(c));
    }
  }
  if (q) {
    for (const c of playedCourses) {
      if (!normName(c.name).includes(q)) continue;
      if (seen.has(c.id) || seen.has(courseKey(c))) continue;
      played.push({ ...c, played: true });
      seen.add(c.id ?? courseKey(c));
      seen.add(courseKey(c));
    }
  }

  const distance = (c) => {
    if (!origin) return 0;
    const at = approxCoords(c);
    return at ? haversineMiles(origin.latitude, origin.longitude, at.lat, at.lng) : Infinity;
  };
  const rest = results
    .filter((c) => !isPlayed(c))
    .map((c, index) => ({ c, index, d: distance(c) }))
    .sort((a, b) => a.d - b.d || a.index - b.index)
    .map(({ c }) => c);

  return [...played, ...rest];
}

export function useCourseMapData({
  navigation,
  routeFocusCourse,
  routeTimestamp,
  routeZoomToState,
  routeZoomToStateTimestamp,
  routeViewFriendUserId,
  routeViewFriendUsername,
  routeViewFriendName,
  routeViewFriendTimestamp,
  routeDropPinCourseName,
  routeDropPinTimestamp,
  userId,
} = {}) {
  const [region, setRegionState] = useState(US_INITIAL_REGION);
  // Set when the hook wants the map to jump somewhere outside of user
  // panning (initial location fix, a state pin tap, a search result, or a
  // feed course focus). Each platform watches this and drives its own map's
  // recenter API off of it.
  const [focusRegion, setFocusRegion] = useState(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  // Set when golfcourseapi.com rejects our API key (HTTP 401) — distinct
  // from a real zero-result search so the UI can say what's actually wrong
  // instead of quietly showing "No courses found" (see GOLF_COURSE_API_KEY
  // in .env / Netlify environment variables).
  const [apiKeyError, setApiKeyError] = useState(false);
  // Set on any search failure that isn't specifically a rate limit or a bad
  // API key (a network error, a non-2xx we don't otherwise recognize) — so
  // the "temporarily unavailable" banner still shows instead of the search
  // silently coming back empty with no explanation.
  const [searchUnavailable, setSearchUnavailable] = useState(false);
  const [locationDenied, setLocationDenied] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null); // { holes, loading, error }
  // The pin dropped when a course name is tapped from the feed — separate
  // from selectedCourse since it's a passive labeled pin (no detail fetch,
  // no popup card), shown alongside whatever the current filter renders.
  const [feedFocusPin, setFeedFocusPin] = useState(null);
  // Set (after a 1s delay, once the flag is down) by the routeZoomToState
  // effect below — drives the bottom-of-map "View Holes and Shots" popup.
  // Unlike the old courseAutoNavigate flow, this never auto-dismisses or
  // auto-navigates anywhere on its own; it only closes when the user taps
  // elsewhere on the map (dismissFeedCoursePopup) or taps its own button
  // (goToCourseDetailFromFeedPopup).
  const [feedCoursePopup, setFeedCoursePopup] = useState(null);
  // Defaults to the user's saved courses (My Courses) — the map opens
  // showing only those pins rather than an empty "All Courses" view.
  const [filter, setFilter] = useState(MAP_FILTERS.PLAYED);
  const [userLocation, setUserLocation] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const searchDebounceRef = useRef(null);
  const searchRequestIdRef = useRef(0);
  const courseDetailRequestIdRef = useRef(0);
  // My Courses (the user's own my_courses table) is a permanent map layer —
  // it's fetched on mount and shown regardless of the ALL/PLAYED filter or
  // zoom level (see visibleCourses below), not gated behind the filter the
  // way it used to be. `myCoursesRefreshKey` lets a screen force a refetch
  // (e.g. on tab focus) so a course added elsewhere in the app shows up on
  // the map without needing a reload.
  const [myCoursesList, setMyCoursesList] = useState([]);
  const [myCoursesLoading, setMyCoursesLoading] = useState(false);
  const [myCoursesLoaded, setMyCoursesLoaded] = useState(false);
  const [myCoursesRefreshKey, setMyCoursesRefreshKey] = useState(0);

  const refreshMyCourses = useCallback(() => {
    setMyCoursesRefreshKey((key) => key + 1);
  }, []);

  useEffect(() => {
    if (!userId) {
      setMyCoursesList([]);
      setMyCoursesLoaded(true);
      return;
    }
    let cancelled = false;
    setMyCoursesLoading(true);
    console.log('[useCourseMapData] fetching my_courses for userId:', userId);
    // Rankings are fetched alongside so the Played list (and the pins built
    // from it) follow the user's Course Rankings, best first; a rankings
    // failure just leaves the my_courses order as-is.
    Promise.all([
      getMyCourses(userId),
      getCourseRankings(userId).catch((err) => {
        console.error('[useCourseMapData] failed to load course rankings:', err.message);
        return [];
      }),
    ])
      .then(async ([unsortedRows, rankings]) => {
        const rows = sortCoursesByRanking(unsortedRows, rankings);
        console.log('[useCourseMapData] my_courses rows fetched:', rows.length);
        if (cancelled) return;
        // Rows saved before they had coordinates (or whose address didn't
        // geocode at save time) still need a pin — geocode them now via
        // Nominatim and persist the result so this only happens once.
        const withCoords = [];
        for (const r of rows) {
          let lat = r.latitude;
          let lng = r.longitude;
          if (lat == null || lng == null) {
            console.log(`[useCourseMapData] "${r.courseName}" has no stored coordinates — geocoding`);
            // The my_courses table is world-readable (see schema.sql), so
            // another user may have already geocoded this same course_id —
            // check there before spending a Nominatim request on it.
            const saved = await getSavedCourseCoordinates(r.courseId, r.courseName).catch(() => null);
            const coords = saved ?? (await geocodeCourseCoordinates({
              id: r.courseId || r.id,
              name: r.courseName,
              city: r.city,
              state: r.state,
            }));
            if (coords) {
              lat = coords.lat;
              lng = coords.lng;
              console.log(`[useCourseMapData] geocoded "${r.courseName}":`, coords, '— persisting to my_courses row', r.id);
              updateMyCourseCoordinates(r.id, { latitude: lat, longitude: lng }).catch((err) =>
                console.error(`[useCourseMapData] failed to persist geocoded coordinates for "${r.courseName}":`, err.message)
              );
            } else {
              console.log(`[useCourseMapData] could not geocode "${r.courseName}" — no pin will be shown`);
            }
          }
          if (lat != null && lng != null) {
            withCoords.push({
              id: r.courseId || r.id,
              name: r.courseName,
              city: r.city,
              state: r.state,
              lat,
              lng,
              addedAt: r.createdAt,
            });
          }
        }
        console.log('[useCourseMapData] my_courses ready to render:', withCoords.length, 'of', rows.length, 'rows');
        if (!cancelled) setMyCoursesList(withCoords);
      })
      .catch((err) => {
        console.error('[useCourseMapData] failed to load my courses:', err.message);
        if (!cancelled) setMyCoursesList([]);
      })
      .finally(() => {
        if (!cancelled) {
          setMyCoursesLoading(false);
          setMyCoursesLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId, myCoursesRefreshKey]);

  const zoomLevel = useMemo(() => getZoomLevel(region), [region]);
  const currentStateAbbr = useMemo(
    () => (zoomLevel === ZOOM_LEVEL.COUNTRY ? null : nearestState(region)),
    [zoomLevel, region]
  );

  // "Courses Near Me" layer — every course this app knows about (all users'
  // my_courses/posts/scorecards, via getAllCoursesInState) in the few states
  // closest to `nearMeOrigin`, the location captured when the pill was
  // tapped. Narrowed to NEAR_ME_RADIUS_MILES in visibleCourses below.
  const [nearMeOrigin, setNearMeOrigin] = useState(null);
  const [nearbyCoursesList, setNearbyCoursesList] = useState([]);
  const [nearMeLoading, setNearMeLoading] = useState(false);

  useEffect(() => {
    if (filter !== MAP_FILTERS.NEAR || !nearMeOrigin) {
      setNearbyCoursesList([]);
      return;
    }
    let cancelled = false;
    setNearMeLoading(true);
    Promise.all(nearestStates(nearMeOrigin, NEAR_ME_STATE_COUNT).map((abbr) => getAllCoursesInState(abbr)))
      .then((perState) => {
        if (!cancelled) setNearbyCoursesList(perState.flat());
      })
      .catch((err) => {
        console.error('[useCourseMapData] failed to load nearby courses:', err.message);
        if (!cancelled) setNearbyCoursesList([]);
      })
      .finally(() => {
        if (!cancelled) setNearMeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, nearMeOrigin]);

  const stateMarkers = useMemo(
    () =>
      allStateAbbreviations.map((abbr) => ({
        abbr,
        name: stateCenters[abbr].name,
        lat: stateCenters[abbr].lat,
        lng: stateCenters[abbr].lng,
      })),
    []
  );

  // Try to recenter on the user's location (state-zoom) so the app opens
  // showing their own area's courses when permission is granted; otherwise
  // it stays on the Level 1 full-US view.
  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationDenied(true);
        return;
      }
      try {
        const position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const { latitude, longitude } = position.coords;
        const nextRegion = {
          latitude,
          longitude,
          latitudeDelta: USER_LOCATION_FOCUS_DELTA,
          longitudeDelta: USER_LOCATION_FOCUS_DELTA,
        };
        setRegionState(nextRegion);
        setFocusRegion({ ...nextRegion, key: `user-${Date.now()}` });
        setUserLocation({ latitude, longitude });
      } catch (err) {
        console.warn('Could not get current location:', err.message);
      }
    })();
  }, []);

  // "Courses Near Me" pill — always takes a fresh fix rather than reusing
  // userLocation from mount, since the user may have moved since. On a
  // denied permission (or no fix) the filter is left unchanged.
  const selectNearMe = useCallback(async () => {
    const alertNoLocation = (message) => showAlert('Location unavailable', message);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationDenied(true);
        alertNoLocation('Allow location access in Settings to see courses near you.');
        return;
      }
      setLocationDenied(false);
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude } = position.coords;
      const nextRegion = {
        latitude,
        longitude,
        latitudeDelta: NEAR_ME_FOCUS_DELTA,
        longitudeDelta: NEAR_ME_FOCUS_DELTA,
      };
      setUserLocation({ latitude, longitude });
      setNearMeOrigin({ latitude, longitude });
      setFilter(MAP_FILTERS.NEAR);
      setRegionState(nextRegion);
      setFocusRegion({ ...nextRegion, key: `near-me-${Date.now()}` });
    } catch (err) {
      console.warn('[useCourseMapData] Courses Near Me could not get location:', err.message);
      alertNoLocation('Could not get your current location. Please try again.');
    }
  }, []);

  const handleSelectCourse = useCallback((course) => {
    // Guards against rapid successive marker taps firing overlapping detail
    // requests — only the latest tap's response is applied.
    const requestId = ++courseDetailRequestIdRef.current;
    setSelectedCourse(course);
    setSelectedDetail({ loading: true });
    // A marker tap opens CoursePopupCard, which occupies the same bottom-of-
    // map slot as the feed course-tap popup — clear the latter so they never
    // stack on top of each other.
    setFeedCoursePopup(null);
    // Hand-added (custom_courses) and id-less courses have nothing to look
    // up on golfcourseapi.com — skip straight to the post count below.
    const tees = !course.id || isCustomCourseId(course.id) ? Promise.resolve(null) : getCourseById(course.id);
    tees
      .then((detail) => {
        if (requestId !== courseDetailRequestIdRef.current) return;
        if (!detail) {
          setSelectedDetail((prev) => ({ ...prev, loading: false }));
          return;
        }
        const primaryTee = detail.tees?.male?.[0] ?? detail.tees?.female?.[0] ?? null;
        setSelectedDetail((prev) => ({
          ...prev,
          loading: false,
          holes: primaryTee?.number_of_holes ?? null,
          par: primaryTee?.par_total ?? null,
        }));
      })
      .catch((err) => {
        if (requestId !== courseDetailRequestIdRef.current) return;
        const message = err instanceof RateLimitError ? 'Daily limit reached' : 'Unavailable';
        setSelectedDetail((prev) => ({ ...prev, loading: false, error: message }));
      });

    // Separate fetch (and merged into selectedDetail independently of the
    // tee-data request above) so a slow/failed golfcourseapi.com lookup
    // never blocks which nines show up in the popup, and vice versa.
    getPostsForCourse({ courseId: course.id, courseName: course.name })
      .then((posts) => {
        if (requestId !== courseDetailRequestIdRef.current) return;
        // Main-18 names like "Old Course" or "Front 9" aren't nines (see isMainEighteenAlias).
        // Spellings of one nine ("Falls", "Falls 9") show once, under the first seen.
        const byKey = new Map();
        posts.forEach(({ compositeName: name }) => {
          if (name && !isMainEighteenAlias(name) && !byKey.has(normalizeNineName(name))) {
            byKey.set(normalizeNineName(name), name);
          }
        });
        const nines = [...byKey.values()];
        setSelectedDetail((prev) => ({ ...prev, nines, postCount: posts.length }));
      })
      .catch((err) => {
        console.error('Failed to load posts for course map popup:', err);
      });
  }, []);

  // The Golf Course API's search endpoint doesn't return usable coordinates,
  // so a course picked from a search result (or matched from a feed post)
  // needs to be geocoded via OpenStreetMap/Nominatim before the map can zoom
  // to it and drop its pin. If geocoding comes up empty, the course is still
  // selected (its detail popup has everything it needs without coordinates)
  // — the map just doesn't move and no pin is placed.
  const focusCourseWithCoordinates = useCallback(
    async (course, regionKey) => {
      let resolved = course;
      if (!courseHasValidCoordinates(resolved)) {
        const coords = await geocodeCourseCoordinates(resolved);
        if (coords) resolved = { ...resolved, ...coords };
      }
      if (courseHasValidCoordinates(resolved)) {
        const nextRegion = {
          latitude: resolved.lat,
          longitude: resolved.lng,
          latitudeDelta: SEARCH_FOCUS_DELTA,
          longitudeDelta: SEARCH_FOCUS_DELTA,
        };
        setRegionState(nextRegion);
        setFocusRegion({ ...nextRegion, key: regionKey });
      } else {
        console.warn(`[useCourseMapData] no coordinates found for "${resolved.name}" — showing popup without moving the map`);
      }
      handleSelectCourse(resolved);
    },
    [handleSelectCourse]
  );

  // Feed's per-post state badge navigates here with a course to focus on
  // (see FeedScreen.handleStatePress). If the post didn't have stored
  // coordinates, look the course up by name via the Golf Course API and then
  // geocode it before dropping the pin.
  useEffect(() => {
    if (!routeFocusCourse) return;
    let cancelled = false;

    (async () => {
      let course = routeFocusCourse;
      if (!courseHasValidCoordinates(course)) {
        try {
          const results = await searchCourses(course.name);
          const match =
            results.find(
              (c) => c.state && course.state && c.state.toUpperCase() === course.state.toUpperCase()
            ) ?? results[0];
          if (match) {
            course = { ...match, id: course.id ?? match.id, name: course.name || match.name };
          }
        } catch (err) {
          console.error(`[useCourseMapData] course lookup failed for "${course.name}":`, err.message);
        }
      }
      if (cancelled) return;
      await focusCourseWithCoordinates(course, `feed-${course.id ?? course.name}-${routeTimestamp}`);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeFocusCourse, routeTimestamp]);

  // Feed's course-name tap (see FeedScreen.handleCoursePress). Two stages:
  // (1) zoom to the course's whole state at STATE_ZOOM_LEVEL (7) — using a
  // small set of specified centers for a few states and each other state's
  // capital otherwise (see stateZoomCenters) — and drop the flag pin at the
  // course's exact coordinates (already on the post, or geocoded via
  // Nominatim as a fallback) without re-focusing the camera on it, so the
  // state stays fully visible; (2) once the flag is down, wait
  // FEED_POPUP_DELAY_MS and then show the "View Holes and Shots" popup card
  // (`feedCoursePopup`) — which, unlike the old courseAutoNavigate flow,
  // never auto-dismisses or auto-navigates; the user decides whether/when to
  // go to Course Detail (see goToCourseDetailFromFeedPopup) or dismiss it
  // (dismissFeedCoursePopup). A post with no stored coordinates that
  // successfully geocodes gets them written back (see updatePostCoordinates)
  // so the next tap on it skips straight to placing the pin.
  useEffect(() => {
    if (!routeZoomToState) return;
    let cancelled = false;
    let popupTimer = null;

    const center = getStateZoomCenter(routeZoomToState.state);
    if (center) {
      const delta = zoomLevelToDelta(STATE_ZOOM_LEVEL);
      const nextRegion = {
        latitude: center.lat,
        longitude: center.lng,
        latitudeDelta: delta,
        longitudeDelta: delta,
      };
      setRegionState(nextRegion);
      setFocusRegion({ ...nextRegion, key: `feed-state-${routeZoomToState.state}-${routeZoomToStateTimestamp}` });
    } else {
      console.warn(`[useCourseMapData] no zoom center found for state "${routeZoomToState.state}"`);
    }

    setFeedCoursePopup(null);

    (async () => {
      let { lat, lng } = routeZoomToState;
      const hadStoredCoordinates = courseHasValidCoordinates({ lat, lng });
      // Feed posts don't always carry stored coordinates — geocode the
      // course via Nominatim so the pin can still be placed exactly. Passing
      // city (when known) alongside name/state is what makes this match
      // reliably — see geocodeQueryChain in services/geocoding.js.
      if (!hadStoredCoordinates && routeZoomToState.courseName) {
        const coords = await geocodeCourseCoordinates({
          id: routeZoomToState.courseId || `${routeZoomToState.courseName}-${routeZoomToState.state}`,
          name: routeZoomToState.courseName,
          city: routeZoomToState.city,
          state: routeZoomToState.state,
        });
        if (coords) {
          lat = coords.lat;
          lng = coords.lng;
        }
      }
      if (cancelled) return;

      if (courseHasValidCoordinates({ lat, lng })) {
        // Carries the course identity too, so tapping the flag itself can
        // open Course Detail (goToCourseDetailFromFeedPin) without waiting
        // for the popup.
        setFeedFocusPin({
          name: routeZoomToState.courseName,
          lat,
          lng,
          courseId: routeZoomToState.courseId ?? null,
          city: routeZoomToState.city ?? null,
          state: routeZoomToState.state ?? null,
        });
        if (!hadStoredCoordinates && routeZoomToState.postId) {
          updatePostCoordinates(routeZoomToState.postId, lat, lng);
        }
        popupTimer = setTimeout(() => {
          if (cancelled) return;
          setFeedCoursePopup({
            courseId: routeZoomToState.courseId ?? null,
            courseName: routeZoomToState.courseName,
            city: routeZoomToState.city ?? null,
            state: routeZoomToState.state ?? null,
            lat,
            lng,
          });
        }, FEED_POPUP_DELAY_MS);
      } else {
        // Geocoding came up empty — stay at the stage-1 state-wide view
        // rather than dropping a pin at a coordinate that isn't actually
        // this course.
        setFeedFocusPin(null);
      }
    })();

    return () => {
      cancelled = true;
      if (popupTimer) clearTimeout(popupTimer);
    };
  }, [routeZoomToState, routeZoomToStateTimestamp]);

  // Dismisses the popup without navigating anywhere — used when the user
  // taps elsewhere on the map (see MapScreen/MapScreen.web's MapView
  // onPress). The flag pin stays put.
  const dismissFeedCoursePopup = useCallback(() => {
    setFeedCoursePopup(null);
  }, []);

  // The popup's own "View Holes and Shots" button — one of two ways this
  // flow navigates to Course Detail (the other is tapping the flag pin
  // itself, see goToCourseDetailFromFeedPin) now that there's no
  // auto-navigate timer.
  const goToCourseDetailFromFeedPopup = useCallback(() => {
    if (!navigation || !feedCoursePopup) return;
    const info = feedCoursePopup;
    setFeedCoursePopup(null);
    navigation.navigate('CourseDetail', {
      courseId: info.courseId,
      courseName: info.courseName,
      city: info.city,
      state: info.state,
      lat: info.lat,
      lng: info.lng,
    });
  }, [navigation, feedCoursePopup]);

  // Tapping the feed's red flag pin — same destination as the popup's
  // button, but available as soon as the flag drops, before the popup shows.
  const goToCourseDetailFromFeedPin = useCallback(() => {
    if (!navigation || !feedFocusPin) return;
    setFeedCoursePopup(null);
    navigation.navigate('CourseDetail', {
      courseId: feedFocusPin.courseId ?? null,
      courseName: feedFocusPin.name,
      city: feedFocusPin.city ?? null,
      state: feedFocusPin.state ?? null,
      lat: feedFocusPin.lat,
      lng: feedFocusPin.lng,
    });
  }, [navigation, feedFocusPin]);

  // Under PLAYED, the visible set is just My Courses. Under NEAR, it's My
  // Courses plus every known course in the surrounding states (see
  // nearbyCoursesList), all narrowed to those within NEAR_ME_RADIUS_MILES of
  // nearMeOrigin. Each course is tagged `isMine` so callers can color My
  // Courses pins (green) distinctly from the rest without re-deriving it
  // from the filter themselves. `nearMeCount` excludes the selected-course
  // pin added below, which can sit outside the radius.
  const { visibleCourses, nearMeCount } = useMemo(() => {
    const isNear = filter === MAP_FILTERS.NEAR && nearMeOrigin;
    const myIds = new Set(myCoursesList.map((c) => c.id));

    let merged = myCoursesList.map((c) => ({ ...c, isMine: true }));
    if (isNear) {
      const seen = new Set(myIds);
      for (const c of nearbyCoursesList) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        merged.push({ ...c, isMine: false });
      }
      // Nearest first — the Played list's ranking order doesn't apply here.
      merged = merged
        .filter((c) => courseHasValidCoordinates(c))
        .map((c) => ({ c, d: haversineMiles(nearMeOrigin.latitude, nearMeOrigin.longitude, c.lat, c.lng) }))
        .filter(({ d }) => d <= NEAR_ME_RADIUS_MILES)
        .sort((a, b) => a.d - b.d)
        .map(({ c }) => c);
    }
    const count = merged.length;

    // Always keep the selected/focused course pinned and visible on top of
    // whatever's already shown — a search result or a course opened from
    // the feed may not be in the merged list at all, and should still show
    // as a temporary pin alongside it. Skip courses with no coordinates —
    // they can't be placed as a marker and would crash the underlying map
    // (react-native-maps / react-leaflet don't guard this).
    if (
      selectedCourse &&
      courseHasValidCoordinates(selectedCourse) &&
      !merged.some((c) => c.id === selectedCourse.id)
    ) {
      merged.push({ ...selectedCourse, isMine: myIds.has(selectedCourse.id) });
    }
    return { visibleCourses: merged, nearMeCount: count };
  }, [filter, nearMeOrigin, myCoursesList, nearbyCoursesList, selectedCourse]);

  // Tapping a state pin zooms in and resets the search bar to empty/ready
  // for a course-name search — no course data is fetched.
  const handleSelectStateMarker = useCallback((abbr) => {
    const center = stateCenters[abbr];
    if (!center) return;
    const nextRegion = {
      latitude: center.lat,
      longitude: center.lng,
      latitudeDelta: STATE_FOCUS_DELTA,
      longitudeDelta: STATE_FOCUS_DELTA,
    };
    setRegionState(nextRegion);
    setFocusRegion({ ...nextRegion, key: `state-${abbr}-${Date.now()}` });

    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchRequestIdRef.current += 1;
    setSearchQuery('');
    setSearchResults([]);
    setSearching(false);
    courseDetailRequestIdRef.current += 1;
    setSelectedCourse(null);
    setSelectedDetail(null);
  }, []);

  const setRegion = useCallback((nextRegion) => {
    setRegionState(nextRegion);
  }, []);

  const clearSelectedCourse = useCallback(() => {
    courseDetailRequestIdRef.current += 1;
    setSelectedCourse(null);
    setSelectedDetail(null);
  }, []);

  // Viewing a friend's courses — driven either by the map's own Friend
  // Search input (handleSelectFriend, called directly) or by a route param
  // set from another screen's "View [friend]'s Courses on Map" button (the
  // effect below). `showOwnCourses` is a display toggle only (see
  // mapMarkers) — the user's own pins stay loaded underneath regardless so
  // toggling it back on doesn't need a refetch.
  const [friendFilter, setFriendFilter] = useState(null); // { userId, displayName, courses, loading }
  const [showOwnCourses, setShowOwnCourses] = useState(true);

  const loadFriendCourses = useCallback(
    async (profile) => {
      clearSelectedCourse();
      const displayName = profile.username || profile.full_name || 'this golfer';
      // Default to friend-only pins — the user can flip "Courses Played"
      // back on to compare their own pins alongside the friend's.
      setShowOwnCourses(false);
      setFriendFilter({ userId: profile.user_id, displayName, courses: [], loading: true });
      try {
        console.log('Loading courses for friend:', profile.user_id);
        const courses = await getFriendMyCourses(profile.user_id);
        console.log('Friend courses found:', courses?.length);
        setFriendFilter({ userId: profile.user_id, displayName, courses, loading: false });
      } catch (err) {
        console.error("[useCourseMapData] failed to load friend's courses:", err.message);
        setFriendFilter({ userId: profile.user_id, displayName, courses: [], loading: false });
      }
    },
    [clearSelectedCourse]
  );

  const clearFriendFilter = useCallback(() => {
    setFriendFilter(null);
    setShowOwnCourses(true);
    clearSelectedCourse();
  }, [clearSelectedCourse]);

  // Entry point for the "View [friend]'s Courses on Map" button on a
  // profile screen (see OtherUserProfileScreen) — that screen isn't the one
  // driving the map, so it hands off via route params instead of calling
  // loadFriendCourses directly. Keyed on the timestamp (not just the user
  // id) so tapping the button again for the same friend re-triggers it.
  useEffect(() => {
    if (!routeViewFriendUserId) return;
    loadFriendCourses({
      user_id: routeViewFriendUserId,
      username: routeViewFriendUsername,
      full_name: routeViewFriendName,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeViewFriendUserId, routeViewFriendTimestamp]);

  // While a friend filter is active, their courses (tagged `isFriend` so
  // callers can color them green same as `isMine`) replace the state/all-
  // courses layer, but the user's own pins stay in the mix — via the
  // `showOwnCourses` toggle — so the two can be compared side by side rather
  // than the friend's view fully replacing the user's own, as it used to.
  const mapMarkers = useMemo(() => {
    if (!friendFilter) return visibleCourses;
    const own = showOwnCourses ? visibleCourses.filter((c) => c.isMine) : [];
    const friends = friendFilter.courses.map((c) => ({ ...c, isMine: false, isFriend: true }));
    return [...own, ...friends];
  }, [friendFilter, showOwnCourses, visibleCourses]);

  // Kept in refs so the debounced search below reads the latest values
  // without re-creating handleSearchQueryChange on every location/list change.
  const myCoursesRef = useRef(myCoursesList);
  myCoursesRef.current = myCoursesList;
  const userLocationRef = useRef(userLocation);
  userLocationRef.current = userLocation;

  // Searches by course name only — the text the user typed is sent straight
  // through as golfcourseapi.com's search_query, unscoped to any state. The
  // results are then ranked (see rankSearchResults): courses the user has
  // played first, then everything else nearest-first.
  const handleSearchQueryChange = useCallback((text) => {
    setSearchQuery(text);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);

    const trimmed = text.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    searchDebounceRef.current = setTimeout(async () => {
      const requestId = ++searchRequestIdRef.current;
      setSearching(true);
      try {
        const results = await searchCourses(trimmed);
        if (requestId === searchRequestIdRef.current) {
          setSearchResults(
            rankSearchResults(dedupeCourseResults(results), trimmed, myCoursesRef.current, userLocationRef.current)
          );
          setQuotaExceeded(false);
          setApiKeyError(false);
          setSearchUnavailable(false);
        }
      } catch (err) {
        console.error('[useCourseMapData] search failed:', err.message);
        if (requestId === searchRequestIdRef.current) {
          setSearchResults([]);
          if (err instanceof RateLimitError) {
            setQuotaExceeded(true);
          } else if (err instanceof ApiKeyError) {
            setApiKeyError(true);
          } else {
            setSearchUnavailable(true);
          }
        }
      } finally {
        if (requestId === searchRequestIdRef.current) setSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);
  }, []);

  const clearSearch = useCallback(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchRequestIdRef.current += 1;
    setSearchQuery('');
    setSearchResults([]);
    setSearching(false);
  }, []);

  // Search results, pins, the Near Me list and the Played dropdown are all
  // pin-first: close the search, fly the map to the course and open its
  // popup card (name, post count, "View Course"). Only a course name tapped
  // inside a post goes straight to Course Detail.
  const focusCourseOnMap = useCallback(
    (course) => {
      if (!course) return;
      Keyboard.dismiss();
      clearSearch();
      focusCourseWithCoordinates(course, `course-${course.id ?? course.name}-${Date.now()}`);
    },
    [clearSearch, focusCourseWithCoordinates]
  );

  const handleSelectSearchResult = focusCourseOnMap;
  const handleSelectPlayedCourse = focusCourseOnMap;

  const goToCourseDetail = useCallback(() => {
    if (!selectedCourse || !navigation) return;
    const course = selectedCourse;
    clearSelectedCourse();
    navigation.navigate('CourseDetail', {
      courseId: course.id,
      courseName: course.name,
      city: course.city,
      state: course.state,
    });
  }, [selectedCourse, navigation, clearSelectedCourse]);

  // "Drop pin on map" mode, entered from a hand-typed course's Course Detail
  // page (no API coordinates — see CourseDetailScreen.handleDropPin). Each map
  // tap moves the candidate pin; confirming saves it as the course's shared
  // location (course_locations), then returns to that course's page.
  const [pinDrop, setPinDrop] = useState(null); // { courseName, candidate: { lat, lng } | null, saving }

  useEffect(() => {
    if (!routeDropPinCourseName) return;
    clearSelectedCourse();
    setPinDrop({ courseName: routeDropPinCourseName, candidate: null, saving: false });
    // Keyed on the timestamp so tapping "Drop pin on map" again re-enters the mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeDropPinCourseName, routeDropPinTimestamp]);

  const handlePinDropMapPress = useCallback((coord) => {
    setPinDrop((prev) => (prev && !prev.saving ? { ...prev, candidate: coord } : prev));
  }, []);

  const cancelPinDrop = useCallback(() => setPinDrop(null), []);

  const confirmPinDrop = useCallback(async () => {
    if (!pinDrop?.candidate || pinDrop.saving || !userId) return;
    const { courseName, candidate } = pinDrop;
    setPinDrop((prev) => prev && { ...prev, saving: true });
    // City/state are a nice-to-have for the course page's header — a
    // reverse-geocoding failure never blocks saving the pin itself.
    const place = await reverseGeocode(candidate.lat, candidate.lng).catch(() => null);
    try {
      const saved = await saveCourseLocation(userId, {
        courseName,
        lat: candidate.lat,
        lng: candidate.lng,
        city: place?.city,
        state: place?.state,
      });
      setPinDrop(null);
      refreshMyCourses();
      navigation?.navigate('CourseDetail', {
        courseId: null,
        courseName,
        city: saved.city,
        state: saved.state,
        lat: saved.lat,
        lng: saved.lng,
      });
    } catch (err) {
      console.error('[useCourseMapData] failed to save course pin:', err.message);
      setPinDrop((prev) => prev && { ...prev, saving: false });
      showAlert(
        'Could not save pin',
        err instanceof CourseAlreadyPinnedError ? err.message : 'Please check your connection and try again.'
      );
    }
  }, [pinDrop, userId, navigation, refreshMyCourses]);

  return {
    region,
    setRegion,
    focusRegion,
    zoomLevel,
    stateMarkers,
    currentStateAbbr,
    currentStateName: currentStateAbbr ? stateCenters[currentStateAbbr].name : null,
    handleSelectStateMarker,
    visibleCourses,
    mapMarkers,
    friendFilter,
    showOwnCourses,
    setShowOwnCourses,
    loadFriendCourses,
    clearFriendFilter,
    quotaExceeded,
    apiKeyError,
    searchUnavailable,
    locationDenied,
    selectedCourse,
    selectedDetail,
    handleSelectCourse,
    clearSelectedCourse,
    goToCourseDetail,
    feedFocusPin,
    feedCoursePopup,
    dismissFeedCoursePopup,
    goToCourseDetailFromFeedPopup,
    goToCourseDetailFromFeedPin,
    filter,
    setFilter,
    selectNearMe,
    nearMeCount,
    nearMeLoading,
    myCoursesList,
    myCoursesLoading,
    myCoursesLoaded,
    refreshMyCourses,
    userLocation,
    searchQuery,
    searchResults,
    searching,
    handleSearchQueryChange,
    clearSearch,
    handleSelectSearchResult,
    handleSelectPlayedCourse,
    focusCourseOnMap,
    handleSelectCourse,
    pinDrop,
    handlePinDropMapPress,
    cancelPinDrop,
    confirmPinDrop,
  };
}
