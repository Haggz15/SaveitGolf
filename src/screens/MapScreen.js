import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform, TouchableOpacity, Switch, Linking, FlatList, LayoutAnimation } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import CourseSearchBar from '../components/map/CourseSearchBar';
import FriendSearchBar from '../components/map/FriendSearchBar';
import NearMePill from '../components/map/NearMePill';
import StatePushPin from '../components/map/StatePushPin';
import CoursePushPin from '../components/map/CoursePushPin';
import ZoomControls, { ZOOM_CONTROLS_HEIGHT } from '../components/map/ZoomControls';
import CoursesPlayedBadge, { COURSES_PLAYED_BADGE_OFFSET } from '../components/map/CoursesPlayedBadge';
import CoursePopupCard from '../components/map/CoursePopupCard';
import FeedCoursePopupCard from '../components/map/FeedCoursePopupCard';
import MapErrorBoundary from '../components/map/MapErrorBoundary';
import SilentMarkerBoundary from '../components/map/SilentMarkerBoundary';
import { MapWarningBanner } from '../components/map/MapMessageBanner';
import PinDropBanner from '../components/map/PinDropBanner';
import ProfileBackButton from '../components/map/ProfileBackButton';
import Toast from '../components/Toast';
import CourseSearchModal from '../components/profile/CourseSearchModal';
import colors from '../theme/colors';
import { darkSlateMapStyle } from '../theme/mapStyle';
import {
  useCourseMapData,
  US_INITIAL_REGION,
  MAX_MAP_DELTA,
  MAP_FILTERS,
  ZOOM_LEVEL,
} from '../hooks/useCourseMapData';
import { testApiKey, testApiCall } from '../services/golfCourseApi';
import { useAuth } from '../context/AuthContext';
import { useFriendMapProfileBack } from '../hooks/useFriendMapProfileBack';
import { addSearchedCourse, addManualCourse } from '../services/myCourses';
import { filterCoursesWithValidCoordinates } from '../utils/mapCoords';
import { toTitleCase } from '../utils/titleCase';
import { isCustomCourseId } from '../services/customCourses';

const ZOOM_MIN_DELTA = 0.01;
const ZOOM_MAX_DELTA = MAX_MAP_DELTA;

// react-native-maps fires marker/map event handlers outside a normal React
// render pass — an error thrown inside one can leave the native map view in
// a broken state rather than being caught the usual way. Catching and
// logging here keeps a bad tap from freezing the map.
function guard(fn) {
  return (...args) => {
    try {
      return fn(...args);
    } catch (err) {
      console.error('[MapScreen] map event handler threw:', err);
    }
  };
}

// A course with no (or invalid) coordinates can't be placed as a marker —
// rendering one with a null/NaN/out-of-range lat/lng crashes the map, so
// it's filtered out here as a last line of defense and logged (courses are
// already filtered when loaded in useCourseMapData, but this keeps the map
// safe against any other source of course data too, e.g. friendFilter).
function withCoords(courses, context) {
  return filterCoursesWithValidCoordinates(courses, context);
}

// Width of the right-side course list panel; the zoom controls and played
// badge shift left by this much while it's showing so they stay tappable.
const COURSE_LIST_PANEL_WIDTH = 150;
// The course list shows about five rows (one or two lines of 11pt text each)
// and scrolls inside the panel for the rest.
const COURSE_LIST_VISIBLE_ROWS = 5;
const COURSE_LIST_ROW_HEIGHT = 38;

function CourseMarker({ course, highlighted, onPress }) {
  return (
    <Marker
      coordinate={{ latitude: course.lat, longitude: course.lng }}
      onPress={() => onPress(course)}
      tracksViewChanges={highlighted}
      zIndex={highlighted ? 10 : 1}
    >
      {/* Another golfer's courses (opened from their profile) are green;
          the user's own stay the standard red. */}
      <CoursePushPin color={course.isFriend ? colors.green : '#c0001a'} size={highlighted ? 40 : 28} />
    </Marker>
  );
}

// Standard marker icon size (see CourseMarker's non-highlighted case) — the
// feed-focus pin below is sized relative to this.
const NORMAL_MARKER_ICON_SIZE = 28;
const FEED_FOCUS_ICON_SIZE = Math.round(NORMAL_MARKER_ICON_SIZE * 1.5);

