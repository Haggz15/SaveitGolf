import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { hasValidCoordinates } from '../utils/mapCoords';
import { isCustomCourseId } from './customCourses';

// app.config.js already bakes a hardcoded fallback into extra.golfCourseApiKey
// at build time, but that only reaches native builds where Constants.expoConfig
// is populated from the compiled manifest — a web build (or an environment
// where the manifest didn't carry `extra` through) needs its own fallback
// chain down to the same hardcoded key so course search never silently goes
// dead for lack of a key.
function getApiKey() {
  // Try all possible sources in order
  const key =
    process.env.EXPO_PUBLIC_GOLF_COURSE_API_KEY ||
    process.env.GOLF_COURSE_API_KEY ||
    Constants.expoConfig?.extra?.golfCourseApiKey ||
    'YFLVNLXAT3GXCYCBS64LDXZXOY'; // hardcoded final fallback

  console.log('[golfcourseapi] getApiKey result:', key ? key.substring(0, 6) + '...' : 'MISSING');
  return key;
}

// Debug-only: dumps which of the three key sources resolved, without
// printing the full key. Temporary — remove once the "temporarily
// unavailable" issue is root-caused.
export const testApiKey = () => {
  const key1 = Constants.expoConfig?.extra?.golfCourseApiKey;
  const key2 = process.env.EXPO_PUBLIC_GOLF_COURSE_API_KEY;
  const key3 = process.env.GOLF_COURSE_API_KEY;
  console.log('=== API KEY TEST ===');
  console.log('Constants key:', key1 ? key1.substring(0, 6) + '...' : 'MISSING');
  console.log('EXPO_PUBLIC key:', key2 ? key2.substring(0, 6) + '...' : 'MISSING');
  console.log('GOLF_COURSE key:', key3 ? key3.substring(0, 6) + '...' : 'MISSING');
  console.log('===================');
};

// Debug-only: hits golfcourseapi.com directly and logs the raw response,
// bypassing apiFetch's quota/error handling so the true status/body is
// visible. Temporary — remove once the "temporarily unavailable" issue is
// root-caused.
export const testApiCall = async () => {
  const apiKey = Constants.expoConfig?.extra?.golfCourseApiKey || 'YFLVNLXAT3GXCYCBS64LDXZXOY';
  console.log('Testing API with key:', apiKey.substring(0, 6) + '...');
  try {
    const response = await fetch(
      'https://api.golfcourseapi.com/v1/search?search_query=pebble+beach',
      { headers: { Authorization: `Key ${apiKey}` } }
    );
    console.log('API Status:', response.status);
    const data = await response.json();
    console.log('API Response:', JSON.stringify(data).substring(0, 200));
  } catch (err) {
    console.log('API Error:', err.message);
  }
};

const BASE_URL = 'https://api.golfcourseapi.com/v1';

const resolvedApiKey = getApiKey();
console.log(
  resolvedApiKey
    ? `[golfcourseapi] GOLF_COURSE_API_KEY found (${resolvedApiKey.length} chars)`
    : '[golfcourseapi] GOLF_COURSE_API_KEY is undefined — check .env and app.config.js'
);

// This key's plan is capped at 10,000 requests/day, shared across every
// install of this app using the same key. The API exposes no remaining-quota
// header, so this is a best-effort local counter — a real HTTP 429 is still
// the authority.
export const DAILY_REQUEST_LIMIT = 10000;
// Leave headroom for user-initiated lookups (course detail taps) even if
// background area-discovery has been busy.
const BACKGROUND_SAFETY_MARGIN = 200;
const QUOTA_KEY = 'saveitgolf.golfApiQuota.v1';

export class RateLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RateLimitError';
  }
}

// Thrown when golfcourseapi.com rejects the request with HTTP 401 — the
// GOLF_COURSE_API_KEY the build was compiled with is missing, wrong, or has
// been regenerated on the golfcourseapi.com account. Distinguished from a
// generic failure so callers (see useCourseMapData) can surface something
// more actionable than a silent "no results found".
export class ApiKeyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ApiKeyError';
  }
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function readQuota() {
  const raw = await AsyncStorage.getItem(QUOTA_KEY);
  const parsed = raw ? JSON.parse(raw) : null;
  if (!parsed || parsed.date !== todayKey()) {
    return { date: todayKey(), count: 0 };
  }
  return parsed;
}

async function recordRequest() {
  const quota = await readQuota();
  quota.count += 1;
  await AsyncStorage.setItem(QUOTA_KEY, JSON.stringify(quota));
  return quota;
}

export async function getQuotaStatus() {
  const quota = await readQuota();
  return {
    used: quota.count,
    remaining: Math.max(0, DAILY_REQUEST_LIMIT - quota.count),
    limit: DAILY_REQUEST_LIMIT,
  };
}

