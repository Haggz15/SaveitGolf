import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ScrollView, TouchableOpacity, Image, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import colors from '../theme/colors';
import { useAuth } from '../context/AuthContext';
import {
  getProfileByUsername,
  followUser,
  unfollowUser,
  getFollowStatus,
  getFollowerCount,
  getFollowingCount,
} from '../services/social';
import { getUserPosts, getPostsCount } from '../services/posts';
import { withLikedState } from '../services/likes';
import { getShotOfWeekPostIds } from '../services/shotOfWeek';
import { getMyCourses } from '../services/myCourses';
import { getCourseRankings, mergeRankingsIntoCourses } from '../services/courseRankings';
import CourseActionSheet from '../components/profile/CourseActionSheet';
import FollowListModal from '../components/profile/FollowListModal';
import { navigateToCourseOnMap, navigateToCourseDetail } from '../utils/courseNavigation';
import { hasValidCoordinates } from '../utils/mapCoords';
import { formatHandicap } from '../utils/handicap';
import UploadTileMedia from '../components/profile/UploadTileMedia';
import { useTaggedPosts } from '../hooks/useTaggedPosts';
import { useLikeSync } from '../utils/postLikeSync';
import { getCurrentTabName } from '../hooks/useFriendMapProfileBack';

const TABS = ['Uploads', 'Courses Played', 'Tagged Posts'];

function getInitials(fullName) {
  if (!fullName) return '';
  return fullName
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

// `courses` carry a merged `rating` (see mergeRankingsIntoCourses). Ranked
// courses come first, highest rating first and numbered; unranked ones
// follow in their my_courses order. Read-only — only the owner can rate.
function CoursesPlayedList({ courses, loading, onPressCourse }) {
  if (loading) {
    return <ActivityIndicator color={colors.red} style={{ marginTop: 24 }} />;
  }
  if (courses.length === 0) {
    return <Text style={styles.emptyText}>No courses played yet.</Text>;
  }
  const ranked = courses.filter((c) => c.rating != null).sort((a, b) => b.rating - a.rating);
  const unranked = courses.filter((c) => c.rating == null);
  return (
    <View>
      {[...ranked, ...unranked].map((item, index) => {
        const isRanked = item.rating != null;
        return (
          <TouchableOpacity
            key={item.id}
            style={styles.listRow}
            onPress={() => onPressCourse(item)}
            activeOpacity={0.8}
          >
            {isRanked ? (
              <View style={styles.rankBadge}>
                <Text style={styles.rankBadgeText}>{index + 1}</Text>
              </View>
            ) : (
              <Ionicons name="flag-outline" size={18} color={colors.red} style={{ marginRight: 12 }} />
            )}
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.listRowTitle}>{item.courseName}</Text>
                {!hasValidCoordinates(item.latitude, item.longitude) && (
                  <Text style={styles.notOnMapAsterisk}>*</Text>
                )}
              </View>
              <Text style={styles.listRowSubtitle}>
                {[item.city, item.state].filter(Boolean).join(', ') || 'Location unknown'}
              </Text>
            </View>
            {isRanked && <Text style={styles.listRowRating}>{item.rating.toFixed(1)}</Text>}
          </TouchableOpacity>
        );
      })}
      {courses.some((item) => !hasValidCoordinates(item.latitude, item.longitude)) && (
        <Text style={styles.notOnMapNote}>* Course location not yet available on map</Text>
      )}
    </View>
  );
}