// The pin dropped when a course name is tapped from the feed (see
// useCourseMapData's routeZoomToState handling) — a red flag, 1.5x the size
// of a normal course pin, with the course name shown as a permanently
// visible label underneath rather than a tap-to-reveal callout. Tapping it
// opens Course Detail when `onPress` is given (the feed pin, not the
// pin-drop candidate). zIndex 15 keeps it above every CourseMarker
// (1, or 10 highlighted) so it wins the tap where they overlap, and the
// inner View passes touches through to the Marker.
function FeedFocusMarker({ pin, onPress }) {
  return (
    <Marker
      coordinate={{ latitude: pin.lat, longitude: pin.lng }}
      anchor={{ x: 0.5, y: 1 }}
      onPress={onPress ? () => onPress(pin) : undefined}
      tracksViewChanges={false}
      zIndex={15}
    >
      <View style={styles.feedFocusMarker} pointerEvents="none">
        <Ionicons name="flag" size={FEED_FOCUS_ICON_SIZE} color={colors.red} />
        <View style={styles.feedFocusLabel}>
          <Text style={styles.feedFocusLabelText} numberOfLines={1}>
            {!pin.courseId || isCustomCourseId(pin.courseId) ? toTitleCase(pin.name) : pin.name}
          </Text>
        </View>
      </View>
    </Marker>
  );
}

// Level 1 (zoomed-out full-US) pin — one per state, centered on that state's
// centroid. Tapping one zooms in and resets the search bar so the user can
// look up a course by name (see useCourseMapData.handleSelectStateMarker) —
// golfcourseapi.com can't be searched reliably by state name, so there's no
// bulk course load here.
function StateMarker({ state, onPress }) {
  return (
    <Marker
      coordinate={{ latitude: state.lat, longitude: state.lng }}
      onPress={() => onPress(state.abbr)}
      tracksViewChanges={false}
      zIndex={1}
    >
      <StatePushPin abbr={state.abbr} />
    </Marker>
  );
}