// For discretionary background calls (area discovery on pan/zoom) — user-
// initiated lookups (search, course detail) should proceed regardless and
// let a real 429 be the backstop.
export async function hasBackgroundQuota() {
  const quota = await readQuota();
  return quota.count < DAILY_REQUEST_LIMIT - BACKGROUND_SAFETY_MARGIN;
}

async function apiFetch(path) {
  const apiKey = getApiKey(); // always returns a value now
  const url = `${BASE_URL}${path}`;
  console.log('[golfcourseapi] GET', url, 'with key:', apiKey.substring(0, 6) + '...');
  const res = await fetch(url, {
    headers: { Authorization: `Key ${apiKey}` },
  });
  await recordRequest();

  const body = await res.json().catch(() => null);
  console.log('[golfcourseapi] response', res.status, JSON.stringify(body));

  if (res.status === 429) {
    console.error('[golfcourseapi] rate limited:', body);
    throw new RateLimitError('golfcourseapi.com daily request limit reached');
  }
  if (res.status === 401) {
    console.error('[golfcourseapi] API key rejected:', body);
    throw new ApiKeyError(body?.error || 'golfcourseapi.com rejected the API key');
  }
  if (!res.ok) {
    console.error('[golfcourseapi] request failed:', res.status, body);
    throw new Error(`golfcourseapi.com request failed: HTTP ${res.status}`);
  }
  return body;
}

// Successful searches are cached in memory for the life of the app, like
// course details below: PostScreen looks up a picked club's siblings (see
// getClubNines and getClubCourses) with the same query, so selecting a course
// costs at most one search request however many helpers need the siblings.
const searchCache = new Map();

export async function searchCourses(query) {
  const key = query.trim().toLowerCase();
  if (searchCache.has(key)) return searchCache.get(key);
  const data = await apiFetch(`/search?search_query=${encodeURIComponent(query)}`);
  const results = (data?.courses ?? []).map(normalizeCourse);
  searchCache.set(key, results);
  return results;
}

// The API often returns one entry per nine/layout of the same club, each with
// its own id. Collapses results sharing a name + city down to one, so picking
// the club always stores the same course_id. The canonical entry is the
// alphabetically lowest id in the group (ids are short strings like
// "vd09jtqh"), not the first one returned: the API's ordering
// changes with the search text ("scranton" vs "country club of scranton"), and
// keeping whichever came first would split one club across several ids again.
// A club with several real courses (Philadelphia Cricket Club: Militia Hill,
// Wissahickon, St. Martins) still gets one row, but the canonical entry is
// one with a meaningful course_name over a routing-only one ("Pines/Willows")
// — lowest id among those. Also drops routing-only entries (see
// isRoutingOnlyName). Kept separate from searchCourses because getClubNines
// needs the siblings.
export function dedupeCourseResults(results) {
  console.log('RAW results for query:', results.map(r => r.name + ' | ' + r.city));
  const hasMeaningfulLayout = (course) => !!course.layoutName?.trim() && !isRoutingOnlyName(course.layoutName);
  const groups = new Map();
  for (const course of results) {
    if (isRoutingOnlyName(course.name)) continue;
    const key = `${course.name?.toLowerCase().trim()}|${course.city?.toLowerCase().trim()}`;
    const current = groups.get(key);
    const preferred =
      !current ||
      (hasMeaningfulLayout(course) && !hasMeaningfulLayout(current)) ||
      (hasMeaningfulLayout(course) === hasMeaningfulLayout(current) && course.id < current.id);
    if (preferred) groups.set(key, course);
  }
  const deduped = Array.from(groups.values());
  console.log('DEDUPED results:', deduped.map(r => r.name + ' | ' + r.city));
  return deduped;
}

// Nine names that only show up as routings of a club's standard 18 (e.g.
// Country Club Of Scranton's Pines and Willows), lowercase. Falls is left out
// on purpose: it's a real playable layout there.
const ROUTING_NINE_NAMES = ['pines', 'willows'];

// True when a result's whole name is just routing nines — "Willows",
// "Pines/Willows", "The Pines Course" — which the API returns when an entry
// has no club_name. Matches whole parts rather than any name containing
// "pines", so real courses like Torrey Pines or Whispering Pines still show.
// Also keeps those nines out of PostScreen's "Which 9?" picker.
export function isRoutingOnlyName(name) {
  const parts = (name ?? '')
    .toLowerCase()
    .split(/\s*(?:\/|&|\s[-–—]\s|\sand\s)\s*/)
    .map((part) => part.replace(/^the\s+/, '').replace(/\s+(?:course|nine|9)$/, '').trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => ROUTING_NINE_NAMES.includes(part));
}

