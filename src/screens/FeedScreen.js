import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  RefreshControl,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Image,
  ActivityIndicator,
  Alert,
  Platform,
  AppState,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Header from '../components/Header';
import VideoPost from '../components/VideoPost';
import UserSearchModal from '../components/social/UserSearchModal';
import CommentSheet from '../components/feed/CommentSheet';
import NotificationPanel from '../components/feed/NotificationPanel';
import PostActionsSheet from '../components/feed/PostActionsSheet';
import ShotOfWeekBanner from '../components/feed/ShotOfWeekBanner';
import ExpandableCaption from '../components/social/ExpandableCaption';
import PostWatermarkCapture, { stampPostMedia } from '../components/feed/PostWatermarkCapture';
import Toast from '../components/Toast';
import colors from '../theme/colors';
import {
  HEADER_CONTENT_HEIGHT,
  TAB_BAR_HEIGHT,
} from '../theme/layout';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import { getFeedPosts, getCourseFeedPosts, getPostById, UNGROUPED_NINE, UNGROUPED_SUB_COURSE } from '../services/posts';
import { getFollowingIds } from '../services/social';
import { likePost, unlikePost, getLikedPostIds, getPostLikeState } from '../services/likes';
import { applyLikeUpdates, publishLikeChanges, subscribeLikeChanges } from '../utils/postLikeSync';
import { createNotification } from '../services/notifications';
import { savePost, unsavePost, getSavedPostIds } from '../services/savedPosts';
import { reportPost, blockUser, getBlockedUserIds } from '../services/moderation';
import {
  getCurrentShotOfWeek,
  getShotOfWeekPostIds,
  getSotwNomineeIds,
  getSotwNominees,
  getSotwVote,
  castSotwVote,
  isSotwVotingOpen,
  isSotwVotingOpenFor,
} from '../services/shotOfWeek';
import { saveMediaToDevice, saveLocalUriToLibrary, showPhotoPermissionAlert } from '../utils/saveMedia';
import { toStateAbbreviation } from '../data/usStates';
import { repostPost, undoRepost, getUserReposts, getFeedReposts } from '../services/reposts';

// Merges a page of original posts and a page of reposts onto the feed.
// A post shows once, and a repost beats the original, so followers who also
// follow the original author still see the "X reposted" label. The newest
// repost beats older ones (getFeedReposts returns newest first). If the
// original is already on screen from an earlier page, it's swapped in place
// for the repost; anything else already in the feed is skipped. Reposts sort
// by when they were reposted, originals by when they were posted.
function mergeFeedPage(existing, originals, reposts) {
  const incoming = new Map();
  for (const post of [...reposts, ...originals]) {
    if (!incoming.has(post.id)) incoming.set(post.id, post);
  }

  const existingIds = new Set(existing.map((p) => p.id));
  const updated = existing.map((p) => {
    const repost = incoming.get(p.id);
    return repost?.isRepost && !p.isRepost ? repost : p;
  });

  const added = [...incoming.values()].filter((p) => !existingIds.has(p.id));
  const sortTime = (p) => new Date(p.repostedAt ?? p.createdAt).getTime();
  added.sort((a, b) => sortTime(b) - sortTime(a));
  return [...updated, ...added];
}

// Drops reposts made by, or of posts from, anyone the user has blocked.
function filterBlockedReposts(reposts, excludeUserIds) {
  if (!excludeUserIds?.size) return reposts;
  return reposts.filter((r) => !excludeUserIds.has(r.userId) && !excludeUserIds.has(r.repostedBy?.id));
}