// Also renders the Tagged Posts tab, with its own `emptyMessage`. Posts in
// `shotOfWeekIds` get a trophy badge.
function UploadsGrid({ posts, loading, onPressPost, shotOfWeekIds, emptyMessage = 'No posts yet.' }) {
  if (loading) {
    return <ActivityIndicator color={colors.red} style={{ marginTop: 24 }} />;
  }
  if (posts.length === 0) {
    return <Text style={styles.emptyText}>{emptyMessage}</Text>;
  }
  return (
    <FlatList
      data={posts}
      keyExtractor={(item) => item.id}
      numColumns={3}
      scrollEnabled={false}
      // Nested (non-scrolling) inside this screen's outer ScrollView — see
      // ProfileScreen's identical UploadsGrid for why this is needed.
      initialNumToRender={posts.length}
      columnWrapperStyle={styles.uploadRow}
      // renderItem reads shotOfWeekIds, which usually arrives after the
      // posts — without extraData the already-rendered cells never re-render
      // to pick the trophies up.
      extraData={shotOfWeekIds}
      renderItem={({ item, index }) => (
        <TouchableOpacity
          style={styles.uploadTile}
          onPress={() => onPressPost(item, index)}
          activeOpacity={0.85}
        >
          <UploadTileMedia post={item} />
          {item.isVideo && (
            <View style={styles.uploadPlayBadge}>
              <Ionicons name="play" size={10} color={colors.white} />
            </View>
          )}
          <View style={styles.uploadLikesBadge}>
            <Ionicons name="heart" size={10} color={colors.white} />
            <Text style={styles.uploadLikesText}>{item.likes || 0}</Text>
          </View>
          {shotOfWeekIds?.has(String(item.id)) && (
            <View style={styles.uploadTrophyBadge} pointerEvents="none">
              <Text style={styles.uploadTrophyText}>🏆</Text>
            </View>
          )}
        </TouchableOpacity>
      )}
    />
  );
}

