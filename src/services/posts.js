import { supabase } from './supabase';
import { toStateAbbreviation } from '../data/usStates';
import { isCustomCourseId } from './customCourses';
import { resolveMentionedUserIds } from './mentions';
import { createNotification } from './notifications';
import { uploadToR2 } from './r2Storage';
import { escapeIlike, quoteOrValue } from '../utils/ilike';
import { MAIN_EIGHTEEN_NINE_NAMES, EIGHTEEN_LABEL_NAMES } from '../data/mainEighteenNineNames';

const EXT_TO_CONTENT_TYPE = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
};

// Pulls the extension off just the final path segment of a uri — not the
// whole string — so a web `blob:https://host.com/<uuid>` uri (no real
// extension of its own) doesn't have ".com" mistaken for one via the dot in
// the host name.
function getFileExtension(uri) {
  const path = uri.split('?')[0].split('#')[0];
  const lastSegment = path.split('/').pop() || '';
  const dotIndex = lastSegment.lastIndexOf('.');
  return dotIndex > 0 ? lastSegment.slice(dotIndex + 1).toLowerCase() : null;
}

function guessContentType(uri, mediaType) {
  const ext = getFileExtension(uri);
  return (ext && EXT_TO_CONTENT_TYPE[ext]) || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
}

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 120000;
const MAX_UPLOAD_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;

function uploadWithTimeout(path, body, contentType) {
  const uploadPromise = uploadToR2('posts', path, body, contentType);
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Upload timed out. Please check your connection and try again.')), UPLOAD_TIMEOUT_MS)
  );
  return Promise.race([uploadPromise, timeoutPromise]);
}

// Uploads a local file uri (from expo-image-picker) into the public `posts`
// R2 bucket under the owning user's folder, then returns its public URL.
// Large/video files occasionally fail on flaky connections, so the actual
// storage upload (not the initial fetch-to-bytes step) is retried a couple
// times with a short backoff; `onRetry(attempt)` — if given — lets the
// caller surface a "retrying" status while that happens.
async function uploadMedia(userId, uri, mediaType, onRetry) {
  const ext = getFileExtension(uri) || (mediaType === 'video' ? 'mp4' : 'jpg');
  const path = `${userId}/${Date.now()}.${ext}`;
  const contentType = guessContentType(uri, mediaType);

  const response = await fetch(uri);
  if (!response.ok) throw new Error('Failed to read the selected file.');
  const arrayBuffer = await response.arrayBuffer();

  if (arrayBuffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('File is too large. Please use a shorter video.');
  }

  let lastError;
  for (let attempt = 1; attempt <= MAX_UPLOAD_ATTEMPTS; attempt++) {
    try {
      return await uploadWithTimeout(path, arrayBuffer, contentType);
    } catch (err) {
      lastError = err;
      console.error(`Media upload attempt ${attempt} failed:`, err.message);
      if (attempt < MAX_UPLOAD_ATTEMPTS) {
        onRetry?.(attempt);
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
      }
    }
  }
  throw lastError;
}