// Submits a course golfcourseapi.com doesn't know about yet (added manually
// from My Courses because search came up empty) so it becomes findable for
// everyone, not just the user who added it. Mirrors the club_name/location
// shape normalizeCourse reads back — the API's write schema isn't documented
// anywhere in this repo, so this is the best-known match for its read shape.
// Callers treat this as fire-and-forget: the local my_courses save is what
// the user's pin/UI depends on, so a failure here is only ever logged.
export async function submitNewCourse({ name, city, state, lat, lng }) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('Missing GOLF_COURSE_API_KEY — add it to .env');
  }
  const url = `${BASE_URL}/courses`;
  const body = {
    club_name: name,
    location: {
      city: city ?? null,
      state: state ?? null,
      latitude: lat ?? null,
      longitude: lng ?? null,
    },
  };
  console.log('[golfcourseapi] POST', url, JSON.stringify(body));
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Key ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const responseBody = await res.json().catch(() => null);
  console.log('[golfcourseapi] submit response', res.status, JSON.stringify(responseBody));

  if (!res.ok) {
    throw new Error(`golfcourseapi.com course submission failed: HTTP ${res.status}`);
  }
  return responseBody;
}

// Course detail lookups are cached in memory for the life of the app — the
// map popup and the Course Detail screen both want the same data, and this
// keeps a marker tap + "View holes & shots" from costing two requests.
const courseDetailCache = new Map();

export async function getCourseById(id) {
  const key = String(id);
  // A custom_courses uuid was never on golfcourseapi.com — fail the same way
  // an unknown id does, without spending a request on it.
  if (isCustomCourseId(key)) {
    throw new Error(`${key} is a custom course, not a golfcourseapi.com id`);
  }
  if (courseDetailCache.has(key)) {
    return courseDetailCache.get(key);
  }
  const data = await apiFetch(`/courses/${key}`);
  if (!data?.course) {
    throw new Error(`golfcourseapi.com returned no course for id ${key}`);
  }
  const course = normalizeCourse(data.course);
  courseDetailCache.set(key, course);
  return course;
}

// A club built from named nines (Country Club of Scranton: Pines, Willows,
// Falls) is listed once per 18-hole pairing, with the pairing at the end of
// course_name: "Old Course - Pines/Willows" -> ['Pines', 'Willows'], front
// nine first. Null for an ordinary course name.
export function parseNinePairing(layoutName) {
  const pairing = layoutName?.split(/\s+[-–—]\s+/).pop();
  const parts = pairing?.split('/').map((part) => part.trim());
  return parts?.length === 2 && parts.every(Boolean) ? parts : null;
}

function eighteenTeeHoles(course) {
  const tee = course?.tees?.male?.[0] ?? course?.tees?.female?.[0];
  return Array.isArray(tee?.holes) && tee.holes.length === 18 ? tee.holes : null;
}

function addCourseNines(byName, course) {
  const names = parseNinePairing(course?.layoutName);
  const holes = eighteenTeeHoles(course);
  if (!names || !holes) return;
  names.forEach((name, index) => {
    const key = name.toLowerCase();
    if (!byName.has(key)) byName.set(key, { name, holes: holes.slice(index * 9, index * 9 + 9) });
  });
}

// Clubs whose nines read better in course order than alphabetically —
// matched by club name containing `match` (lowercase). `mainEighteen` lists
// the nines that make up the club's standard 18: they're played as "18
// Holes", so they're never offered as a separate nine.
const FIXED_NINE_ORDER = [
  // Pines is the front nine, Willows the back, Falls the additional nine.
  { match: 'country club of scranton', order: ['pines', 'willows', 'falls'], mainEighteen: ['pines', 'willows'] },
];

function fixedNineConfig(clubName) {
  const name = clubName?.trim().toLowerCase();
  return FIXED_NINE_ORDER.find(({ match }) => name?.includes(match)) ?? null;
}

// Lowercase names of the nines that form a club's standard 18 (see
// FIXED_NINE_ORDER) — empty for every other club.
export function getMainEighteenNines(clubName) {
  return fixedNineConfig(clubName)?.mainEighteen ?? [];
}