export default function MapScreen({ navigation, route }) {
  const { user } = useAuth();
  const mapRef = useRef(null);
  const [emptyMyCoursesToast, setEmptyMyCoursesToast] = useState(null);
  const [courseSearchFocused, setCourseSearchFocused] = useState(false);
  const [addCourseVisible, setAddCourseVisible] = useState(false);
  const [courseListHidden, setCourseListHidden] = useState(false);
  // Set only by the Played badge's own × — Courses Near Me never hides it.
  // Cleared when the Map tab regains focus so it can't stay lost for good.
  const [playedBadgeDismissed, setPlayedBadgeDismissed] = useState(false);
  const [friendQueryActive, setFriendQueryActive] = useState(false);
  // The search bars and banners float over the full-screen map; the map's
  // own controls (Courses Near Me, Played badge, zoom, course list) sit just
  // below them, so track how tall that overlay is.
  const insets = useSafeAreaInsets();
  const [overlayHeight, setOverlayHeight] = useState(insets.top + 112);
  const playedEmptyToastShownRef = useRef(false);
  const {
    region,
    setRegion,
    focusRegion,
    zoomLevel,
    stateMarkers,
    handleSelectStateMarker,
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
  } = useCourseMapData({
    navigation,
    routeFocusCourse: route?.params?.focusCourse,
    routeTimestamp: route?.params?.timestamp,
    routeZoomToState: route?.params?.zoomToState,
    routeZoomToStateTimestamp: route?.params?.zoomToStateAt,
    routeViewFriendUserId: route?.params?.viewFriendUserId,
    routeViewFriendUsername: route?.params?.viewFriendUsername,
    routeViewFriendName: route?.params?.viewFriendName,
    routeViewFriendTimestamp: route?.params?.viewFriendAt,
    routeDropPinCourseName: route?.params?.dropPinForCourse,
    routeDropPinTimestamp: route?.params?.dropPinAt,
    userId: user?.id,
  });

  // Back to the profile whose "View [name]'s Courses on Map" opened this
  // friend view; absent for a friend picked in the map's own Friend Search.
  const { showProfileBack, profileBackName, goBackToProfile, clearProfileOrigin } = useFriendMapProfileBack({
    navigation,
    route,
    friendFilter,
    clearFriendFilter,
  });

  // The Played pill's "Add Course" (own map only) saves to my_courses, the
  // same list Profile's Courses Played reads, then refetches the map's copy.
  // Errors bubble to CourseSearchModal, which stays open and alerts.
  async function handleAddPlayedCourse(course) {
    if (!user?.id) return;
    await addSearchedCourse(user.id, course);
    refreshMyCourses();
  }

  async function handleAddManualPlayedCourse(manualCourse) {
    if (!user?.id) return;
    await addManualCourse(user.id, manualCourse);
    refreshMyCourses();
  }

  // The "Played X courses" pill follows whoever's pins the map is showing —
  // a friend's courses while friendFilter is active (e.g. arriving from
  // OtherUserProfileScreen's "View on Map"), otherwise the user's own. Stays
  // up through Courses Near Me (whose list sits below it); hidden only by its
  // own × or while the course search is focused or has a query, so it never
  // sits on top of the search results.
  const playedBadgeCourses = friendFilter ? (friendFilter.loading ? [] : friendFilter.courses) : myCoursesList;
  const showPlayedBadge =
    playedBadgeCourses.length > 0 && !playedBadgeDismissed && !courseSearchFocused && !searchQuery.trim();

  // Right-side list of the courses currently pinned, shown in Courses Near
  // Me or friend-filter mode once markers have loaded. Dismissable via its
  // close button; re-entering either mode brings it back.
  const markerCourses = withCoords(mapMarkers, 'render markers');
  // Zoom sits top-right, below the Played badge while it shows; the course
  // list is laid out to stay clear of it (see courseListSlot).
  const zoomControlsTop = showPlayedBadge ? 12 + COURSES_PLAYED_BADGE_OFFSET : 12;
  const showCourseList =
    !courseListHidden && (filter === MAP_FILTERS.NEAR || !!friendFilter) && markerCourses.length > 0;
  useEffect(() => {
    setCourseListHidden(false);
  }, [filter, friendFilter]);

  // The Map tab stays mounted across tab switches (bottom tab navigators
  // don't unmount screens), so a course added on the Profile tab wouldn't
  // otherwise show up here until the app reloads. Refetching my_courses
  // every time this screen regains focus keeps it in sync without a manual
  // refresh.
  useFocusEffect(
    useCallback(() => {
      console.log('[MapScreen] screen focused — refreshing my_courses');
      refreshMyCourses();
      setPlayedBadgeDismissed(false);
    }, [refreshMyCourses])
  );

  // Debug-only: root-causing the "temporarily unavailable" API error.
  // Remove once resolved.
  useEffect(() => {
    testApiKey();
    testApiCall();
  }, []);

  useEffect(() => {
    if (!focusRegion) return;
    mapRef.current?.animateToRegion(focusRegion, 600);
  }, [focusRegion]);

  useEffect(() => {
    if (!friendFilter || friendFilter.loading || friendFilter.courses.length === 0) return;
    const coords = friendFilter.courses.map((c) => ({ latitude: c.lat, longitude: c.lng }));
    mapRef.current?.fitToCoordinates(coords, {
      edgePadding: { top: overlayHeight + 60, right: 60, bottom: 200, left: 60 },
      animated: true,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendFilter]);

  const hasFitMyCoursesRef = useRef(false);
  useEffect(() => {
    if (myCoursesLoading || myCoursesList.length === 0 || hasFitMyCoursesRef.current) return;
    hasFitMyCoursesRef.current = true;
    const coords = myCoursesList.map((c) => ({ latitude: c.lat, longitude: c.lng }));
    mapRef.current?.fitToCoordinates(coords, {
      edgePadding: { top: overlayHeight + 60, right: 60, bottom: 200, left: 60 },
      animated: true,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myCoursesLoading, myCoursesList]);

  // The only feedback for an empty My Courses list is this bottom toast,
  // not a banner or inline card. Shown once per app session (the ref never
  // resets), since the Map tab stays mounted and refetches on every focus.
  useEffect(() => {
    if (myCoursesLoading || !myCoursesLoaded || myCoursesList.length > 0) return;
    if (playedEmptyToastShownRef.current) return;
    playedEmptyToastShownRef.current = true;
    setEmptyMyCoursesToast('Add courses in your profile to see them here');
  }, [myCoursesLoading, myCoursesLoaded, myCoursesList]);

  const handleZoomIn = () => {
    mapRef.current?.animateToRegion(
      {
        ...region,
        latitudeDelta: Math.max(region.latitudeDelta / 2, ZOOM_MIN_DELTA),
        longitudeDelta: Math.max(region.longitudeDelta / 2, ZOOM_MIN_DELTA),
      },
      300
    );
  };

  const handleZoomOut = () => {
    mapRef.current?.animateToRegion(
      {
        ...region,
        latitudeDelta: Math.min(region.latitudeDelta * 2, ZOOM_MAX_DELTA),
        longitudeDelta: Math.min(region.longitudeDelta * 2, ZOOM_MAX_DELTA),
      },
      300
    );
  };

  // The overlay collapses to just the active search bar while either search
  // has text or a friend's courses are showing, giving the map more room;
  // at rest it shows both bars, and the Courses Near Me pill floats over the
  // map's top-left corner. Each state change that can flip it is wrapped so LayoutAnimation
  // is configured before the update, animating the collapse/expand.
  const courseQueryActive = searchQuery.length > 0;
  const headerCollapsed = courseQueryActive || friendQueryActive || !!friendFilter;
  const showCourseSearch = !headerCollapsed || courseQueryActive;
  const showFriendSearch = !courseSearchFocused && (!headerCollapsed || (!courseQueryActive && (friendQueryActive || !!friendFilter)));

  const animateHeader = () => LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);

  const handleCourseQueryChange = (text) => {
    if ((text.length > 0) !== courseQueryActive) animateHeader();
    handleSearchQueryChange(text);
  };

  const handleClearCourseSearch = () => {
    if (courseQueryActive) animateHeader();
    clearSearch();
  };

  const handleSelectCourseResult = (course) => {
    if (courseQueryActive) animateHeader();
    handleSelectSearchResult(course);
  };

  const handleStateMarkerPress = (abbr) => {
    if (courseQueryActive) animateHeader();
    handleSelectStateMarker(abbr);
  };

  const handleFriendQueryActiveChange = (active) => {
    animateHeader();
    setFriendQueryActive(active);
  };

  const handleSelectFriend = (profile) => {
    animateHeader();
    clearProfileOrigin();
    loadFriendCourses(profile);
  };

  const handleClearFriendFilter = () => {
    animateHeader();
    clearProfileOrigin();
    clearFriendFilter();
  };

  const handleBackToProfile = () => {
    animateHeader();
    goBackToProfile();
  };

  const handleRequestCourse = () => {
    const email = 'saveitgolfapp@gmail.com';
    const subject = 'Course Request';
    const body =
      'Hi SaveitGolf team, I would like to request the following course be added:\n\nCourse Name:\nCity:\nState:\nNumber of Holes:';
    const mailtoUrl = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    Linking.openURL(mailtoUrl);
  };

  // Tapping Courses Near Me again goes back to the default played-courses view.
  const handleNearMePress = () => {
    if (filter === MAP_FILTERS.NEAR) {
      setFilter(MAP_FILTERS.PLAYED);
    } else {
      setCourseListHidden(false);
      selectNearMe();
    }
  };
  const showNearMePill = !headerCollapsed && !courseSearchFocused && !pinDrop;

  return (
    <View style={styles.screen}>
      <View style={styles.mapContainer}>
        <MapErrorBoundary>
          <MapView
            ref={mapRef}
            style={styles.map}
            provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
            userInterfaceStyle="dark"
            customMapStyle={Platform.OS === 'android' ? darkSlateMapStyle : undefined}
            initialRegion={US_INITIAL_REGION}
            showsUserLocation={!locationDenied}
            onRegionChangeComplete={guard(setRegion)}
            onPress={guard((e) => {
              if (pinDrop) {
                const { latitude, longitude } = e.nativeEvent.coordinate;
                handlePinDropMapPress({ lat: latitude, lng: longitude });
              } else if (feedCoursePopup) {
                dismissFeedCoursePopup();
              }
            })}
          >
            {!friendFilter &&
              filter !== MAP_FILTERS.PLAYED &&
              zoomLevel === ZOOM_LEVEL.COUNTRY &&
              stateMarkers.map((state) => (
                <SilentMarkerBoundary key={state.abbr}>
                  <StateMarker state={state} onPress={guard(handleStateMarkerPress)} />
                </SilentMarkerBoundary>
              ))}
            {markerCourses.map((course) => (
              <SilentMarkerBoundary key={`${course.id}-${course.isFriend ? 'friend' : 'mine'}`}>
                <CourseMarker
                  course={course}
                  highlighted={selectedCourse?.id === course.id}
                  onPress={guard(handleSelectCourse)}
                />
              </SilentMarkerBoundary>
            ))}

            {feedFocusPin && (
              <SilentMarkerBoundary>
                <FeedFocusMarker pin={feedFocusPin} onPress={guard(goToCourseDetailFromFeedPin)} />
              </SilentMarkerBoundary>
            )}

            {pinDrop?.candidate && (
              <SilentMarkerBoundary>
                {/* Keyed on position: tracksViewChanges is off, so a moved
                    pin has to remount to redraw. */}
                <FeedFocusMarker
                  key={`${pinDrop.candidate.lat},${pinDrop.candidate.lng}`}
                  pin={{ ...pinDrop.candidate, name: pinDrop.courseName }}
                />
              </SilentMarkerBoundary>
            )}
          </MapView>
        </MapErrorBoundary>

        {/* Map controls, positioned just below the floating search overlay. */}
        <View style={[styles.mapControls, { top: overlayHeight }]} pointerEvents="box-none">
          {showNearMePill && (
            <NearMePill
              active={filter === MAP_FILTERS.NEAR}
              onPress={guard(handleNearMePress)}
              count={nearMeCount}
              loading={nearMeLoading}
            />
          )}

          {showCourseList && (
            // Vertically centered on the map's right edge. The same clearance
            // top and bottom keeps it centered while guaranteeing it stays
            // below the zoom controls; on a short screen the panel shrinks
            // (and scrolls) rather than reaching them. Shared by friend mode
            // and Courses Near Me.
            <View
              style={[styles.courseListSlot, { paddingVertical: zoomControlsTop + ZOOM_CONTROLS_HEIGHT + 12 }]}
              pointerEvents="box-none"
            >
              <View style={styles.courseListPanel}>
                <View style={styles.courseListHeader}>
                  <Text style={styles.courseListTitle}>Courses</Text>
                  <TouchableOpacity
                    onPress={() => setCourseListHidden(true)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close" size={16} color={colors.white} />
                  </TouchableOpacity>
                </View>
                <FlatList
                  data={markerCourses}
                  keyExtractor={(course) => `${course.id}-${course.isFriend ? 'friend' : 'mine'}`}
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      style={[
                        styles.courseListItem,
                        selectedCourse?.id === item.id && styles.courseListItemSelected,
                      ]}
                      onPress={guard(() => focusCourseOnMap(item))}
                      activeOpacity={0.6}
                    >
                      <Text style={styles.courseListItemText} numberOfLines={2}>
                        {item.name}
                      </Text>
                    </TouchableOpacity>
                  )}
                  ItemSeparatorComponent={() => <View style={styles.courseListDivider} />}
                  style={styles.courseList}
                />
              </View>
            </View>
          )}

          {showPlayedBadge && (
            <CoursesPlayedBadge
              courses={playedBadgeCourses}
              onSelectCourse={guard(handleSelectPlayedCourse)}
              onAddCourse={friendFilter ? undefined : () => setAddCourseVisible(true)}
              onDismiss={() => setPlayedBadgeDismissed(true)}
            />
          )}
          <ZoomControls
            onZoomIn={guard(handleZoomIn)}
            onZoomOut={guard(handleZoomOut)}
            style={{ top: zoomControlsTop }}
          />
        </View>

        {selectedCourse && (
          <CoursePopupCard
            course={selectedCourse}
            detail={selectedDetail}
            onClose={clearSelectedCourse}
            onViewHoles={goToCourseDetail}
          />
        )}

        {feedCoursePopup && (
          <FeedCoursePopupCard course={feedCoursePopup} onViewHoles={goToCourseDetailFromFeedPopup} />
        )}
      </View>

      {/* Search bars and banners float over the top of the map (no header
          background), starting just below the status bar. Rendered on
          mount with no zoom-level gating, so the search bar is never hidden
          behind the full-US pin view (see Fix 1). */}
      <View
        style={[styles.overlay, { paddingTop: insets.top + 8 }]}
        pointerEvents="box-none"
        onLayout={(e) => setOverlayHeight(e.nativeEvent.layout.height)}
      >
        {showProfileBack && <ProfileBackButton name={profileBackName} onPress={handleBackToProfile} />}
        {showCourseSearch && (
          <CourseSearchBar
            floating
            query={searchQuery}
            onChangeQuery={handleCourseQueryChange}
            onClear={handleClearCourseSearch}
            results={searchResults}
            searching={searching}
            onSelectResult={handleSelectCourseResult}
            onRequestCourse={handleRequestCourse}
            placeholder="Search for a course"
            onFocus={() => setCourseSearchFocused(true)}
            onBlur={() => setCourseSearchFocused(false)}
          />
        )}
        {showFriendSearch && (
          <FriendSearchBar
            currentUserId={user?.id}
            onSelectFriend={handleSelectFriend}
            onActiveChange={handleFriendQueryActiveChange}
          />
        )}
        {friendFilter && (
          <View style={styles.friendBanner}>
            <Ionicons name="golf-outline" size={16} color={colors.white} />
            <Text style={styles.friendBannerText} numberOfLines={1}>
              {friendFilter.loading
                ? `Loading ${friendFilter.displayName}'s courses…`
                : friendFilter.courses.length > 0
                ? `Viewing ${friendFilter.displayName}'s courses`
                : `${friendFilter.displayName} hasn't added any courses yet`}
            </Text>
            <View style={styles.friendBannerToggle}>
              <Text style={styles.friendBannerToggleLabel}>Courses Played</Text>
              <Switch
                value={showOwnCourses}
                onValueChange={setShowOwnCourses}
                trackColor={{ false: colors.navyBorder, true: colors.brightGreen }}
                thumbColor={colors.white}
              />
            </View>
            <TouchableOpacity onPress={handleClearFriendFilter} style={styles.friendBannerClear}>
              <Text style={styles.friendBannerClearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        )}

        {pinDrop && <PinDropBanner pinDrop={pinDrop} onCancel={cancelPinDrop} onConfirm={confirmPinDrop} />}

        {locationDenied && (
          <MapWarningBanner icon="location-outline">
            Location permission denied — tap a state to browse its courses.
          </MapWarningBanner>
        )}
        {quotaExceeded && (
          <MapWarningBanner icon="warning-outline">
            Daily course search limit reached — showing previously found courses only.
          </MapWarningBanner>
        )}
        {(apiKeyError || searchUnavailable) && (
          <MapWarningBanner icon="alert-circle-outline">
            Course search is temporarily unavailable — please try again later.
          </MapWarningBanner>
        )}
      </View>

      <Toast
        message={emptyMyCoursesToast}
        onHide={() => setEmptyMyCoursesToast(null)}
        duration={3000}
        bottom
      />

      <CourseSearchModal
        visible={addCourseVisible}
        onClose={() => setAddCourseVisible(false)}
        onAddCourse={handleAddPlayedCourse}
        onAddManualCourse={handleAddManualPlayedCourse}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.navy,
  },
  mapContainer: {
    flex: 1,
  },
  // Floats over the top of the full-screen map.
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    elevation: 10,
  },
  // The map's own controls, laid out from just below the overlay.
  mapControls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  friendBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: 'rgba(13,31,60,0.85)',
    borderWidth: 1,
    borderColor: colors.red,
    gap: 8,
  },
  friendBannerText: {
    flex: 1,
    minWidth: '60%',
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  friendBannerToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  friendBannerToggleLabel: {
    color: colors.offWhite,
    fontSize: 11,
    fontWeight: '600',
  },
  friendBannerClear: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.red,
  },
  friendBannerClearText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  map: {
    flex: 1,
  },
  courseListSlot: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  courseListPanel: {
    width: COURSE_LIST_PANEL_WIDTH,
    flexShrink: 1,
    backgroundColor: 'rgba(13,31,60,0.85)',
    borderTopLeftRadius: 10,
    borderBottomLeftRadius: 10,
    overflow: 'hidden',
  },
  courseList: {
    flexGrow: 0,
    flexShrink: 1,
    maxHeight: COURSE_LIST_VISIBLE_ROWS * COURSE_LIST_ROW_HEIGHT,
  },
  courseListHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: 'rgba(255,255,255,0.15)',
  },
  courseListTitle: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  courseListItem: {
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  courseListItemSelected: {
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  courseListItemText: {
    color: colors.white,
    fontSize: 11,
    lineHeight: 14,
  },
  courseListDivider: {
    height: 0.5,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  feedFocusMarker: {
    alignItems: 'center',
  },
  feedFocusLabel: {
    marginTop: -2,
    maxWidth: 160,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.red,
  },
  feedFocusLabelText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
});