export async function createPost({
  userId,
  course,
  hole,
  par,
  caption,
  mediaUri,
  mediaType,
  compositeName,
  subCourseName,
  nineName,
  onUploadRetry,
}) {
  const mediaUrl = await uploadMedia(userId, mediaUri, mediaType, onUploadRetry);

  const { data, error } = await supabase
    .from('posts')
    .insert({
      user_id: userId,
      // Trimmed: a stray newline in an id keeps the post off its course page.
      course_id: String(course?.id ?? '').trim() || null,
      course_name: course?.name ?? 'Unknown course',
      city: course?.city ?? null,
      // Saved as the 2-letter code so post data stays consistent.
      state: toStateAbbreviation(course?.state),
      lat: course?.lat ?? null,
      lng: course?.lng ?? null,
      hole: hole ?? null,
      par: par ?? null,
      caption: caption || null,
      media_url: mediaUrl,
      media_type: mediaType,
      composite_name: compositeName || null,
      sub_course_name: subCourseName || null,
      nine_name: nineName || null,
      // A custom_courses id still means the course isn't on golfcourseapi.com.
      manual_entry: !course?.id || isCustomCourseId(course.id),
    })
    .select()
    .single();

  if (error) throw error;

  // Tagging is a side effect of the caption, not the post itself — a
  // failure here shouldn't undo an already-published post, so it's caught
  // and logged rather than rethrown.
  if (caption) {
    try {
      const mentionedUserIds = await resolveMentionedUserIds(caption);
      const taggedUserIds = [...new Set(mentionedUserIds)].filter((id) => id !== userId);

      if (taggedUserIds.length > 0) {
        const { error: tagError } = await supabase
          .from('post_tags')
          .insert(taggedUserIds.map((taggedUserId) => ({ post_id: data.id, tagged_user_id: taggedUserId, tagged_by: userId })));
        if (tagError) throw tagError;

        await Promise.all(
          taggedUserIds.map((taggedUserId) =>
            createNotification({ userId: taggedUserId, actorId: userId, type: 'tag', postId: data.id })
          )
        );
      }
    } catch (err) {
      console.error('Failed to tag mentioned users in post caption:', err);
    }
  }

  return data;
}

export function mapRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    user: row.profiles?.username ?? 'golfer',
    fullName: row.profiles?.full_name ?? null,
    avatarUrl: row.profiles?.avatar_url ?? null,
    course: row.course_name,
    courseId: row.course_id,
    city: row.city,
    // Older posts may have the full state name saved — show the code.
    state: toStateAbbreviation(row.state),
    lat: row.lat,
    lng: row.lng,
    hole: row.hole,
    par: row.par,
    compositeName: row.composite_name ?? null,
    subCourseName: row.sub_course_name ?? null,
    // The "Which 9?" pick: one nine ("Blue") or an 18 of two ("Blue + Ridge").
    nineName: row.nine_name ?? null,
    manualEntry: row.manual_entry ?? false,
    caption: row.caption ?? '',
    likes: row.likes_count ?? 0,
    comments: row.comments_count ?? 0,
    saves: row.saves_count ?? 0,
    reposts: row.reposts_count ?? 0,
    timeAgo: timeAgo(row.created_at),
    isVideo: row.media_type === 'video',
    mediaUrl: row.media_url,
    createdAt: row.created_at,
  };
}

function timeAgo(isoDate) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (seconds < 60) return 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

// Real posts for the Following feed, newest first. `userIds` scopes results
// to the authors the current user follows — an empty list short-circuits to
// no query at all. `excludeUserIds` drops posts from anyone the current user
// has blocked (see services/moderation.js) — filtered client-side since it's
// just a handful of ids at most. `offset`/`limit` paginate the query
// directly. Posts auto-hidden by the report threshold (posts.hidden) never
// come back from this query at all.
export async function getFeedPosts({ userIds, excludeUserIds, offset = 0, limit = 20 } = {}) {
  if (userIds && userIds.length === 0) return [];

  let request = supabase
    .from('posts')
    .select('*, profiles!posts_user_id_profiles_fkey(username, full_name, avatar_url)')
    .eq('hidden', false)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (userIds) {
    request = request.in('user_id', userIds);
  }

  const { data, error } = await request;
  if (error) throw error;
  let posts = (data ?? []).map(mapRow);

  if (excludeUserIds && excludeUserIds.size > 0) {
    posts = posts.filter((post) => !excludeUserIds.has(post.userId));
  }

  return posts;
}

// Every column mapRow reads that a post card / feed slide actually renders
// (or PostScreen's course shortcuts use) — skips par, manual_entry and the
// moderation/share counters, which nothing showing a post needs.
const POST_CARD_COLUMNS =
  'id, user_id, course_id, course_name, city, state, lat, lng, hole, caption, media_url, media_type, ' +
  'likes_count, comments_count, saves_count, created_at, composite_name, sub_course_name, nine_name, hidden';