export default function OtherUserProfileScreen({ route, navigation }) {
  const { username } = route.params ?? {};
  const { user: currentUser } = useAuth();
  const insets = useSafeAreaInsets();

  const [activeTab, setActiveTab] = useState(TABS[0]);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [stats, setStats] = useState({ followers: 0, following: 0, posts: 0 });
  const [isFollowing, setIsFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [coursesPlayed, setCoursesPlayed] = useState([]);
  const [coursesPlayedLoading, setCoursesPlayedLoading] = useState(true);
  const [uploads, setUploads] = useState([]);
  // Likes made in ProfileFeed land here on the way back, so tile counts are
  // right immediately without refetching (see utils/postLikeSync).
  useLikeSync(setUploads);
  const [uploadsLoading, setUploadsLoading] = useState(true);
  const [shotOfWeekIds, setShotOfWeekIds] = useState(new Set());
  const [actionSheetCourse, setActionSheetCourse] = useState(null);
  const { posts: taggedPosts, loading: taggedPostsLoading } = useTaggedPosts(
    profile?.user_id,
    activeTab === 'Tagged Posts'
  );
  const [followListVisible, setFollowListVisible] = useState(false);
  const [followListMode, setFollowListMode] = useState('followers');

  const loadProfile = useCallback(async () => {
    if (!username) return;
    setLoading(true);
    setNotFound(false);
    try {
      const row = await getProfileByUsername(username);
      if (!row) {
        setNotFound(true);
        setProfile(null);
        return;
      }
      setProfile(row);

      const [followers, following, postsCount] = await Promise.all([
        getFollowerCount(row.user_id),
        getFollowingCount(row.user_id),
        getPostsCount(row.user_id),
      ]);
      setStats({ followers, following, posts: postsCount });

      if (currentUser?.id && currentUser.id !== row.user_id) {
        setIsFollowing(await getFollowStatus(currentUser.id, row.user_id));
      }

      setCoursesPlayedLoading(true);
      console.log('Loading courses played for profile user:', row.user_id);
      // Rankings are best-effort: a failure there still shows the courses,
      // just without scores.
      Promise.all([
        getMyCourses(row.user_id),
        getCourseRankings(row.user_id).catch((err) => {
          console.error('Failed to load course rankings:', err);
          return [];
        }),
      ])
        .then(([courses, rankings]) => {
          console.log('Courses played found:', courses?.length, 'rankings:', rankings.length);
          setCoursesPlayed(mergeRankingsIntoCourses(courses, rankings));
        })
        .catch((err) => console.error('Failed to load courses played:', err))
        .finally(() => setCoursesPlayedLoading(false));

      setUploadsLoading(true);
      getUserPosts(row.user_id)
        .then((posts) => withLikedState(posts, currentUser?.id))
        .then(setUploads)
        .catch((err) => console.error('Failed to load uploads:', err))
        .finally(() => setUploadsLoading(false));
      getShotOfWeekPostIds()
        .then(setShotOfWeekIds)
        .catch((err) => console.error('Failed to load Shot of the Week posts:', err));
    } catch (err) {
      console.error('Failed to load profile:', err);
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [username, currentUser?.id]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  function handlePressCoursePlayed(item) {
    setActionSheetCourse({
      courseId: item.courseId,
      courseName: item.courseName,
      city: item.city,
      state: item.state,
      lat: item.latitude,
      lng: item.longitude,
    });
  }

  function handleViewCourseOnMap() {
    const course = actionSheetCourse;
    setActionSheetCourse(null);
    navigateToCourseOnMap(navigation, { viaTabs: true, course });
  }

  function handleViewCourseDetail() {
    const course = actionSheetCourse;
    setActionSheetCourse(null);
    navigateToCourseDetail(navigation, course);
  }

  // Tagged posts already carry their authors' profiles (getTaggedPosts joins
  // them), so they go to ProfileFeed as-is.
  function handleTaggedPostTap(post, index) {
    navigation.navigate('ProfileFeed', {
      posts: taggedPosts,
      startIndex: index,
      username: profile?.username,
    });
  }

  function handlePostTap(post, index) {
    // uploads comes straight from getUserPosts, which has no profile join
    // (see mapRow) — stamp in this profile's name/avatar/username so the
    // ProfileFeed slides show the right author instead of "golfer".
    const posts = uploads.map((p) => ({
      ...p,
      user: profile?.username || p.user,
      fullName: profile?.full_name || p.fullName,
      avatarUrl: profile?.avatar_url || p.avatarUrl,
    }));
    navigation.navigate('ProfileFeed', {
      posts,
      startIndex: index,
      username: profile?.username,
    });
  }

  function handleViewOnMapButton() {
    navigation.navigate('Tabs', {
      screen: 'Map',
      params: {
        viewFriendUserId: profile?.user_id,
        viewFriendUsername: profile?.username,
        viewFriendName: profile?.full_name,
        viewFriendAt: Date.now(),
        // Lets the map's back button return here (see
        // useFriendMapProfileBack) — jumping to the Map tab pops this
        // screen, so the map has to push it again, over the tab it was
        // opened from.
        originProfileUsername: profile?.username,
        originTab: getCurrentTabName(navigation),
      },
    });
  }

  const handleToggleFollow = async () => {
    if (!currentUser?.id || !profile?.user_id || followBusy) return;
    setFollowBusy(true);
    try {
      if (isFollowing) {
        await unfollowUser(currentUser.id, profile.user_id);
        setIsFollowing(false);
        setStats((prev) => ({ ...prev, followers: Math.max(0, prev.followers - 1) }));
      } else {
        await followUser(currentUser.id, profile.user_id);
        setIsFollowing(true);
        setStats((prev) => ({ ...prev, followers: prev.followers + 1 }));
      }
    } catch (err) {
      console.error('Failed to update follow status:', err);
    } finally {
      setFollowBusy(false);
    }
  };

  const refreshFollowCounts = useCallback(async () => {
    if (!profile?.user_id) return;
    try {
      const [followers, following] = await Promise.all([
        getFollowerCount(profile.user_id),
        getFollowingCount(profile.user_id),
      ]);
      setStats((prev) => ({ ...prev, followers, following }));
    } catch (err) {
      console.error('Failed to refresh follow counts:', err);
    }
  }, [profile?.user_id]);

  function openFollowList(mode) {
    setFollowListMode(mode);
    setFollowListVisible(true);
  }

  const isSelf = currentUser?.id && profile?.user_id === currentUser.id;

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={24} color={colors.white} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {profile?.username ? `@${profile.username}` : username ?? 'Profile'}
        </Text>
        <View style={styles.backButton} />
      </View>

      {loading ? (
        <ActivityIndicator color={colors.red} size="large" style={{ marginTop: 40 }} />
      ) : notFound ? (
        <Text style={styles.emptyText}>Couldn't find that golfer.</Text>
      ) : (
        <ScrollView contentContainerStyle={styles.tabContent} showsVerticalScrollIndicator={false}>
          <View style={styles.profileHeader}>
            <View style={styles.avatarRing}>
              <View style={styles.avatar}>
                {profile?.avatar_url ? (
                  <Image source={{ uri: profile.avatar_url }} style={styles.avatarImage} />
                ) : (
                  <Text style={styles.avatarInitials}>{getInitials(profile?.full_name)}</Text>
                )}
              </View>
            </View>
            <Text style={styles.name}>{profile?.full_name || 'Golfer'}</Text>
            <Text style={styles.handle}>{profile?.username ? `@${profile.username}` : ''}</Text>
            {profile?.home_state && (
              <View style={styles.locationRow}>
                <Ionicons name="location-outline" size={14} color={colors.muted} />
                <Text style={styles.locationText}>{profile.home_state}</Text>
              </View>
            )}

            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{stats.posts}</Text>
                <Text style={styles.statLabel}>Posts</Text>
              </View>
              <TouchableOpacity
                style={styles.statItem}
                onPress={() => openFollowList('followers')}
                activeOpacity={0.7}
              >
                <Text style={styles.statValue}>{stats.followers}</Text>
                <Text style={styles.statLabel}>Followers</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.statItem}
                onPress={() => openFollowList('following')}
                activeOpacity={0.7}
              >
                <Text style={styles.statValue}>{stats.following}</Text>
                <Text style={styles.statLabel}>Following</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity style={styles.viewOnMapButton} onPress={handleViewOnMapButton} activeOpacity={0.85}>
              <Text style={styles.viewOnMapButtonText} numberOfLines={1}>
                View {profile?.username || profile?.full_name || 'this golfer'}'s Courses on Map
              </Text>
            </TouchableOpacity>

            {!isSelf && (
              <TouchableOpacity
                style={[styles.followButton, isFollowing && styles.followingButton]}
                onPress={handleToggleFollow}
                disabled={followBusy}
                activeOpacity={0.85}
              >
                <Text style={[styles.followButtonText, isFollowing && styles.followingButtonText]}>
                  {isFollowing ? 'Following' : 'Follow'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.scorecardsButton}
              onPress={() =>
                navigation.navigate('UserScorecards', {
                  userId: profile?.user_id,
                  displayName: profile?.full_name || 'Golfer',
                })
              }
              activeOpacity={0.85}
            >
              <Ionicons name="reader-outline" size={16} color={colors.white} />
              <Text style={styles.scorecardsButtonText}>Scorecards</Text>
            </TouchableOpacity>

            {profile?.handicap_index != null && (
              <View style={styles.handicapBox}>
                <Ionicons name="golf-outline" size={20} color={colors.red} />
                <View style={{ marginLeft: 10, flex: 1 }}>
                  <Text style={styles.handicapValue}>{formatHandicap(profile.handicap_index)}</Text>
                  <Text style={styles.handicapLabel}>Handicap Index</Text>
                </View>
              </View>
            )}
          </View>

          <View style={styles.tabRow}>
            {TABS.map((tab) => (
              <TouchableOpacity key={tab} style={styles.tabButton} onPress={() => setActiveTab(tab)}>
                <Text style={[styles.tabText, activeTab === tab && styles.tabTextActive]}>{tab}</Text>
                {activeTab === tab && <View style={styles.tabIndicator} />}
              </TouchableOpacity>
            ))}
          </View>

          {activeTab === 'Uploads' && (
            <UploadsGrid
              posts={uploads}
              loading={uploadsLoading}
              onPressPost={handlePostTap}
              shotOfWeekIds={shotOfWeekIds}
            />
          )}
          {activeTab === 'Tagged Posts' && (
            <UploadsGrid
              posts={taggedPosts}
              loading={taggedPostsLoading}
              onPressPost={handleTaggedPostTap}
              shotOfWeekIds={shotOfWeekIds}
              emptyMessage="No tagged posts yet."
            />
          )}
          {activeTab === 'Courses Played' && (
            <CoursesPlayedList
              courses={coursesPlayed}
              loading={coursesPlayedLoading}
              onPressCourse={handlePressCoursePlayed}
            />
          )}
        </ScrollView>
      )}

      <CourseActionSheet
        visible={!!actionSheetCourse}
        course={actionSheetCourse}
        onClose={() => setActionSheetCourse(null)}
        onViewMap={handleViewCourseOnMap}
        onViewCourseDetail={handleViewCourseDetail}
      />

      <FollowListModal
        visible={followListVisible}
        mode={followListMode}
        profileUserId={profile?.user_id}
        currentUserId={currentUser?.id}
        onClose={() => setFollowListVisible(false)}
        navigation={navigation}
        onFollowChange={refreshFollowCounts}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.navy,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.navyBorder,
  },
  backButton: {
    width: 32,
    alignItems: 'flex-start',
  },
  headerTitle: {
    flex: 1,
    color: colors.white,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  tabContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
  },
  emptyText: {
    color: colors.muted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 24,
    paddingHorizontal: 20,
  },
  profileHeader: {
    alignItems: 'center',
    paddingVertical: 24,
  },
  avatarRing: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 3,
    borderColor: colors.red,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  avatar: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: colors.navyBorder,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarInitials: {
    color: colors.white,
    fontSize: 26,
    fontWeight: '700',
  },
  name: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '700',
  },
  handle: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },
  locationText: {
    color: colors.muted,
    fontSize: 12,
    marginLeft: 4,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    width: '100%',
    marginTop: 18,
    marginBottom: 18,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statValue: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '700',
  },
  statLabel: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  viewOnMapButton: {
    backgroundColor: colors.brightGreen,
    borderRadius: 12,
    paddingVertical: 4,
    paddingHorizontal: 14,
    marginBottom: 14,
  },
  viewOnMapButtonText: {
    color: colors.brightGreenText,
    fontSize: 11,
    fontWeight: '700',
  },
  followButton: {
    width: '100%',
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: colors.red,
    alignItems: 'center',
  },
  followingButton: {
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.navyBorder,
  },
  followButtonText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
  followingButtonText: {
    color: colors.offWhite,
  },
  scorecardsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.red,
    borderRadius: 12,
    paddingVertical: 12,
    width: '100%',
    marginTop: 10,
  },
  scorecardsButtonText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '700',
  },
  handicapBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 18,
    width: '100%',
    marginTop: 10,
  },
  handicapValue: {
    color: colors.white,
    fontSize: 18,
    fontWeight: '800',
  },
  handicapLabel: {
    color: colors.muted,
    fontSize: 11,
  },
  tabRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.navyBorder,
    marginTop: 8,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
  },
  tabText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  tabTextActive: {
    color: colors.white,
  },
  tabIndicator: {
    marginTop: 8,
    height: 3,
    width: '60%',
    backgroundColor: colors.red,
    borderRadius: 2,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginTop: 16,
  },
  listRowTitle: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '600',
    flex: 1,
  },
  rankBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.navy,
    borderWidth: 1,
    borderColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rankBadgeText: {
    color: colors.gold,
    fontWeight: '700',
    fontSize: 12,
  },
  listRowRating: {
    color: colors.gold,
    fontWeight: '700',
    fontSize: 14,
    marginLeft: 10,
  },
  listRowSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  notOnMapAsterisk: {
    color: '#6a8ab0',
    fontSize: 11,
  },
  notOnMapNote: {
    color: 'rgba(255,255,255,0.3)',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 12,
  },
  uploadRow: {
    marginBottom: 8,
  },
  uploadTile: {
    // Explicit width rather than a flex-basis share of the row — see
    // ProfileScreen's identical uploadTile for why. Exactly a third (not
    // 32%/33%, which leave rounding slack that shows up as an uneven
    // horizontal gap) for a seamless 3-per-row grid.
    width: '33.333%',
    aspectRatio: 1,
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    borderRadius: 10,
    marginTop: 16,
    overflow: 'hidden',
  },
  uploadLikesBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  uploadLikesText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '700',
  },
  uploadTrophyBadge: {
    position: 'absolute',
    top: 4,
    left: 4,
    zIndex: 2,
    elevation: 2,
  },
  uploadTrophyText: {
    fontSize: 13,
    lineHeight: 16,
  },
  uploadPlayBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