// Every named nine at a course's club, alphabetically (or in FIXED_NINE_ORDER,
// minus its mainEighteen nines), each with its own
// holes 1-9 (par/yardage) — e.g. Falls only appears in the club's other
// pairings, so those are looked up too, but only until every nine is known.
// Empty for an ordinary course, without spending any extra requests.
export async function getClubNines(course) {
  const byName = new Map();
  addCourseNines(byName, course);
  if (byName.size === 0) return [];

  const clubName = course.name?.trim().toLowerCase();
  const siblings = await searchCourses(course.name).catch(() => []);
  for (const sibling of siblings) {
    if (sibling.id === course.id || sibling.name?.trim().toLowerCase() !== clubName) continue;
    const names = parseNinePairing(sibling.layoutName);
    if (!names || names.every((name) => byName.has(name.toLowerCase()))) continue;
    // Search results carry tee counts, not holes — the detail lookup has pars.
    const detail = await getCourseById(sibling.id).catch(() => null);
    if (detail) addCourseNines(byName, detail);
  }
  const mainEighteen = getMainEighteenNines(clubName);
  const nines = Array.from(byName.values())
    .filter((nine) => !mainEighteen.includes(nine.name.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const fixedOrder = fixedNineConfig(clubName)?.order;
  if (!fixedOrder) return nines;
  const rank = (nine) => {
    const index = fixedOrder.indexOf(nine.name.toLowerCase());
    return index === -1 ? fixedOrder.length : index;
  };
  // Stable sort, so any nine missing from the list stays alphabetical at the end.
  return nines.sort((a, b) => rank(a) - rank(b));
}

// The separate courses at a course's club, by the API's course_name for each
// (Philadelphia Cricket Club: Militia Hill, St. Martins, Wissahickon), for
// PostScreen's "Tag a specific course". Siblings are the search results
// sharing the club's name (and city, when both have one). An entry whose
// course_name is just a nine pairing (Scranton's "Old Course - Pines/Willows",
// see getClubNines), routing-only, or the club's own name isn't a separate
// course. Empty unless there are at least two, so a single 18 like Elmhurst
// Country Club gets nothing.
export async function getClubCourses(course) {
  const clubName = course?.name?.trim().toLowerCase();
  if (!clubName) return [];
  const city = course.city?.trim().toLowerCase();
  const siblings = await searchCourses(course.name).catch(() => []);
  const byName = new Map();
  for (const entry of [course, ...siblings]) {
    if (entry.name?.trim().toLowerCase() !== clubName) continue;
    const entryCity = entry.city?.trim().toLowerCase();
    if (city && entryCity && entryCity !== city) continue;
    const layout = entry.layoutName?.trim();
    if (!layout || parseNinePairing(layout) || isRoutingOnlyName(layout)) continue;
    if (layout.toLowerCase() === clubName) continue;
    if (!byName.has(layout.toLowerCase())) byName.set(layout.toLowerCase(), layout);
  }
  if (byName.size < 2) return [];
  return Array.from(byName.values()).sort((a, b) => a.localeCompare(b));
}

// True for exactly one course object, the first one this session sees, so
// engineers can check devtools for the exact field names golfcourseapi.com
// is sending without wading through a full response dump on every request.
let loggedSampleCourse = false;

// The API has no public/private field, so that's deliberately absent here
// rather than guessed (see CoursePopupCard's name-based estimate instead).
// Coordinates are documented as location.latitude/location.longitude, but
// golfcourseapi.com (a) frequently omits them for a course entirely and (b)
// isn't contractually guaranteed to always nest them under `location` —
// course.latitude/course.longitude and course.lat/course.lng are checked as
// fallbacks in case the shape varies by endpoint or account tier.
function normalizeCourse(course) {
  if (!loggedSampleCourse && course) {
    loggedSampleCourse = true;
    console.log('[golfcourseapi] sample raw course object (field names):', JSON.stringify(course));
  }

  const rawLat = course?.location?.latitude ?? course?.latitude ?? course?.lat ?? null;
  const rawLng = course?.location?.longitude ?? course?.longitude ?? course?.lng ?? null;
  const validCoords = hasValidCoordinates(rawLat, rawLng);
  if (rawLat != null && rawLng != null && !validCoords) {
    console.warn(
      `[golfcourseapi] course "${course?.club_name || course?.course_name || course?.id}" has out-of-range or non-numeric coordinates:`,
      rawLat,
      rawLng
    );
  }

  return {
    // String(undefined) would be the literal "undefined" and get saved as a
    // post's course_id — null keeps it a manual entry instead.
    id: course?.id != null ? String(course.id) : null,
    name: course?.club_name || course?.course_name,
    // The API's own course_name — for a club built from named nines it's the
    // 18-hole pairing, e.g. "Old Course - Pines/Willows" (see getClubNines).
    layoutName: course?.course_name ?? null,
    address: course?.location?.address ?? null,
    city: course?.location?.city ?? null,
    state: course?.location?.state ?? null,
    country: course?.location?.country ?? null,
    lat: validCoords ? Number(rawLat) : null,
    lng: validCoords ? Number(rawLng) : null,
    tees: course?.tees ?? null,
  };
}