// Not paginated on purpose: the profile uploads grid renders every tile, its
// Posts stat is this list's length, and PostScreen tallies most-posted
// courses from it.
// One post with its author joined — for opening a notification's post when
// it isn't in the currently loaded feed.
export async function getPostById(postId) {
  const { data, error } = await supabase
    .from('posts')
    .select('*, profiles!posts_user_id_profiles_fkey(username, full_name, avatar_url)')
    .eq('id', postId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapRow(data) : null;
}

export async function getUserPosts(userId) {
  const { data, error } = await supabase
    .from('posts')
    .select(POST_CARD_COLUMNS)
    .eq('user_id', userId)
    .eq('hidden', false)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []).map(mapRow);
}

// Posts `userId` is tagged in (@mentioned in the caption — see createPost's
// post_tags insert), newest first, for the profile Tagged Posts tab. Joins
// the author's profile since, unlike getUserPosts, these are other people's
// posts.
export async function getTaggedPosts(userId) {
  const { data, error } = await supabase
    .from('posts')
    .select(
      `${POST_CARD_COLUMNS}, profiles!posts_user_id_profiles_fkey(username, full_name, avatar_url), ` +
        'post_tags!inner(tagged_user_id)'
    )
    .eq('post_tags.tagged_user_id', userId)
    .eq('hidden', false)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data ?? []).map(mapRow);
}