function PostSlide({
  post,
  height,
  isActive,
  isCurrent,
  isShotOfWeek,
  isSotwFinalist,
  sotwVoteState,
  onSotwVote,
  onSotwChangeVote,
  currentUserId,
  initiallyLiked,
  initiallySaved,
  initiallyReposted,
  onRepostChange,
  onRepostedByPress,
  isMuted,
  setIsMuted,
  onStatePress,
  onCoursePress,
  onUserPress,
  onCommentPress,
  onMorePress,
  onMentionPress,
  onToast,
  onLikeChange,
  watermarkCaptureRef,
}) {
  const [liked, setLiked] = useState(initiallyLiked);
  const [likeCount, setLikeCount] = useState(post.likes);
  // useState only reads its argument on mount, but the parent's like state
  // can land after that (ProfileFeed seats its posts before the liked ids
  // come back) or be corrected later (the focus refresh from Supabase), so
  // follow the props whenever they change.
  useEffect(() => {
    setLiked(initiallyLiked);
  }, [initiallyLiked]);
  useEffect(() => {
    setLikeCount(post.likes);
  }, [post.likes]);
  const [saved, setSaved] = useState(initiallySaved);
  const [reposted, setReposted] = useState(Boolean(initiallyReposted));
  const [repostCount, setRepostCount] = useState(post.reposts ?? 0);
  const [reposting, setReposting] = useState(false);
  useEffect(() => {
    setReposted(Boolean(initiallyReposted));
  }, [initiallyReposted]);
  useEffect(() => {
    setRepostCount(post.reposts ?? 0);
  }, [post.reposts]);
  // Your own posts (and demo posts with no author) can't be reposted.
  const canRepost = Boolean(post.userId) && post.userId !== currentUserId;
  const [saveCount, setSaveCount] = useState(post.saves ?? 0);
  // Whether a saved_posts row actually exists. `saved` can't tell us: it
  // flashes back to false after a save, and re-saving then is a no-op
  // insert that mustn't bump the count again.
  const savedInDb = useRef(initiallySaved);
  const [savingMedia, setSavingMedia] = useState(false);
  // A successful save flashes the button green, then reverts it to white.
  const savedFlashTimer = useRef(null);
  // Tap-to-pause lives here rather than in VideoPost because expo-video's
  // native VideoView swallows touches, so handlers inside it never fire.
  // VideoPost assigns its pause/play icon animation to videoTapFeedback.
  const [userPaused, setUserPaused] = useState(false);
  const videoTapFeedback = useRef(null);
  const isVideo = post.isVideo ?? Boolean(post.video);
  // Hold-to-2x: a long press on the left or right third of a video doubles
  // its speed until the finger lifts. The middle third is left alone so a
  // hold there doesn't fight with reading the caption / reaching buttons.
  const [holdSpeed, setHoldSpeed] = useState(false);
  const { width: screenWidth } = useWindowDimensions();

  useEffect(() => () => clearTimeout(savedFlashTimer.current), []);

  function flashSaved() {
    clearTimeout(savedFlashTimer.current);
    setSaved(true);
    savedFlashTimer.current = setTimeout(() => setSaved(false), 1500);
  }

  // Scrolling away clears a manual pause so the video autoplays on return.
  useEffect(() => {
    if (!isActive) setUserPaused(false);
  }, [isActive]);

  function handleSlideTap() {
    setUserPaused((prev) => !prev);
    if (videoTapFeedback.current) videoTapFeedback.current();
  }

  function handleSlideLongPress(event) {
    if (!isVideo) return;
    const x = event?.nativeEvent?.pageX;
    if (x == null) return;
    if (x < screenWidth / 3 || x > (screenWidth * 2) / 3) setHoldSpeed(true);
  }

  function handleSlidePressOut() {
    setHoldSpeed(false);
  }

  // Scrolling away mid-hold (the press can be cancelled without a clean
  // press-out) shouldn't leave the next visit stuck at 2x.
  useEffect(() => {
    if (!isActive) setHoldSpeed(false);
  }, [isActive]);

  // Every photo and video — own or someone else's — gets the same logo,
  // @author, hole/course and SaveitGolf wordmark (see PostWatermarkCapture).
  // Web saves the original uploaded file straight from media_url.
  async function saveMediaForPost(mediaUrl) {
    const stampedUri = await stampPostMedia({ post, captureRef: watermarkCaptureRef });
    return stampedUri ? saveLocalUriToLibrary(stampedUri) : saveMediaToDevice(mediaUrl);
  }

  useEffect(() => {
    if (isVideo) {
      console.log('Post media_type: video, isVideo:', isVideo);
      console.log('Post media_url:', post.mediaUrl || post.video);
    }
  }, [isVideo, post.mediaUrl, post.video]);

  async function toggleLike() {
    if (!currentUserId) return;
    const next = !liked;
    const nextCount = Math.max(0, likeCount + (next ? 1 : -1));
    setLiked(next);
    setLikeCount(nextCount);
    // Lift it to the parent's posts/likedPostIds so the slide stays right if
    // FlatList recycles it, and so it can be synced to other screens.
    onLikeChange?.(post.id, next, nextCount);
    try {
      if (next) {
        await likePost(post.id, currentUserId);
        await createNotification({ userId: post.userId, actorId: currentUserId, type: 'like', postId: post.id });
      } else {
        await unlikePost(post.id, currentUserId);
      }
    } catch (err) {
      console.error('Failed to toggle like:', err);
      setLiked(!next);
      setLikeCount(likeCount);
      onLikeChange?.(post.id, !next, likeCount);
    }
  }

  async function setRepost(next) {
    const prevCount = repostCount;
    const nextCount = Math.max(0, prevCount + (next ? 1 : -1));
    setReposted(next);
    setRepostCount(nextCount);
    setReposting(true);
    onRepostChange?.(post.id, next, nextCount);
    try {
      if (next) {
        await repostPost(currentUserId, post.id);
        // Best-effort, like the save notification — a failed notification
        // shouldn't undo the repost.
        createNotification({ userId: post.userId, actorId: currentUserId, type: 'repost', postId: post.id }).catch(
          (notifyErr) => console.error('Failed to send repost notification:', notifyErr)
        );
      } else {
        await undoRepost(currentUserId, post.id);
      }
    } catch (err) {
      console.error('Failed to toggle repost:', err);
      setReposted(!next);
      setRepostCount(prevCount);
      onRepostChange?.(post.id, !next, prevCount);
      onToast?.(next ? 'Could not repost — please try again' : 'Could not remove repost — please try again', 'error');
    } finally {
      setReposting(false);
    }
  }

  // Reposting is instant; undoing asks first. Alert is a no-op on web, so
  // web confirms with window.confirm instead.
  function handleRepostPress() {
    if (!currentUserId || reposting) return;
    if (!reposted) {
      setRepost(true);
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm('Remove repost?')) setRepost(false);
      return;
    }
    Alert.alert('Remove repost?', 'It will no longer show in your followers\' feeds.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => setRepost(false) },
    ]);
  }

  async function handleToggleSave() {
    if (!currentUserId) {
      onToast?.('You must be logged in to save posts', 'error');
      return;
    }

    const next = !saved;
    clearTimeout(savedFlashTimer.current);
    setSaved(next);

    // Demo/mock posts (see the report/block guard above) have no real row in
    // `posts` — their ids aren't UUIDs, so an insert into saved_posts would
    // fail the post_id foreign key. There's nothing to toggle in Supabase for
    // these, but the media itself is still real, so mirror it to the camera
    // roll instead of just failing the whole action.
    if (!post.userId) {
      if (next && post.mediaUrl) {
        setSavingMedia(true);
        try {
          await saveMediaForPost(post.mediaUrl);
          onToast?.('Saved to Camera Roll', 'success');
          flashSaved();
        } catch (mediaErr) {
          console.error('Failed to save demo post media to camera roll:', mediaErr);
          setSaved(!next);
          if (mediaErr.message === 'PERMISSION_DENIED') {
            showPhotoPermissionAlert();
          } else {
            onToast?.(mediaErr.message || 'Could not save to Camera Roll', 'error');
          }
        } finally {
          setSavingMedia(false);
        }
      }
      return;
    }

    console.log('Toggling save:', post.id, 'for user:', currentUserId, 'next:', next);
    try {
      if (next) {
        await savePost(currentUserId, post.id);
        if (!savedInDb.current) {
          savedInDb.current = true;
          setSaveCount((prev) => prev + 1);
        }
        // Best-effort — a failed notification shouldn't roll back the save
        // itself (createNotification skips saving your own post).
        createNotification({ userId: post.userId, actorId: currentUserId, type: 'save', postId: post.id }).catch(
          (notifyErr) => console.error('Failed to send save notification:', notifyErr)
        );
        if (post.mediaUrl) {
          setSavingMedia(true);
          try {
            await saveMediaForPost(post.mediaUrl);
            onToast?.('Saved to Camera Roll', 'success');
          } catch (mediaErr) {
            console.error('Failed to save media to camera roll:', mediaErr);
            if (mediaErr.message === 'PERMISSION_DENIED') {
              showPhotoPermissionAlert();
            } else {
              onToast?.(mediaErr.message || 'Could not save to Camera Roll', 'error');
            }
          } finally {
            setSavingMedia(false);
          }
        }
        flashSaved();
      } else {
        await unsavePost(currentUserId, post.id);
        if (savedInDb.current) {
          savedInDb.current = false;
          setSaveCount((prev) => Math.max(prev - 1, 0));
        }
      }
    } catch (err) {
      console.error('Failed to save post:', post.id, err);
      setSaved(!next);
      onToast?.(`Could not save this post: ${err.message || 'please try again'}`, 'error');
    }
  }

  return (
    <TouchableWithoutFeedback
      onPress={handleSlideTap}
      onLongPress={handleSlideLongPress}
      delayLongPress={300}
      onPressOut={handleSlidePressOut}
    >
      <View style={[styles.slide, { height }]}>
        {isVideo ? (
          <VideoPost
            source={post.mediaUrl || post.video}
            mobileSource={post.videoMobile}
            isActive={isActive}
            isCurrent={isCurrent}
            muted={isMuted}
            setMuted={setIsMuted}
            userPaused={userPaused}
            onTap={videoTapFeedback}
            playbackRate={holdSpeed ? 2 : 1}
          />
        ) : (
          <Image
            source={post.mediaUrl ? { uri: post.mediaUrl } : post.image}
            style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
            resizeMode="cover"
          />
        )}

        <View style={styles.dimOverlay} pointerEvents="none" />

        <LinearGradient
          colors={['transparent', 'rgba(6, 14, 26, 0.94)']}
          locations={[0, 1]}
          style={styles.bottomGradient}
          pointerEvents="none"
        />

        <View style={styles.topLeftStack} pointerEvents="box-none">
          <TouchableOpacity
            onPress={() => onCoursePress(post)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.topLeftCourseNameWrap}
          >
            <Text style={styles.topLeftCourseName}>{post.course}</Text>
          </TouchableOpacity>
          {post.subCourseName ? (
            <Text style={styles.topLeftCompositeName} numberOfLines={1}>
              {post.subCourseName}
            </Text>
          ) : post.compositeName && post.compositeName !== post.nineName ? (
            <Text style={styles.topLeftCompositeName} numberOfLines={1}>
              {post.compositeName}
            </Text>
          ) : null}
          {/* The "Which 9?" pick sits beside the hole number, styled like it.
              A single nine is also the composite name, shown once here. */}
          {(post.hole != null || post.nineName) && (
            <View style={styles.holeRow}>
              {post.hole != null && (
                <View style={styles.holeWrap}>
                  <Text style={styles.holeLabel}>Hole</Text>
                  <Text style={styles.holeNumberLarge}>{post.hole}</Text>
                </View>
              )}
              {post.nineName && (
                <View style={styles.holeWrap}>
                  <Text style={styles.holeLabel}>{post.nineName.includes(' + ') ? 'Nines' : 'Nine'}</Text>
                  <Text style={styles.nineNameLarge} numberOfLines={1}>
                    {post.nineName}
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>

        <View style={styles.actionRail}>
          <TouchableOpacity
            style={styles.railButton}
            onPress={toggleLike}
            hitSlop={{ top: 6, bottom: 6, left: 12, right: 12 }}
          >
            <Ionicons
              name={liked ? 'heart' : 'heart-outline'}
              size={28}
              color={liked ? colors.red : 'rgba(255,255,255,0.95)'}
              style={styles.railIconShadow}
            />
            <Text style={styles.railCountText}>{likeCount}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.railButton}
            onPress={() => onCommentPress(post)}
            hitSlop={{ top: 6, bottom: 6, left: 12, right: 12 }}
          >
            <Ionicons name="chatbubble-outline" size={28} color={colors.white} style={styles.railIconShadow} />
            <Text style={styles.railCountText}>{post.comments}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.railButton}
            onPress={handleToggleSave}
            disabled={savingMedia}
            hitSlop={{ top: 6, bottom: 6, left: 12, right: 12 }}
          >
            {savingMedia ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <Text style={[styles.saveButtonText, saved && styles.saveButtonTextSaved]}>
                <Text style={styles.saveButtonS}>S</Text>
                <Text style={styles.saveButtonAve}>ave</Text>
              </Text>
            )}
            <Text style={styles.railCountText}>{saveCount}</Text>
          </TouchableOpacity>
          {canRepost && (
            <TouchableOpacity
              style={styles.railButton}
              onPress={handleRepostPress}
              disabled={reposting}
              hitSlop={{ top: 6, bottom: 6, left: 12, right: 12 }}
            >
              <Ionicons
                name="repeat"
                size={28}
                color={reposted ? colors.brightGreen : colors.white}
                style={styles.railIconShadow}
              />
              <Text style={[styles.railCountText, reposted && styles.railCountTextReposted]}>{repostCount}</Text>
            </TouchableOpacity>
          )}
          {/* Demo/mock posts have no real userId — nothing in the database to
              report or block, so the option doesn't render for them. */}
          {post.userId && (
            <TouchableOpacity
              style={styles.moreButton}
              onPress={() => onMorePress(post)}
              hitSlop={{ top: 6, bottom: 6, left: 12, right: 12 }}
            >
              <Ionicons name="ellipsis-horizontal" size={24} color="rgba(255,255,255,0.85)" style={styles.railIconShadow} />
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.leftInfo}>
          {post.isRepost && post.repostedBy?.username ? (
            <TouchableOpacity
              style={styles.repostedByRow}
              onPress={() => onRepostedByPress?.(post.repostedBy)}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            >
              <Ionicons name="repeat" size={13} color={colors.muted} />
              <Text style={styles.repostedByText} numberOfLines={1}>
                {post.repostedBy.username} reposted
              </Text>
            </TouchableOpacity>
          ) : null}
          {isShotOfWeek ? (
            <ShotOfWeekBanner />
          ) : isSotwFinalist ? (
            <ShotOfWeekBanner variant="finalist" />
          ) : null}
          {sotwVoteState === 'vote' ? (
            <TouchableOpacity
              style={styles.sotwVoteButton}
              onPress={() => onSotwVote?.(post.id)}
              activeOpacity={0.8}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Text style={styles.sotwVoteButtonText}>Vote</Text>
            </TouchableOpacity>
          ) : sotwVoteState === 'voted' ? (
            <TouchableOpacity
              style={[styles.sotwVoteButton, styles.sotwVotedButton]}
              onPress={onSotwChangeVote}
              activeOpacity={0.8}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Text style={[styles.sotwVoteButtonText, styles.sotwVotedButtonText]}>Voted</Text>
            </TouchableOpacity>
          ) : sotwVoteState === 'busy' ? (
            <View style={[styles.sotwVoteButton, styles.sotwVotedButton]}>
              <ActivityIndicator size="small" color="#fff" />
            </View>
          ) : null}
          <View style={styles.avatarRow}>
            {post.avatarUrl ? (
              <Image source={{ uri: post.avatarUrl }} style={styles.avatar} />
            ) : (
              <View style={styles.avatar} />
            )}
            <TouchableOpacity onPress={() => onUserPress(post)} hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}>
              <Text style={styles.username}>{post.user}</Text>
            </TouchableOpacity>
            <Text style={styles.timeAgo}>{post.timeAgo}</Text>
          </View>
          <ExpandableCaption text={post.caption} style={styles.caption} onMentionPress={onMentionPress} />
        </View>

        {/* No state on the post (none entered, none from the API) → no
            badge, rather than an empty gray square. */}
        {post.state ? (
          <TouchableOpacity
            style={styles.stateBadge}
            onPress={() => onStatePress(post)}
            activeOpacity={0.7}
          >
            <Text style={styles.stateBadgeText}>{toStateAbbreviation(post.state)}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </TouchableWithoutFeedback>
  );
}

const COURSE_FEED_PAGE_SIZE = 10;

// The winning post is decided server-side on Saturday at 00:00 UTC (see
// calculate_sotw_winner_from_votes() in supabase/schema.sql) — this gates
// when it's pinned to the top of the feed: all Saturday and Sunday, local
// time. From Monday the feed is back to normal; the trophy stays on the
// profile grid.
function isShotOfWeekTime() {
  const day = new Date().getDay();
  return day === 6 || day === 0;
}

export default function FeedScreen({ navigation, route }) {
  const { user, profile } = useAuth();
  const { unreadCount, decrementUnread, refreshCounts } = useNotifications();
  // Bottom-tab screens stay mounted when the user switches tabs, so without
  // this a video kept playing (audio and all) after navigating away — gate
  // isActive below on focus too, not just which slide is scrolled into view
  // (Fix 8).
  const isFocused = useIsFocused();
  // Course/hole full-screen feed mode (pushed as the "CourseFeed" stack
  // route from CourseDetailScreen) — undefined/null here means this is the
  // normal main-feed tab. See getCourseFeedPosts in services/posts.js.
  const filter = route?.params?.filter ?? null;
  // Profile's Uploads-grid tap (pushed as the "ProfileFeed" stack route from
  // ProfileScreen) — a fixed, already-fetched list of one user's own posts
  // rather than a Supabase query, opened at whichever post was tapped. Reads
  // straight off route.params (not a derived object) so its identity stays
  // stable across re-renders — see the loader effect below.
  const profileFeedPosts = route?.params?.posts ?? null;
  const profileFeedStartIndex = route?.params?.startIndex ?? 0;
  const profileFeedUsername = route?.params?.username ?? null;
  const [sortMode, setSortMode] = useState('likes'); // 'likes' | 'recent' — filtered mode only, resets on remount
  const [posts, setPosts] = useState([]);
  const [shotOfWeek, setShotOfWeek] = useState(null);
  // This week's Shot of the Week finalists and every past winner, for the
  // finalist badge on feed posts (a finalist that has won gets no badge).
  const [sotwNomineeIds, setSotwNomineeIds] = useState(new Set());
  const [sotwWinnerIds, setSotwWinnerIds] = useState(new Set());
  // The main feed's voting banner, shown Friday 12am – 11:59pm while
  // there are finalists to vote on: null (hidden) or { count, voted }.
  const [sotwVoteBanner, setSotwVoteBanner] = useState(null);
  // While voting is open: this week's finalists (pinned to the top of the
  // main feed, most-liked first), the finalist the user voted for (or null),
  // and whether they've tapped "Change Vote" to re-show the other Vote buttons.
  const [sotwFinalists, setSotwFinalists] = useState([]);
  const [sotwVotedPostId, setSotwVotedPostId] = useState(null);
  const [sotwChangingVote, setSotwChangingVote] = useState(false);
  const [sotwVotingPostId, setSotwVotingPostId] = useState(null);
  // Whether it's voting day on the main feed (Friday 12am – 11:59pm,
  // or a test week). Kept separate from sotwFinalists so the previous winner
  // stays unpinned during voting even if the finalists are empty or failed
  // to load.
  const [sotwVotingActive, setSotwVotingActive] = useState(() => isSotwVotingOpen());
  const [followingOffset, setFollowingOffset] = useState(0);
  const [followingHasMore, setFollowingHasMore] = useState(true);
  // Reposts page separately from original posts (their own offset).
  const [repostOffset, setRepostOffset] = useState(0);
  const [repostsHasMore, setRepostsHasMore] = useState(true);
  const [repostedPostIds, setRepostedPostIds] = useState(new Set());
  const [loadingMoreFollowing, setLoadingMoreFollowing] = useState(false);
  const [courseFeedOffset, setCourseFeedOffset] = useState(0);
  const [courseFeedHasMore, setCourseFeedHasMore] = useState(true);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [likedPostIds, setLikedPostIds] = useState(new Set());
  const [savedPostIds, setSavedPostIds] = useState(new Set());
  const [toastMessage, setToastMessage] = useState(null);
  const [toastType, setToastType] = useState(null);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activePostId, setActivePostId] = useState(null);
  // Shared across every video in the feed (not per-post) so toggling sound
  // on one post carries over as the user scrolls to the next. Starts with
  // sound on; the speaker button mutes every video until tapped again.
  // Off-screen videos are always muted regardless (see VideoPost).
  const [isMuted, setIsMuted] = useState(false);
  const [userSearchVisible, setUserSearchVisible] = useState(false);
  const [notificationsVisible, setNotificationsVisible] = useState(false);
  const [commentPost, setCommentPost] = useState(null);
  const [actionsSheetPost, setActionsSheetPost] = useState(null);
  const [showWelcome, setShowWelcome] = useState(false);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  // The course/profile feeds' headers vary in height (safe-area inset, sort
  // toggle row, font metrics), so a hardcoded estimate drifts from the real
  // pager height — and since pagingEnabled pages by the list's actual
  // height, every slide then lands offset, showing a strip of the previous
  // post as a gap at the top. Measure the pager instead in those modes.
  const [measuredPagerHeight, setMeasuredPagerHeight] = useState(0);
  const containerHeight =
    filter || profileFeedPosts
      ? measuredPagerHeight
      : windowHeight - insets.top - HEADER_CONTENT_HEIGHT - TAB_BAR_HEIGHT;
  const postsListRef = useRef(null);
  // Single off-screen canvas shared by every PostSlide for stamping the
  // SaveitGolf watermark onto saved photos.
  const watermarkCaptureRef = useRef(null);
  // Caches the current user's following list for the lifetime of a feed load
  // so "load more" pages don't re-query it on every scroll-to-bottom.
  const followingIdsRef = useRef([]);
  const FOLLOWING_PAGE_SIZE = 20;
  // In-memory feed cache: timestamp of the last real Supabase fetch. Reads
  // that land within CACHE_DURATION of it (e.g. switching tabs and back) reuse
  // the posts already in state instead of re-querying — cuts egress for
  // returning users who aren't actually looking for new content yet. Pull-to-
  // refresh and the logo tap always bypass this via forceRefresh.
  const lastFetchRef = useRef(null);
  const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
  const loadFollowingFeed = useCallback(async () => {
    setLoadingFeed(true);
    setFollowingHasMore(true);
    try {
      if (!user?.id) {
        setPosts([]);
        return;
      }

      const [blockedIds, followingIds] = await Promise.all([
        getBlockedUserIds(user.id),
        getFollowingIds(user.id),
      ]);
      // Always include the current user so their own posts show up in their feed.
      const feedUserIds = [...new Set([user.id, ...followingIds])];
      followingIdsRef.current = feedUserIds;

      const excludeUserIds = new Set(blockedIds);
      const [firstPage, firstReposts] = await Promise.all([
        getFeedPosts({
          userIds: feedUserIds,
          excludeUserIds,
          offset: 0,
          limit: FOLLOWING_PAGE_SIZE,
        }),
        // A failed repost fetch shouldn't empty the whole feed.
        getFeedReposts(feedUserIds, FOLLOWING_PAGE_SIZE, 0).catch((err) => {
          console.error('Failed to load feed reposts:', err);
          return null;
        }),
      ]);

      setPosts(mergeFeedPage([], firstPage, filterBlockedReposts(firstReposts ?? [], excludeUserIds)));
      setFollowingOffset(firstPage.length);
      setFollowingHasMore(firstPage.length === FOLLOWING_PAGE_SIZE);
      setRepostOffset(firstReposts?.length ?? 0);
      setRepostsHasMore(firstReposts?.length === FOLLOWING_PAGE_SIZE);

      if (firstPage.length || firstReposts?.length) {
        const postIds = [...firstPage, ...(firstReposts ?? [])].map((p) => p.id);
        const [liked, saved] = await Promise.all([
          getLikedPostIds(user.id, postIds),
          getSavedPostIds(user.id, postIds),
        ]);
        setLikedPostIds(new Set(liked));
        setSavedPostIds(new Set(saved));
      }
    } catch (err) {
      console.error('Failed to load following feed:', err);
      setPosts([]);
    } finally {
      setLoadingFeed(false);
    }
  }, [user?.id]);

  // Pinned to the top of the main feed only (see the FlatList data below) —
  // the fetch itself doesn't need to be gated by isShotOfWeekTime, but
  // skipping it outside the reveal window avoids the extra round-trip on
  // every other day of the week.
  const loadShotOfWeek = useCallback(async () => {
    if (!isShotOfWeekTime()) {
      setShotOfWeek(null);
      return;
    }
    try {
      const post = await getCurrentShotOfWeek();
      setShotOfWeek(post);
      if (post && user?.id) {
        const [liked, saved] = await Promise.all([
          getLikedPostIds(user.id, [post.id]),
          getSavedPostIds(user.id, [post.id]),
        ]);
        setLikedPostIds((prev) => new Set([...prev, ...liked]));
        setSavedPostIds((prev) => new Set([...prev, ...saved]));
      }
    } catch (err) {
      console.error('Failed to load Shot of the Week:', err);
      setShotOfWeek(null);
    }
  }, [user?.id]);

  // Main feed only. Re-checked on every focus (not cached with the feed) so
  // the banner flips to "You voted" as soon as the user comes back from
  // SotwVotingScreen.
  const loadSotwVoteBanner = useCallback(async () => {
    const clearVoting = () => {
      setSotwVoteBanner(null);
      setSotwFinalists([]);
      setSotwVotedPostId(null);
    };
    if (filter || profileFeedPosts) {
      clearVoting();
      setSotwVotingActive(false);
      return;
    }
    try {
      // Fetched every day, not just Friday, because a hand-inserted
      // test week (sotw_nominees.is_test) opens voting any day. Outside the
      // window the nominee fetch is usually one query: getSotwNominees stops
      // once it sees the newest real week is already final.
      const nominees = await getSotwNominees();
      const votingOpen = isSotwVotingOpenFor(nominees);
      setSotwVotingActive(votingOpen);
      if (!votingOpen) {
        clearVoting();
        return;
      }
      const myVote = await getSotwVote(user?.id);
      setSotwVoteBanner(nominees.length > 0 ? { count: nominees.length, voted: Boolean(myVote) } : null);
      // Most-liked finalist first. Sorted once here (not on every like) so
      // the pinned slides don't reshuffle under the user mid-scroll.
      setSotwFinalists([...nominees].sort((a, b) => b.likes - a.likes));
      setSotwVotedPostId(myVote ? String(myVote) : null);
      setSotwChangingVote(false);
      if (nominees.length && user?.id) {
        const ids = nominees.map((p) => p.id);
        const [liked, saved] = await Promise.all([
          getLikedPostIds(user.id, ids),
          getSavedPostIds(user.id, ids),
        ]);
        setLikedPostIds((prev) => new Set([...prev, ...liked]));
        setSavedPostIds((prev) => new Set([...prev, ...saved]));
      }
    } catch (err) {
      console.error('Failed to load Shot of the Week voting state:', err);
      setSotwVoteBanner(null);
      setSotwFinalists([]);
      // Still keep the previous winner off the top during voting hours.
      setSotwVotingActive(isSotwVotingOpen());
    }
  }, [filter, profileFeedPosts, user?.id]);

  const handleSotwVote = useCallback(
    async (postId) => {
      if (!user?.id || sotwVotingPostId) return;
      const previous = sotwVotedPostId;
      const wasChanging = sotwChangingVote;
      // The finalists are pinned while the user hasn't voted or is changing
      // their vote, and voting unpins them (see displayedPosts), so the list
      // reflows under the user. Keep the post they just voted on on screen if
      // it's in their normal feed, otherwise go to the top of the feed.
      const jumpTo = (list) => {
        const index = Math.max(0, list.findIndex((p) => String(p.id) === String(postId)));
        setActivePostId(list[index]?.id ?? null);
        requestAnimationFrame(() => {
          if (index > 0) postsListRef.current?.scrollToIndex({ index, animated: false });
          else postsListRef.current?.scrollToOffset({ offset: 0, animated: false });
        });
      };
      setSotwVotingPostId(String(postId));
      setSotwVotedPostId(String(postId));
      setSotwChangingVote(false);
      const wasPinned = !previous || wasChanging;
      if (wasPinned) jumpTo(posts);
      try {
        await castSotwVote(user.id, postId);
        setSotwVoteBanner((prev) => (prev ? { ...prev, voted: true } : prev));
      } catch (err) {
        setSotwVotedPostId(previous);
        setSotwChangingVote(wasChanging);
        // The finalists are pinned again — go back to the one they tapped.
        if (wasPinned) jumpTo(sotwFinalists);
        if (err?.code === 'SOTW_VOTING_CLOSED') {
          showToast(err.message);
        } else {
          console.error('Failed to cast Shot of the Week vote:', err);
          showToast('Could not save your vote — please try again');
        }
      } finally {
        setSotwVotingPostId(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user?.id, sotwVotingPostId, sotwVotedPostId, sotwChangingVote, posts, sotwFinalists]
  );

  // Finalist badges only show during the voting window (Friday 12am –
  // 11:59pm local), so re-check on foreground and at every local midnight
  // too — every feed mode, not just the main feed — to drop the badge at
  // the end of Friday without the user doing anything.
  const loadSotwBadges = useCallback(() => {
    Promise.all([getSotwNomineeIds(), getShotOfWeekPostIds()])
      .then(([nomineeIds, winnerIds]) => {
        setSotwNomineeIds(nomineeIds);
        setSotwWinnerIds(winnerIds);
      })
      .catch((err) => console.error('Failed to load Shot of the Week finalists:', err));
  }, []);

  useEffect(() => {
    loadSotwBadges();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') loadSotwBadges();
    });
    let timer;
    const scheduleNext = () => {
      const nextMidnight = new Date();
      nextMidnight.setHours(24, 0, 1, 0);
      timer = setTimeout(() => {
        loadSotwBadges();
        scheduleNext();
      }, nextMidnight.getTime() - Date.now());
    };
    scheduleNext();
    return () => {
      sub.remove();
      clearTimeout(timer);
    };
  }, [loadSotwBadges]);

  // Cache-aware entry point for the main feed — skips the Supabase round trip
  // entirely when the last real fetch is still within CACHE_DURATION, unless
  // forceRefresh is set (pull-to-refresh, logo tap, or a realtime new-post
  // tap), which should always show fresh data immediately.
  const loadFeed = useCallback(
    async (forceRefresh = false) => {
      const now = Date.now();
      if (!forceRefresh && lastFetchRef.current && now - lastFetchRef.current < CACHE_DURATION) {
        console.log('Using cached feed');
        return;
      }
      await Promise.all([loadFollowingFeed(), loadShotOfWeek()]);
      lastFetchRef.current = Date.now();
    },
    [loadFollowingFeed, loadShotOfWeek]
  );

  const onRefreshFollowingFeed = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadFeed(true), refreshCounts(), loadSotwVoteBanner()]);
    setRefreshing(false);
  }, [loadFeed, refreshCounts, loadSotwVoteBanner]);

  const loadMoreFollowingPosts = useCallback(async () => {
    if (filter || profileFeedPosts || (!followingHasMore && !repostsHasMore) || loadingMoreFollowing || !user?.id)
      return;
    setLoadingMoreFollowing(true);
    try {
      const blockedIds = await getBlockedUserIds(user.id);
      const excludeUserIds = new Set(blockedIds);
      const [next, nextReposts] = await Promise.all([
        followingHasMore
          ? getFeedPosts({
              userIds: followingIdsRef.current,
              excludeUserIds,
              offset: followingOffset,
              limit: FOLLOWING_PAGE_SIZE,
            })
          : [],
        repostsHasMore
          ? getFeedReposts(followingIdsRef.current, FOLLOWING_PAGE_SIZE, repostOffset).catch((err) => {
              console.error('Failed to load more feed reposts:', err);
              return [];
            })
          : [],
      ]);

      setPosts((prev) => mergeFeedPage(prev, next, filterBlockedReposts(nextReposts, excludeUserIds)));
      if (followingHasMore) {
        setFollowingOffset((prev) => prev + next.length);
        setFollowingHasMore(next.length === FOLLOWING_PAGE_SIZE);
      }
      if (repostsHasMore) {
        setRepostOffset((prev) => prev + nextReposts.length);
        setRepostsHasMore(nextReposts.length === FOLLOWING_PAGE_SIZE);
      }

      if (next.length || nextReposts.length) {
        const ids = [...next, ...nextReposts].map((p) => p.id);
        const [liked, saved] = await Promise.all([getLikedPostIds(user.id, ids), getSavedPostIds(user.id, ids)]);
        setLikedPostIds((prev) => new Set([...prev, ...liked]));
        setSavedPostIds((prev) => new Set([...prev, ...saved]));
      }
    } catch (err) {
      console.error('Failed to load more following posts:', err);
    } finally {
      setLoadingMoreFollowing(false);
    }
  }, [
    filter,
    profileFeedPosts,
    followingHasMore,
    repostsHasMore,
    loadingMoreFollowing,
    followingOffset,
    repostOffset,
    user?.id,
  ]);

  // Re-checks every time this tab regains focus — covers both a plain tab
  // switch back to Following and a logo tap elsewhere in the app navigating
  // here (see handleLogoTap/Header below). Goes through loadFeed so a focus
  // within CACHE_DURATION of the last real fetch reuses the in-memory posts
  // instead of re-hitting Supabase. Filtered/profile-feed modes have their
  // own loaders.
  useFocusEffect(
    useCallback(() => {
      if (filter || profileFeedPosts) return;
      loadFeed();
      loadSotwVoteBanner();
    }, [loadFeed, loadSotwVoteBanner, filter, profileFeedPosts])
  );

  // Also re-check voting when the app returns to the foreground, so an app
  // left open since before Friday 12am (or Saturday 12am) switches between the
  // pinned finalists and the pinned winner without needing a tab switch.
  useEffect(() => {
    if (filter || profileFeedPosts) return undefined;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') loadSotwVoteBanner();
    });
    return () => sub.remove();
  }, [loadSotwVoteBanner, filter, profileFeedPosts]);

  // And at every local midnight while the app is open, so the voting banner
  // and pinned finalists appear at Friday 12am and give way to the pinned
  // winner at Saturday 12am (and that at Monday 12am) without any user action.
  useEffect(() => {
    if (filter || profileFeedPosts) return undefined;
    let timer;
    const scheduleNext = () => {
      const nextMidnight = new Date();
      nextMidnight.setHours(24, 0, 1, 0);
      timer = setTimeout(() => {
        loadSotwVoteBanner();
        loadShotOfWeek();
        scheduleNext();
      }, nextMidnight.getTime() - Date.now());
    };
    scheduleNext();
    return () => clearTimeout(timer);
  }, [loadSotwVoteBanner, loadShotOfWeek, filter, profileFeedPosts]);

  useEffect(() => {
    if (filter || profileFeedPosts) return; // main feed tab only
    const checkFirstTime = async () => {
      const seen = await AsyncStorage.getItem('hasSeenWelcome');
      if (!seen) {
        setShowWelcome(true);
        await AsyncStorage.setItem('hasSeenWelcome', 'true');
      }
    };
    checkFirstTime();
  }, [filter, profileFeedPosts]);

  // Profile-feed mode's "loader" — the posts are already fetched (see
  // ProfileScreen.handlePostTap), so this just seats them straight into
  // state instead of querying Supabase, then fetches save state for just
  // this user's posts the same way loadFollowingFeed does for the main feed.
  // Like state is seeded from whatever isLiked the grid already knew (so
  // the heart doesn't flicker) and then made authoritative by the focus
  // refresh below.
  useEffect(() => {
    if (!profileFeedPosts) return;
    setPosts(profileFeedPosts);
    setLikedPostIds(new Set(profileFeedPosts.filter((p) => p.isLiked).map((p) => p.id)));
    setLoadingFeed(false);
    if (user?.id && profileFeedPosts.length) {
      getSavedPostIds(user.id, profileFeedPosts.map((p) => p.id))
        .then((saved) => setSavedPostIds(new Set(saved)))
        .catch((err) => console.error('Failed to load saved state for profile feed:', err));
    }
  }, [profileFeedPosts, user?.id]);

  // The posts handed over in route.params are a snapshot of the grid that
  // opened this screen and can be stale (an old likes_count, or a like made
  // here on an earlier visit). Every time the viewer gains focus, re-read
  // likes_count and the current user's like straight from Supabase and
  // patch them in, rather than trusting the params.
  useFocusEffect(
    useCallback(() => {
      if (!profileFeedPosts || profileFeedPosts.length === 0) return;
      let cancelled = false;
      getPostLikeState(
        profileFeedPosts.map((p) => p.id),
        user?.id
      )
        .then((state) => {
          if (cancelled || state.size === 0) return;
          setPosts((prev) =>
            prev.map((p) => {
              const s = state.get(p.id);
              return s && s.likes !== p.likes ? { ...p, likes: s.likes } : p;
            })
          );
          setLikedPostIds((prev) => {
            const next = new Set(prev);
            state.forEach((s, id) => (s.liked ? next.add(id) : next.delete(id)));
            return next;
          });
        })
        .catch((err) => console.error('Failed to refresh like state for profile feed:', err));
      return () => {
        cancelled = true;
      };
    }, [profileFeedPosts, user?.id])
  );

  // Filtered mode's initial load (and reload whenever the course/hole/nine
  // being viewed or the sort mode changes) — separate from loadFollowingFeed
  // above since it's a different query shape (paginated by course/hole
  // rather than by who's followed).
  useEffect(() => {
    if (!filter) return;
    let cancelled = false;
    (async () => {
      setLoadingFeed(true);
      setPosts([]);
      setCourseFeedOffset(0);
      setCourseFeedHasMore(true);
      try {
        const first = await getCourseFeedPosts({
          courseId: filter.courseId,
          courseName: filter.courseName,
          hole: filter.hole,
          compositeName: filter.compositeName,
          subCourseName: filter.subCourseName,
          nineName: filter.nineName,
          sort: sortMode,
          offset: 0,
          limit: COURSE_FEED_PAGE_SIZE,
        });
        if (cancelled) return;
        setPosts(first);
        setCourseFeedOffset(first.length);
        setCourseFeedHasMore(first.length === COURSE_FEED_PAGE_SIZE);
        if (user?.id && first.length) {
          const ids = first.map((p) => p.id);
          const [liked, saved] = await Promise.all([getLikedPostIds(user.id, ids), getSavedPostIds(user.id, ids)]);
          if (cancelled) return;
          setLikedPostIds(new Set(liked));
          setSavedPostIds(new Set(saved));
        }
      } catch (err) {
        console.error('Failed to load course feed:', err);
        if (!cancelled) setPosts([]);
      } finally {
        if (!cancelled) setLoadingFeed(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter?.courseId, filter?.courseName, filter?.hole, filter?.compositeName, filter?.subCourseName, filter?.nineName, sortMode, user?.id]);

  const loadMoreCourseFeedPosts = useCallback(async () => {
    if (!filter || !courseFeedHasMore || loadingMorePosts) return;
    setLoadingMorePosts(true);
    try {
      const next = await getCourseFeedPosts({
        courseId: filter.courseId,
        courseName: filter.courseName,
        hole: filter.hole,
        compositeName: filter.compositeName,
        subCourseName: filter.subCourseName,
        nineName: filter.nineName,
        sort: sortMode,
        offset: courseFeedOffset,
        limit: COURSE_FEED_PAGE_SIZE,
      });
      setPosts((prev) => [...prev, ...next]);
      setCourseFeedOffset((prev) => prev + next.length);
      setCourseFeedHasMore(next.length === COURSE_FEED_PAGE_SIZE);
      if (user?.id && next.length) {
        const ids = next.map((p) => p.id);
        const [liked, saved] = await Promise.all([getLikedPostIds(user.id, ids), getSavedPostIds(user.id, ids)]);
        setLikedPostIds((prev) => new Set([...prev, ...liked]));
        setSavedPostIds((prev) => new Set([...prev, ...saved]));
      }
    } catch (err) {
      console.error('Failed to load more posts:', err);
    } finally {
      setLoadingMorePosts(false);
    }
  }, [filter, courseFeedHasMore, loadingMorePosts, courseFeedOffset, sortMode, user?.id]);

  useEffect(() => {
    // Profile-feed mode opens on whichever post was tapped in the grid, not
    // necessarily the first one — see FlatList's initialScrollIndex below,
    // which this keeps in sync with so the right slide starts active
    // (autoplaying video, etc.) before the user scrolls at all.
    //
    // Only falls back to that default when the active post has left the
    // list. `posts` also changes for in-place updates (a like or repost
    // bumping a count, a new comment, a load-more page), and resetting then
    // made the slide on screen inactive, pausing its video for good. When a
    // replacement does change what's on screen (refresh, sort), FlatList's
    // onViewableItemsChanged fires for the new item and re-picks it.
    // Pinned Shot of the Week finalists sit ahead of `posts`, so the first
    // finalist is the default slide while they're showing.
    const startIndex = profileFeedPosts ? profileFeedStartIndex : 0;
    setActivePostId((prev) =>
      prev != null &&
      (prev === shotOfWeek?.id || sotwFinalists.some((p) => p.id === prev) || posts.some((p) => p.id === prev))
        ? prev
        : (!sotwVotedPostId && sotwFinalists[0]?.id) || posts[startIndex]?.id || posts[0]?.id || null
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts, sotwFinalists]);

  // In the normal tab mode, 'Map' is a sibling screen inside the same Tab
  // navigator so a plain navigate('Map', ...) resolves directly. In filtered
  // or profile-feed mode, FeedScreen is pushed as its own top-level stack
  // screen (see RootNavigator's "CourseFeed"/"ProfileFeed" routes) — from
  // there 'Map' only exists nested inside 'Tabs', so it has to be addressed
  // explicitly (same pattern CourseDetailScreen already uses for its own
  // "View on Map" button).
  const navigateToMap = (screenParams) => {
    if (filter || profileFeedPosts) {
      navigation.navigate('Tabs', { screen: 'Map', params: screenParams });
    } else {
      navigation.navigate('Map', screenParams);
    }
  };

  const handleStatePress = (post) => {
    navigateToMap({
      focusCourse: {
        id: post.courseId ?? null,
        name: post.course,
        city: post.city ?? null,
        state: post.state ?? null,
        lat: post.lat ?? null,
        lng: post.lng ?? null,
      },
      timestamp: Date.now(),
    });
  };

  // A course name tapped inside a post is the one place that goes straight
  // to Course Detail — everywhere on the map (search, pins, lists) is
  // pin-first with a popup. The post's state badge still opens the map.
  const handleCoursePress = (post) => {
    navigation.navigate('CourseDetail', {
      courseId: post.courseId ?? null,
      courseName: post.course,
      city: post.city ?? null,
      state: post.state ?? null,
      lat: post.lat ?? null,
      lng: post.lng ?? null,
    });
  };

  // Sort bar's third pill (filtered/course-feed mode only) — jumps to the
  // Hole by Hole grid for this course rather than toggling a sort mode, so
  // it always navigates instead of setting sortMode. CourseDetailScreen
  // defaults its own activeTab to 'Hole by Hole', so a plain navigate lands
  // there directly.
  const handleGoToHoleByHole = () => {
    if (!filter) return;
    navigation.navigate('CourseDetail', {
      courseId: filter.courseId,
      courseName: filter.courseName,
    });
  };

  // Logo tap while already on the main Following feed — every other screen
  // just falls through to Header's default navigate('Following'), but that
  // would be a no-op here since we're already on this tab, so scroll to the
  // top and pull a fresh page instead.
  const handleLogoTap = () => {
    postsListRef.current?.scrollToOffset({ offset: 0, animated: true });
    onRefreshFollowingFeed();
  };

  const handleUserPress = (post) => {
    if (!post.user) return;
    navigation.navigate('UserProfile', { username: post.user });
  };

  const handleRepostedByPress = (repostedBy) => {
    if (!repostedBy?.username) return;
    navigation.navigate('UserProfile', { username: repostedBy.username });
  };

  const handleRepostChange = useCallback((postId, reposted, reposts) => {
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, reposts } : p)));
    setShotOfWeek((prev) => (prev && prev.id === postId ? { ...prev, reposts } : prev));
    setRepostedPostIds((prev) => {
      const next = new Set(prev);
      if (reposted) next.add(postId);
      else next.delete(postId);
      return next;
    });
  }, []);

  const handleMentionPress = (username) => {
    if (!username) return;
    navigation.navigate('UserProfile', { username });
  };

  const handleNotificationActorPress = (notification) => {
    if (!notification.actorUsername) return;
    if (!notification.read) {
      decrementUnread(notification.type);
    }
    setNotificationsVisible(false);
    navigation.navigate('UserProfile', { username: notification.actorUsername });
  };

  // A postId notification scrolls the already-mounted posts list when the
  // post is in it, else opens the post on its own (ProfileFeed). "follow"
  // has no post, so it goes to the follower's profile.
  const handleNotificationPress = (notification) => {
    if (!notification.read) {
      decrementUnread(notification.type);
    }

    if (notification.type === 'follow') {
      setNotificationsVisible(false);
      navigation.navigate('UserProfile', { username: notification.actorUsername });
      return;
    }

    if (notification.postId) {
      const index = posts.findIndex((p) => p.id === notification.postId);
      if (index === -1) {
        // Usually your own post (likes/comments/saves are on your uploads),
        // which the Following feed doesn't include — fetch it and open it
        // on its own in the ProfileFeed viewer instead.
        setNotificationsVisible(false);
        getPostById(notification.postId)
          .then((post) => {
            if (!post) {
              showToast('That post is no longer available', 'error');
              return;
            }
            navigation.navigate('ProfileFeed', { posts: [post], startIndex: 0, username: post.user });
          })
          .catch((err) => {
            console.error('Failed to open notification post:', err);
            showToast("Couldn't open that post", 'error');
          });
        return;
      }
      setNotificationsVisible(false);
      setActivePostId(notification.postId);
      requestAnimationFrame(() => {
        postsListRef.current?.scrollToIndex({ index, animated: true });
      });
    }
  };

  // Likes made on this screen since it last lost focus, by post id — sent
  // to the other screens (profile grids, the Following feed) on blur.
  const pendingLikeChangesRef = useRef(new Map());

  const handleLikeChange = useCallback((postId, liked, likes) => {
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, likes } : p)));
    setShotOfWeek((prev) => (prev && prev.id === postId ? { ...prev, likes } : prev));
    setLikedPostIds((prev) => {
      const next = new Set(prev);
      if (liked) next.add(postId);
      else next.delete(postId);
      return next;
    });
    pendingLikeChangesRef.current.set(postId, { id: postId, likes, liked });
  }, []);

  // Runs when this screen blurs or is popped (the back button / swipe from
  // ProfileFeed), so the screen being returned to already has the new
  // likes_count and isLiked in its own posts array.
  useFocusEffect(
    useCallback(
      () => () => {
        const pending = pendingLikeChangesRef.current;
        if (pending.size === 0) return;
        publishLikeChanges([...pending.values()]);
        pending.clear();
      },
      []
    )
  );

  // Likes made on another FeedScreen instance (e.g. a ProfileFeed opened
  // from the Following feed) — keeps this one's cached posts and hearts
  // current. Hearts here come from likedPostIds, not post.isLiked.
  useEffect(
    () =>
      subscribeLikeChanges((updates) => {
        setPosts((prev) => applyLikeUpdates(prev, updates));
        setShotOfWeek((prev) => (prev ? applyLikeUpdates([prev], updates)[0] : prev));
        setLikedPostIds((prev) => {
          const next = new Set(prev);
          updates.forEach((u) => (u.liked ? next.add(u.id) : next.delete(u.id)));
          return next;
        });
      }),
    []
  );

  const handleCommentPosted = (postId) => {
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, comments: p.comments + 1 } : p)));
  };

  const handleCommentDeleted = (postId) => {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, comments: Math.max(0, p.comments - 1) } : p))
    );
  };

  const handleReportPost = async (post, reason) => {
    if (!user?.id) return;
    try {
      const { autoHidden } = await reportPost(user.id, {
        postId: post.id,
        reason,
        reporterUsername: profile?.username ?? user.email ?? 'a golfer',
        mediaUrl: post.mediaUrl,
      });
      setToastMessage(
        autoHidden ? 'Post reported and removed from the feed' : 'Post reported. Thanks for letting us know.'
      );
      if (autoHidden) {
        setPosts((prev) => prev.filter((p) => p.id !== post.id));
      }
    } catch (err) {
      console.error('Failed to report post:', err);
      setToastMessage(
        err.code === '23505' ? "You've already reported this post." : 'Could not report this post. Please try again.'
      );
    }
  };

  const handleBlockUser = async (post) => {
    if (!user?.id || !post.userId) return;
    try {
      await blockUser(user.id, post.userId);
      setPosts((prev) => prev.filter((p) => p.userId !== post.userId));
      setToastMessage(`Blocked @${post.user}`);
    } catch (err) {
      console.error('Failed to block user:', err);
      setToastMessage('Could not block this user. Please try again.');
    }
  };

  // Equivalent of an Intersection Observer for React Native: fires whenever
  // the set of on-screen list items changes so we can play only the post
  // that's actually visible and pause everything else.
  const showToast = useCallback((message, type = null) => {
    setToastMessage(message);
    setToastType(type);
  }, []);

  // Pinned to the very top of the main feed, ahead of its normal
  // chronological position (deduped by id so it doesn't also show twice).
  // Filtered/profile-feed modes never set shotOfWeek, so this is a no-op
  // pass-through there.
  //
  // During Shot of the Week voting (Friday 12am – 11:59pm) the
  // previous winner is never pinned. Until the user votes (or while they're
  // changing their vote), the five finalists take that spot instead:
  // most-liked first, then the normal feed with those posts removed. Once
  // they've voted (or if the finalists haven't loaded) it's just the normal
  // feed, where finalists sit in their usual
  // place and the voting banner scrolls to them. A finalist that's also in
  // `posts` keeps its fresher in-feed copy (live counts, repost label). The
  // winner is pinned all Saturday and Sunday.
  const displayedPosts = useMemo(() => {
    if (sotwVotingActive || sotwFinalists.length) {
      if ((sotwVotedPostId && !sotwChangingVote) || !sotwFinalists.length) return posts;
      const finalistIds = new Set(sotwFinalists.map((p) => p.id));
      const inFeed = new Map(posts.filter((p) => finalistIds.has(p.id)).map((p) => [p.id, p]));
      return [
        ...sotwFinalists.map((p) => inFeed.get(p.id) ?? p),
        ...posts.filter((p) => !finalistIds.has(p.id)),
      ];
    }
    if (!shotOfWeek) return posts;
    return [{ ...shotOfWeek, isShotOfWeek: true }, ...posts.filter((p) => p.id !== shotOfWeek.id)];
  }, [posts, shotOfWeek, sotwFinalists, sotwVotingActive, sotwVotedPostId, sotwChangingVote]);

  const sotwFinalistIdSet = useMemo(() => new Set(sotwFinalists.map((p) => String(p.id))), [sotwFinalists]);

  // What the vote control under a finalist's banner shows: 'vote' (a white
  // Vote button), 'voted' (a black Voted button), 'busy' (saving), or null
  // (nothing — the user voted for a different finalist). Tapping Voted puts
  // every finalist back to 'vote' so the user can pick again.
  const sotwVoteStateFor = (postId) => {
    const id = String(postId);
    if (!user?.id || !sotwFinalistIdSet.has(id)) return null;
    if (sotwVotingPostId === id) return 'busy';
    if (!sotwVotedPostId || sotwChangingVote) return 'vote';
    if (sotwVotedPostId === id) return 'voted';
    return null;
  };

  // Re-pins all five finalists to the top with Vote buttons and keeps the
  // tapped post on screen. The saved vote stays until a new one is cast
  // (castSotwVote upserts), so backing out of a change loses nothing.
  // Unlimited changes until the Friday 11:59pm deadline.
  const startSotwVoteChange = useCallback(
    (focusPostId) => {
      if (!sotwFinalists.length) return false;
      const index = Math.max(0, sotwFinalists.findIndex((p) => String(p.id) === String(focusPostId)));
      setSotwChangingVote(true);
      setActivePostId(sotwFinalists[index].id);
      requestAnimationFrame(() => {
        if (index > 0) postsListRef.current?.scrollToIndex({ index, animated: false });
        else postsListRef.current?.scrollToOffset({ offset: 0, animated: false });
      });
      return true;
    },
    [sotwFinalists]
  );

  const handleSotwChangeVote = useCallback(() => {
    startSotwVoteChange(sotwVotedPostId);
  }, [startSotwVoteChange, sotwVotedPostId]);

  // The voting banner: scrolls to the first finalist in the feed. If the
  // user has already voted, it re-pins the finalists with Vote buttons (same
  // as tapping Voted) so they can pick a different one. If no finalist is in
  // their feed, it opens the voting screen instead.
  const handleSotwBannerPress = () => {
    if (sotwVotedPostId && !sotwChangingVote && startSotwVoteChange(sotwFinalists[0]?.id)) return;
    const index = displayedPosts.findIndex((p) => sotwFinalistIdSet.has(String(p.id)));
    if (index < 0) {
      navigation.navigate('SotwVoting');
      return;
    }
    setActivePostId(displayedPosts[index].id);
    postsListRef.current?.scrollToIndex({ index, animated: true });
  };

  // Which on-screen posts the user has already reposted — checked once per
  // post id as posts arrive, in every feed mode. Demo posts (no userId)
  // aren't real rows, so they're skipped.
  const repostCheckedIdsRef = useRef(new Set());
  useEffect(() => {
    if (!user?.id) return;
    const ids = displayedPosts
      .filter((p) => p.userId && !repostCheckedIdsRef.current.has(p.id))
      .map((p) => p.id);
    if (ids.length === 0) return;
    ids.forEach((id) => repostCheckedIdsRef.current.add(id));
    getUserReposts(user.id, ids)
      .then((reposted) => {
        if (reposted.length) setRepostedPostIds((prev) => new Set([...prev, ...reposted]));
      })
      .catch((err) => {
        console.error('Failed to load repost state:', err);
        ids.forEach((id) => repostCheckedIdsRef.current.delete(id));
      });
  }, [displayedPosts, user?.id]);

  // A slide only becomes active once it's (nearly) fully on screen. At the
  // old 60% threshold the next video started playing mid-swipe, before the
  // user had actually landed on it. Slides are full-height and paged, so at
  // most one item can clear 90% at a time; while none does (mid-swipe), the
  // previous slide stays active rather than jumping ahead.
  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 90,
    minimumViewTime: 100,
  }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }) => {
    const visible = viewableItems.find((v) => v.isViewable);
    if (visible) {
      setActivePostId(visible.item.id);
    }
  }).current;

  const filteredCourseLabel =
    filter?.subCourseName && filter.subCourseName !== UNGROUPED_SUB_COURSE
      ? `${filter.subCourseName} — ${filter.courseName}`
      : filter?.courseName;
  const filteredTitle = filter
    ? filter.hole != null
      ? `Hole ${filter.hole}${
          filter.nineName
            ? ` — ${filter.nineName}`
            : filter.compositeName && filter.compositeName !== UNGROUPED_NINE
              ? ` — ${filter.compositeName}`
              : ''
        } — ${filteredCourseLabel}`
      : filteredCourseLabel
    : null;
  const filteredEmptyText =
    filter?.hole != null ? 'No posts on this hole yet.' : 'No posts at this course yet. Be the first to post!';

  return (
    <View style={styles.screen}>
      {filter ? (
        <View style={[styles.filteredHeader, { paddingTop: insets.top + 8 }]}>
          <View style={styles.filteredHeaderTopRow}>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="chevron-back" size={24} color={colors.red} />
            </TouchableOpacity>
            <Text style={styles.filteredHeaderTitle} numberOfLines={1}>
              {filteredTitle}
            </Text>
          </View>
          <View style={styles.sortToggleRow}>
            <TouchableOpacity
              style={[styles.sortToggleOption, sortMode === 'likes' && styles.sortToggleOptionActive]}
              onPress={() => setSortMode('likes')}
            >
              <Text style={[styles.sortToggleText, sortMode === 'likes' && styles.sortToggleTextActive]}>
                Most Liked
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sortToggleOption, sortMode === 'recent' && styles.sortToggleOptionActive]}
              onPress={() => setSortMode('recent')}
            >
              <Text style={[styles.sortToggleText, sortMode === 'recent' && styles.sortToggleTextActive]}>
                Most Recent
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sortToggleOption} onPress={handleGoToHoleByHole}>
              <Text style={styles.sortToggleText}>Hole by Hole</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : profileFeedPosts ? (
        <View style={[styles.profileFeedHeader, { paddingTop: insets.top + 8 }]}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="chevron-back" size={24} color={colors.red} />
          </TouchableOpacity>
          <Text style={styles.profileFeedHeaderTitle} numberOfLines={1}>
            {profileFeedUsername ? `@${profileFeedUsername}` : 'Posts'}
          </Text>
          <View style={styles.profileFeedHeaderSpacer} />
        </View>
      ) : (
        <Header
          onLogoPress={handleLogoTap}
          right={
            <View style={styles.headerActions}>
              <TouchableOpacity
                style={styles.headerIconButton}
                onPress={() => navigation.navigate('FindGolfers')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="person-add" size={22} color={colors.white} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.headerIconButton}
                onPress={() => setUserSearchVisible(true)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="search-outline" size={22} color={colors.white} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.headerIconButton}
                onPress={() => setNotificationsVisible(true)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="notifications-outline" size={22} color={colors.white} />
                {unreadCount > 0 && (
                  <View style={styles.unreadBadge}>
                    <Text style={styles.unreadBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          }
        />
      )}

      <View
        style={styles.pagerContainer}
        onLayout={(e) => setMeasuredPagerHeight(Math.round(e.nativeEvent.layout.height))}
      >
        {loadingFeed ? (
          <ActivityIndicator color={colors.red} size="large" style={{ marginTop: 40 }} />
        ) : displayedPosts.length === 0 && !filter && !profileFeedPosts ? (
          // New users start out following nobody, so this is the first thing
          // they see — point them at golfers to follow and courses to explore.
          <View style={styles.noPostsState}>
            <Text style={styles.noPostsLogo}>Save it Golf</Text>
            <Image
              source={require('../../assets/icon.png')}
              style={styles.noPostsLogoImage}
              resizeMode="contain"
            />
            <Text style={styles.noPostsTitle}>Welcome to SaveitGolf!</Text>
            <Text style={styles.noPostsSubtitle}>
              Follow other golfers to see their shots here, or explore courses to find posts near you.
            </Text>
            <TouchableOpacity style={styles.noPostsPrimaryButton} onPress={() => setUserSearchVisible(true)}>
              <Text style={styles.noPostsPrimaryButtonText}>🔍 Find Golfers to Follow</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.noPostsSecondaryButton} onPress={() => navigateToMap()}>
              <Text style={styles.noPostsSecondaryButtonText}>🗺️ Explore Courses</Text>
            </TouchableOpacity>
          </View>
        ) : displayedPosts.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="people-outline" size={36} color={colors.muted} />
            <Text style={styles.emptyStateText}>
              {filter ? filteredEmptyText : 'No posts yet.'}
            </Text>
          </View>
        ) : (
          containerHeight > 0 && (
            <FlatList
              ref={postsListRef}
              data={displayedPosts}
              keyExtractor={(item) => item.id}
              // Vote button state lives outside `data`, so tell the list to
              // re-render its rows when it changes.
              extraData={`${sotwVotedPostId}|${sotwChangingVote}|${sotwVotingPostId}`}
              renderItem={({ item }) => (
                <PostSlide
                  post={item}
                  height={containerHeight}
                  isActive={item.id === activePostId && isFocused}
                  isCurrent={item.id === activePostId}
                  isShotOfWeek={item.isShotOfWeek}
                  isSotwFinalist={
                    sotwNomineeIds.has(String(item.id)) && !sotwWinnerIds.has(String(item.id))
                  }
                  sotwVoteState={sotwVoteStateFor(item.id)}
                  onSotwVote={handleSotwVote}
                  onSotwChangeVote={handleSotwChangeVote}
                  currentUserId={user?.id}
                  initiallyLiked={likedPostIds.has(item.id)}
                  initiallySaved={savedPostIds.has(item.id)}
                  initiallyReposted={repostedPostIds.has(item.id)}
                  onRepostChange={handleRepostChange}
                  onRepostedByPress={handleRepostedByPress}
                  isMuted={isMuted}
                  setIsMuted={setIsMuted}
                  onStatePress={handleStatePress}
                  onCoursePress={handleCoursePress}
                  onUserPress={handleUserPress}
                  onCommentPress={setCommentPost}
                  onMorePress={setActionsSheetPost}
                  onMentionPress={handleMentionPress}
                  onToast={showToast}
                  onLikeChange={handleLikeChange}
                  watermarkCaptureRef={watermarkCaptureRef}
                />
              )}
              pagingEnabled
              showsVerticalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={containerHeight}
              snapToAlignment="start"
              initialScrollIndex={profileFeedPosts ? profileFeedStartIndex : undefined}
              getItemLayout={(_, index) => ({
                length: containerHeight,
                offset: containerHeight * index,
                index,
              })}
              onScrollToIndexFailed={(info) => {
                requestAnimationFrame(() => {
                  postsListRef.current?.scrollToIndex({ index: info.index, animated: true });
                });
              }}
              viewabilityConfig={viewabilityConfig}
              onViewableItemsChanged={onViewableItemsChanged}
              refreshControl={
                !filter && !profileFeedPosts ? (
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefreshFollowingFeed}
                    tintColor="#4dd860"
                    colors={['#4dd860']}
                  />
                ) : undefined
              }
              onEndReached={
                filter ? loadMoreCourseFeedPosts : !profileFeedPosts ? loadMoreFollowingPosts : undefined
              }
              onEndReachedThreshold={0.6}
              ListFooterComponent={
                (filter && loadingMorePosts) || (!filter && !profileFeedPosts && loadingMoreFollowing) ? (
                  <ActivityIndicator color={colors.red} size="small" style={styles.loadMoreSpinner} />
                ) : null
              }
              initialNumToRender={2}
              maxToRenderPerBatch={2}
              windowSize={3}
              removeClippedSubviews
            />
          )
        )}
        {/* Floats over the top of the video like the course/hole overlay —
            absolutely positioned so it never takes up a row in the layout. */}
        {sotwVoteBanner && (
          <View style={styles.sotwVoteBannerWrap} pointerEvents="box-none">
            <TouchableOpacity style={styles.sotwVoteBanner} onPress={handleSotwBannerPress} activeOpacity={0.8}>
              <Text style={styles.sotwVoteBannerText} numberOfLines={1}>
                {sotwVotedPostId && !sotwChangingVote
                  ? '🏆 Voting is open — tap to change your vote'
                  : '🏆 Voting is open — pick your Shot of the Week'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      <UserSearchModal
        visible={userSearchVisible}
        onClose={() => setUserSearchVisible(false)}
        currentUserId={user?.id}
        navigation={navigation}
      />

      <NotificationPanel
        visible={notificationsVisible}
        onClose={() => setNotificationsVisible(false)}
        userId={user?.id}
        onPressNotification={handleNotificationPress}
        onPressActor={handleNotificationActorPress}
      />

      <CommentSheet
        visible={Boolean(commentPost)}
        onClose={() => setCommentPost(null)}
        post={commentPost}
        currentUserId={user?.id}
        onCommentPosted={handleCommentPosted}
        onCommentDeleted={handleCommentDeleted}
        onMentionPress={handleMentionPress}
        onUserPress={handleMentionPress}
      />

      <PostActionsSheet
        visible={Boolean(actionsSheetPost)}
        post={actionsSheetPost}
        onClose={() => setActionsSheetPost(null)}
        onReport={handleReportPost}
        onBlock={handleBlockUser}
      />

      <PostWatermarkCapture ref={watermarkCaptureRef} />

      <Toast
        message={toastMessage}
        type={toastType}
        onHide={() => {
          setToastMessage(null);
          setToastType(null);
        }}
      />

      {showWelcome && (
        <TouchableOpacity
          onPress={() => setShowWelcome(false)}
          activeOpacity={1}
          style={styles.welcomeOverlay}
        >
          <Image
            source={require('../../assets/icon.png')}
            style={styles.welcomeIcon}
            resizeMode="contain"
          />
          <Text style={styles.welcomeTitle}>Welcome to SaveitGolf</Text>
          <Text style={styles.welcomeSubtitle}>
            Discover courses, share your shots hole by hole and connect with golfers near you
          </Text>
          <Text style={styles.welcomeFounderNote}>
            Follow other golfers to build your feed
          </Text>
          <View style={styles.welcomeCta}>
            <Text style={styles.welcomeCtaText}>Let's Play</Text>
          </View>
          <Text style={styles.welcomeDismissHint}>Tap anywhere to continue</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.navy,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  headerIconButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#c0001a',
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    zIndex: 10,
  },
  unreadBadgeText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 12,
  },
  // Course/hole filtered mode's header — back button + title, then the
  // Most Liked/Most Recent sort toggle below it — in place of the normal
  // Header + filter pills (see FeedScreen's `filter` prop).
  filteredHeader: {
    backgroundColor: colors.navy,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.navyBorder,
  },
  filteredHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  filteredHeaderTitle: {
    flex: 1,
    fontFamily: 'Cinzel_700Bold',
    fontSize: 16,
    color: colors.white,
  },
  sortToggleRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 6,
  },
  sortToggleOption: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: '#1a2e4a',
  },
  sortToggleOptionActive: {
    backgroundColor: colors.red,
  },
  // Profile-feed mode's header — back button + the viewed user's @username,
  // in place of the normal Header + filter pills (see FeedScreen's
  // `profileFeedPosts`). Same back-button/title row as filteredHeader above,
  // just without the sort toggle row below it.
  profileFeedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.navy,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.navyBorder,
  },
  profileFeedHeaderTitle: {
    flex: 1,
    fontFamily: 'Cinzel_700Bold',
    fontSize: 16,
    color: colors.white,
    textAlign: 'center',
  },
  profileFeedHeaderSpacer: {
    width: 24,
  },
  sortToggleText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  sortToggleTextActive: {
    color: colors.white,
  },
  loadMoreSpinner: {
    paddingVertical: 20,
  },
  pagerContainer: {
    flex: 1,
  },
  // Sits directly under the finalist banner: white "Vote", black "Voted".
  sotwVoteButton: {
    alignSelf: 'flex-start',
    minHeight: 32,
    minWidth: 76,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 18,
    marginTop: -2,
    marginBottom: 10,
  },
  sotwVoteButtonText: {
    color: '#000',
    fontSize: 14,
    fontWeight: '700',
  },
  sotwVotedButton: {
    backgroundColor: '#000',
  },
  sotwVotedButtonText: {
    color: '#fff',
  },
  // Small centered gold pill floating over the top of the video during voting.
  sotwVoteBannerWrap: {
    position: 'absolute',
    top: 12,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  sotwVoteBanner: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.gold,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  sotwVoteBannerText: {
    color: colors.navy,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
    marginTop: 60,
  },
  emptyStateText: {
    color: colors.muted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 19,
  },
  noPostsState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.navy,
    padding: 32,
  },
  noPostsLogo: {
    fontFamily: 'DancingScript_700Bold',
    fontSize: 36,
    color: colors.white,
    marginBottom: 8,
    // Room for the script "f" swash — see Header's logo style.
    paddingRight: 8,
  },
  noPostsLogoImage: {
    width: 120,
    height: 120,
    borderRadius: 24,
    marginVertical: 16,
  },
  noPostsTitle: {
    fontFamily: 'Cinzel_700Bold',
    fontSize: 20,
    color: colors.white,
    textAlign: 'center',
    marginBottom: 12,
  },
  noPostsSubtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.6)',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 32,
  },
  noPostsPrimaryButton: {
    backgroundColor: colors.brightGreen,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 32,
    marginBottom: 12,
    width: '100%',
    alignItems: 'center',
  },
  noPostsPrimaryButtonText: {
    color: colors.brightGreenText,
    fontSize: 15,
    fontWeight: '700',
  },
  noPostsSecondaryButton: {
    backgroundColor: '#1a2e4a',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 32,
    width: '100%',
    alignItems: 'center',
    borderWidth: 0.5,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  noPostsSecondaryButtonText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '600',
  },
  welcomeOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(13,31,60,0.95)',
    zIndex: 100,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  welcomeIcon: {
    width: 120,
    height: 120,
    borderRadius: 24,
    marginVertical: 16,
  },
  welcomeTitle: {
    fontFamily: 'Cinzel_700Bold',
    fontSize: 24,
    color: colors.white,
    textAlign: 'center',
    marginBottom: 12,
  },
  welcomeSubtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.6)',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 12,
  },
  welcomeFounderNote: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.4)',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 32,
  },
  welcomeCta: {
    backgroundColor: colors.brightGreen,
    borderRadius: 12,
    padding: 16,
    paddingHorizontal: 40,
    marginBottom: 16,
  },
  welcomeCtaText: {
    color: '#0d2a0d',
    fontSize: 16,
    fontWeight: '700',
  },
  welcomeDismissHint: {
    color: 'rgba(255,255,255,0.25)',
    fontSize: 11,
  },
  slide: {
    width: '100%',
    backgroundColor: colors.navyLight,
    position: 'relative',
    overflow: 'hidden',
  },
  dimOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6, 14, 26, 0.15)',
  },
  bottomGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '55%',
  },
  topLeftStack: {
    position: 'absolute',
    top: 12,
    left: 14,
    maxWidth: 175,
  },
  // No backing plate — the heavy text shadow on topLeftCourseName keeps it
  // legible over bright skies. alignSelf keeps the tap target hugging the text.
  topLeftCourseNameWrap: {
    alignSelf: 'flex-start',
  },
  topLeftCourseName: {
    fontFamily: 'Cinzel_700Bold',
    fontSize: 16,
    color: colors.white,
    textShadowColor: 'rgba(0,0,0,0.95)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  topLeftCompositeName: {
    fontFamily: 'Cinzel_700Bold',
    fontStyle: 'italic',
    fontSize: 11,
    color: '#a8c0e0',
    marginTop: 2,
    textShadowColor: 'rgba(0, 0, 0, 0.7)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  holeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  holeWrap: {
    marginTop: 6,
    alignSelf: 'flex-start',
    alignItems: 'center',
  },
  holeLabel: {
    color: '#c0001a',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  holeNumberLarge: {
    color: '#c0001a',
    fontSize: 28,
    fontWeight: '700',
    lineHeight: 30,
  },
  // Same red as the hole number, smaller since it's a word, not a digit —
  // bottom-aligned with it via the matching lineHeight.
  nineNameLarge: {
    color: '#c0001a',
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 30,
  },
  actionRail: {
    position: 'absolute',
    right: 6,
    bottom: 120,
    alignItems: 'center',
  },
  railButton: {
    alignItems: 'center',
    marginBottom: 22,
  },
  moreButton: {
    alignItems: 'center',
    marginTop: 10,
  },
  railIconShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  railCountText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
    textShadowColor: 'rgba(0, 0, 0, 0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  saveButtonText: {
    fontFamily: 'DancingScript_700Bold',
    color: colors.white,
    textShadowColor: 'rgba(0, 0, 0, 0.7)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  saveButtonS: {
    fontSize: 22,
  },
  saveButtonAve: {
    fontSize: 16,
  },
  saveButtonTextSaved: {
    color: colors.brightGreen,
  },
  railCountTextReposted: {
    color: colors.brightGreen,
  },
  repostedByRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginBottom: 6,
  },
  repostedByText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 4,
    textShadowColor: 'rgba(0, 0, 0, 0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  leftInfo: {
    position: 'absolute',
    left: 16,
    right: 60,
    // Was 76 (Fix 6) — that raised it too far off the bottom edge on the
    // course page's All Posts/Hole by Hole feeds. Settled back down.
    bottom: 45,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.navyBorder,
    marginRight: 8,
    borderWidth: 1,
    borderColor: colors.navyBorder,
  },
  username: {
    color: colors.white,
    fontWeight: '700',
    fontSize: 15,
    marginRight: 8,
    textShadowColor: 'rgba(0, 0, 0, 0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  timeAgo: {
    color: colors.muted,
    fontSize: 10,
  },
  caption: {
    color: colors.white,
    fontSize: 14,
    lineHeight: 20,
    textShadowColor: 'rgba(0, 0, 0, 0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  stateBadge: {
    position: 'absolute',
    // Raised off the corner but kept below the action rail (bottom: 120).
    right: 16,
    bottom: 40,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(6, 14, 26, 0.65)',
  },
  stateBadgeText: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
});