export async function getPostsCount(userId) {
  const { count, error } = await supabase
    .from('posts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (error) throw error;
  return count ?? 0;
}

// Bumps posts.shares_count via a security-definer RPC (instead of a
// read-modify-write from the client) — feeds into the Shot of the Week
// engagement score alongside likes_count and comments_count.
export async function incrementShareCount(postId) {
  const { error } = await supabase.rpc('increment_share_count', { post_id: postId });
  if (error) throw error;
}

// Posts for the same physical course can carry either a real
// golfcourseapi.com id (logged after picking a search result) or none at all
// (logged by typing the course name directly — the only option while course
// search is down, see golfCourseApi's ApiKeyError) — real data has courses
// with posts of both kinds. So this queries by id and by name (whichever are
// known) and merges the results, deduped by post id.
//
// A post that carries a course_id belongs to that course and no other: the
// name match only ever looks at id-less (hand-typed) posts, and only for the
// exact name, ignoring case. A partial/first-word name fallback used to run
// here when nothing matched exactly, and pulled unrelated courses in — e.g.
// "Mount Airy Golf Club" matching "Mountain View CC" via "%Mount%".
//
// Both cases go out as one query (an .or() when id and name are both known)
// so the database can sort and paginate across them. `refine` layers extra
// filters/ordering/range on before it's sent; null means no course to match.
function courseRowsQuery(select, { courseId, courseName }, refine = (q) => q) {
  const name = courseName?.trim();
  if (!courseId && !name) return null;

  let query = supabase.from('posts').select(select).eq('hidden', false);
  if (courseId && name) {
    query = query.or(
      `course_id.eq.${quoteOrValue(courseId)},` +
        `and(course_id.is.null,course_name.ilike.${quoteOrValue(escapeIlike(name))})`
    );
  } else if (courseId) {
    query = query.eq('course_id', courseId);
  } else {
    query = query.is('course_id', null).ilike('course_name', escapeIlike(name));
  }
  return refine(query);
}

async function fetchCourseRows(select, match, refine) {
  const query = courseRowsQuery(select, match, refine);
  if (!query) return [];
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}


// The same physical course can be logged both ways — hand-typed (no
// course_id) by one golfer and picked from search (real id) by another, as
// with Jeffersonville Golf Club. Screens reached with only the name (a
// hand-typed Courses Played row, an id-less post) use this to recover the
// real golfcourseapi.com id from posts that carry it, so they show the same
// course (tees, pars, every post) as the id'd entry instead of the
// name-only one. Exact name match only, narrowed by state when known, and
// null unless exactly one id is left — two different courses that happen
// to share a name are never merged.
export async function findCourseIdByName(courseName, state = null) {
  const name = courseName?.trim();
  if (!name) return null;
  const { data, error } = await supabase
    .from('posts')
    .select('course_id, state')
    .not('course_id', 'is', null)
    .ilike('course_name', escapeIlike(name))
    .limit(50);
  if (error) throw error;
  const wantedState = state?.trim().toUpperCase();
  const rows = (data ?? []).filter((row) => !wantedState || !row.state || row.state.toUpperCase() === wantedState);
  const ids = new Set(rows.map((row) => row.course_id));
  return ids.size === 1 ? [...ids][0] : null;
}

// All posts at a given course, most-liked first — used by the map's course
// popup, which only reads each post's nine (compositeName) and the count,
// so that's all this fetches.
export async function getPostsForCourse({ courseId, courseName }) {
  const rows = await fetchCourseRows('id, composite_name, likes_count', { courseId, courseName }, (q) =>
    q.order('likes_count', { ascending: false })
  );
  return rows.map(mapRow);
}

// Lightweight per-post `{ hole, par, compositeName }` rows for the Course Detail
// screen's stats bar and Hole by Hole grid — those only ever count/group by
// hole and nine, never render the posts themselves (that's CourseFeed's
// job), so this skips the profile join and full row (media, caption, likes)
// that getPostsForCourse fetches.
export async function getCourseHoleStats({ courseId, courseName }) {
  const rows = await fetchCourseRows('id, hole, par, composite_name, sub_course_name', { courseId, courseName });
  return rows.map((row) => ({
    hole: row.hole,
    par: row.par ?? null,
    compositeName: row.composite_name ?? null,
    subCourseName: row.sub_course_name ?? null,
  }));
}

// Backfills lat/lng on a post once its course has been geocoded on demand
// (see FeedScreen.handleCoursePress / useCourseMapData's routeZoomToState
// handling) so the next tap on the same post's course name skips the
// geocoding round-trip entirely. Best-effort and silent on failure — a
// write hiccup here shouldn't block the map from showing the course this
// time around, and demo/mock posts (non-UUID ids, no real row) are expected
// to fail this update harmlessly.
export async function updatePostCoordinates(postId, lat, lng) {
  const { error } = await supabase.from('posts').update({ lat, lng }).eq('id', postId);
  if (error) console.error('Failed to save geocoded coordinates back to post:', error);
}

// Editing a post's own caption from the profile uploads grid — RLS (see
// "Users can update their own posts" in schema.sql) already scopes this to
// rows the caller owns, so there's no ownership check needed client-side.
export async function updatePostCaption(postId, caption) {
  const { error } = await supabase.from('posts').update({ caption: caption || null }).eq('id', postId);
  if (error) throw error;
}

// Deleting a post from the profile uploads grid — RLS scopes this to the
// caller's own rows (see schema.sql). The underlying storage object is left
// in place (same as scorecards.deleteScorecard leaving photo_url's file
// behind) rather than adding a second failure mode to a delete action.
export async function deletePost(postId) {
  const { error } = await supabase.from('posts').delete().eq('id', postId);
  if (error) throw error;
}

// Sentinel for "posts at this course that never tagged a nine" — distinct
// from `compositeName: undefined/null`, which means "don't filter by nine at
// all" (used when the course has no composite-named posts in the first
// place). Shared between CourseDetailScreen (the "Other Holes" section) and
// getCourseFeedPosts below, which needs to tell the two cases apart.
export const UNGROUPED_NINE = '__ungrouped__';

// A nine name that means part or all of the standard 18 (see
// MAIN_EIGHTEEN_NINE_NAMES) — grouped with untagged posts as UNGROUPED_NINE.
// Lowercase, single-spaced, without a leading "the" or a trailing "9"/"nine"/
// "holes" — so "The Old Course 9", "Pines Nine" and "Falls 9 Holes" match
// "old course", "pines" and "falls".
export function normalizeNineName(name) {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/^the /, '')
    .replace(/ holes?$/, '')
    .replace(/ (9|nine)$/, '');
}

// The spellings normalizeNineName folds into `name`, for ilike filters that
// can't normalize on the database side.
function nineNameSpellings(name) {
  const base = normalizeNineName(name);
  const suffixed = ['', ' 9', ' nine', ' holes', ' 9 holes'].map((suffix) => base + suffix);
  return [...suffixed, ...suffixed.map((spelling) => `the ${spelling}`)];
}

function nineNameFilter(column, name) {
  return nineNameSpellings(name).map((spelling) => `${column}.ilike.${quoteOrValue(escapeIlike(spelling))}`);
}

export function isMainEighteenAlias(name) {
  return !!name && MAIN_EIGHTEEN_NINE_NAMES.includes(normalizeNineName(name));
}

// The display name `name` gives the 18-hole grid (see EIGHTEEN_LABEL_NAMES),
// or null.
export function eighteenLabelFor(name) {
  if (!name) return null;
  return EIGHTEEN_LABEL_NAMES.find((label) => label.toLowerCase() === normalizeNineName(name)) ?? null;
}

// Same sentinel idea as UNGROUPED_NINE, but for "posts at this course never
// tagged to one of its named sub-courses" (see CourseDetailScreen's
// sub-course grouping, Fix 6) — a golf complex like PGA West where some
// posts name a specific course (Stadium, Nicklaus) and others were logged
// before that field existed or without picking one.
export const UNGROUPED_SUB_COURSE = '__ungrouped_sub_course__';

// Paginated, sortable feed for the course/hole full-screen swipe views
// (CourseDetailScreen -> CourseFeed). `hole`, `compositeName`, and
// `subCourseName` are all optional filters layered on top of the course
// match; `compositeName`/`subCourseName` are only applied when explicitly a
// real name or their respective UNGROUPED_* sentinel — omitting them (the
// classic single-course case) returns every post at that hole regardless of
// nine or sub-course, same as getPostsForCourse's hole-agnostic behavior.
// `nineName` picks one of a course's named nines (CourseDetailScreen's
// layout selector) — posts have tagged those as either a composite nine or
// a sub-course, so it matches either column, ignoring case.
export async function getCourseFeedPosts({
  courseId,
  courseName,
  hole,
  compositeName,
  subCourseName,
  nineName,
  sort = 'likes',
  offset = 0,
  limit = 10,
}) {
  const rows = await fetchCourseRows(
    `${POST_CARD_COLUMNS}, profiles!posts_user_id_profiles_fkey(username, full_name, avatar_url)`,
    { courseId, courseName },
    (q) => {
      if (hole != null) q = q.eq('hole', hole);
      if (compositeName === UNGROUPED_NINE) {
        const aliases = MAIN_EIGHTEEN_NINE_NAMES.flatMap((a) => nineNameFilter('composite_name', a));
        q = q.or(['composite_name.is.null', ...aliases].join(','));
      } else if (compositeName) {
        q = q.eq('composite_name', compositeName);
      }
      if (subCourseName === UNGROUPED_SUB_COURSE) {
        // A sub-course named after part of the standard 18 ("Old Course",
        // "Pines") is the 18 too, same as a composite name — see
        // CourseDetailScreen's gridPosts.
        const aliases = MAIN_EIGHTEEN_NINE_NAMES.flatMap((a) => nineNameFilter('sub_course_name', a));
        q = q.or(['sub_course_name.is.null', ...aliases].join(','));
      } else if (subCourseName) {
        q = q.eq('sub_course_name', subCourseName);
      }
      if (nineName) {
        q = q.or([...nineNameFilter('composite_name', nineName), ...nineNameFilter('sub_course_name', nineName)].join(','));
      }
      if (sort !== 'recent') q = q.order('likes_count', { ascending: false });
      // created_at, then id, as tiebreakers keep pages stable — equal like
      // counts would otherwise shuffle between .range() calls.
      return q
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + limit - 1);
    }
  );

  return rows.map(mapRow);
}
