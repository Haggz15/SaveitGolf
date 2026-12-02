import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as VideoThumbnails from 'expo-video-thumbnails';
import VideoTrimmer from '../../../modules/video-trimmer';
import colors from '../../theme/colors';

export const MAX_TRIM_SECONDS = 60;
const MIN_TRIM_SECONDS = 1;
// The handles can't cross: at least this much stays between them.
const MIN_HANDLE_GAP_SECONDS = 0.1;
const HANDLE_WIDTH = 18;
const THUMBNAIL_COUNT = 8;

// Whether this build can trim on device (null on web and on store builds
// made before the VideoTrimmer native module existed).
export const isVideoTrimAvailable = () => !!VideoTrimmer;

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function formatLength(seconds) {
  return seconds < 10 ? `${(Math.round(seconds * 10) / 10).toFixed(1)}s` : `${Math.round(seconds)}s`;
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

// Slide-up trim editor: the video loops over the selected range above a
// thumbnail timeline with start/end handles. "Done" cuts the range into a
// new file with the VideoTrimmer native module (the source file is never
// modified) and calls onDone({ uri, range }), or onDone(null) when the whole
// video is kept. "Cancel" discards the changes.
//
// `uri` is always the untrimmed video, and `initialRange` the previous trim
// ({ start, end } in seconds), so trimming again starts from the full clip.
export default function TrimVideoModal({ visible, uri, initialRange, onCancel, onDone }) {
  const insets = useSafeAreaInsets();
  const [duration, setDuration] = useState(0);
  const [range, setRange] = useState({ start: 0, end: 0 });
  const [timelineWidth, setTimelineWidth] = useState(0);
  const [thumbnails, setThumbnails] = useState([]);
  const [trimming, setTrimming] = useState(false);

  const player = useVideoPlayer(visible ? uri : null, (p) => {
    p.muted = true;
    p.timeUpdateEventInterval = 0.1;
  });

  // Latest values for the pan handlers and player listeners, which are
  // created once and would otherwise see stale state.
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const widthRef = useRef(timelineWidth);
  widthRef.current = timelineWidth;
  const draggingRef = useRef(false);

  // Reset each time the modal opens, then wait for the video's duration.
  useEffect(() => {
    if (!visible) return;
    setDuration(0);
    setThumbnails([]);
    setTrimming(false);
  }, [visible, uri]);

  useEffect(() => {
    if (!visible || !player) return undefined;
    let applied = false;
    const applyDuration = (seconds) => {
      if (applied || !(seconds > 0)) return;
      applied = true;
      setDuration(seconds);
      const start = clamp(initialRange?.start ?? 0, 0, seconds);
      const end = clamp(initialRange?.end ?? seconds, start + MIN_HANDLE_GAP_SECONDS, seconds);
      setRange({ start, end: Math.min(end, start + MAX_TRIM_SECONDS) });
      player.currentTime = start;
      player.play();
    };
    const loadSub = player.addListener('sourceLoad', ({ duration: d }) => applyDuration(d));
    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') applyDuration(player.duration);
    });
    // It may already have loaded before these listeners were attached.
    if (player.status === 'readyToPlay') applyDuration(player.duration);
    // Loop over just the selected range.
    const timeSub = player.addListener('timeUpdate', ({ currentTime }) => {
      if (draggingRef.current || !durationRef.current) return;
      const { start, end } = rangeRef.current;
      if (currentTime >= end - 0.05 || currentTime < start - 0.25) player.currentTime = start;
    });
    return () => {
      loadSub.remove();
      statusSub.remove();
      timeSub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, player]);

  // Thumbnail strip for the timeline.
  useEffect(() => {
    if (!visible || !duration) return undefined;
    let cancelled = false;
    (async () => {
      const frames = [];
      for (let i = 0; i < THUMBNAIL_COUNT; i++) {
        const time = Math.floor(((i + 0.5) / THUMBNAIL_COUNT) * duration * 1000);
        try {
          const { uri: frame } = await VideoThumbnails.getThumbnailAsync(uri, { time, quality: 0.4 });
          frames.push(frame);
        } catch {
          frames.push(null);
        }
        if (cancelled) return;
      }
      setThumbnails(frames);
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, duration, uri]);

  // One pan responder per handle. Dragging pauses playback and shows the
  // frame under the handle; letting go plays the range from its start. The
  // range never exceeds MAX_TRIM_SECONDS: dragging one handle past that
  // pulls the other one along.
  const makeHandleResponder = (side) => {
    let grantRange = null;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        draggingRef.current = true;
        grantRange = rangeRef.current;
        player?.pause();
      },
      onPanResponderMove: (_, { dx }) => {
        const total = durationRef.current;
        const width = widthRef.current;
        if (!total || !width || !grantRange) return;
        const delta = (dx / width) * total;
        let { start, end } = grantRange;
        if (side === 'start') {
          start = clamp(grantRange.start + delta, 0, end - MIN_HANDLE_GAP_SECONDS);
          if (end - start > MAX_TRIM_SECONDS) end = start + MAX_TRIM_SECONDS;
        } else {
          end = clamp(grantRange.end + delta, start + MIN_HANDLE_GAP_SECONDS, total);
          if (end - start > MAX_TRIM_SECONDS) start = end - MAX_TRIM_SECONDS;
        }
        setRange({ start, end });
        if (player) player.currentTime = side === 'start' ? start : end;
      },
      onPanResponderRelease: () => {
        draggingRef.current = false;
        if (player) {
          player.currentTime = rangeRef.current.start;
          player.play();
        }
      },
      onPanResponderTerminate: () => {
        draggingRef.current = false;
        player?.play();
      },
    });
  };
  // Rebuilt only when the player changes; everything else is read from refs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const startResponder = useMemo(() => makeHandleResponder('start'), [player]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const endResponder = useMemo(() => makeHandleResponder('end'), [player]);

  const length = range.end - range.start;
  const tooShort = duration > 0 && length < MIN_TRIM_SECONDS;
  const keepsWholeVideo = range.start < 0.05 && range.end > duration - 0.05;
  const startX = duration ? (range.start / duration) * timelineWidth : 0;
  const endX = duration ? (range.end / duration) * timelineWidth : timelineWidth;

  async function handleDone() {
    if (!duration || tooShort || trimming) return;
    if (keepsWholeVideo) {
      onDone(null);
      return;
    }
    setTrimming(true);
    player?.pause();
    try {
      const trimmedUri = await VideoTrimmer.trim(uri, range.start * 1000, range.end * 1000);
      onDone({ uri: trimmedUri, range: { start: range.start, end: range.end } });
    } catch (err) {
      console.error('Video trim failed:', err);
      Alert.alert('Could not trim video', 'Please try again.');
      setTrimming(false);
      player?.play();
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={trimming ? undefined : onCancel}>
      <View style={[styles.screen, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={onCancel} disabled={trimming} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={[styles.headerButton, trimming && styles.disabled]}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Trim Video</Text>
          <TouchableOpacity
            onPress={handleDone}
            disabled={!duration || tooShort || trimming}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.headerButton, styles.doneButton, (!duration || tooShort || trimming) && styles.disabled]}>
              Done
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.videoWrap}>
          {visible && (
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              nativeControls={false}
              fullscreenOptions={{ enable: false }}
            />
          )}
          {(!duration || trimming) && (
            <View style={styles.videoOverlay}>
              <ActivityIndicator color={colors.white} />
              {trimming && <Text style={styles.overlayText}>Trimming…</Text>}
            </View>
          )}
        </View>

        <Text style={styles.rangeText}>
          {formatTime(range.start)} — {formatTime(range.end)} | {formatLength(Math.max(0, length))}
        </Text>
        {tooShort ? (
          <Text style={styles.warningText}>Video too short</Text>
        ) : (
          <Text style={styles.hintText}>
            {duration ? `Video length ${formatTime(duration)} · ` : ''}Max {MAX_TRIM_SECONDS}s
          </Text>
        )}

        <View style={styles.timeline} onLayout={(e) => setTimelineWidth(e.nativeEvent.layout.width)}>
          <View style={styles.thumbStrip}>
            {Array.from({ length: THUMBNAIL_COUNT }, (_, i) =>
              thumbnails[i] ? (
                <Image key={i} source={{ uri: thumbnails[i] }} style={styles.thumb} />
              ) : (
                <View key={i} style={[styles.thumb, styles.thumbPlaceholder]} />
              )
            )}
          </View>
          {duration > 0 && timelineWidth > 0 && (
            <>
              {/* Dim the parts that will be cut. */}
              <View style={[styles.dim, { left: 0, width: startX }]} pointerEvents="none" />
              <View style={[styles.dim, { left: endX, right: 0 }]} pointerEvents="none" />
              <View
                style={[styles.selection, { left: startX, width: Math.max(0, endX - startX) }]}
                pointerEvents="none"
              />
              <View
                {...startResponder.panHandlers}
                style={[styles.handle, styles.handleStart, { left: startX - HANDLE_WIDTH }]}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }}
              >
                <View style={styles.handleGrip} />
              </View>
              <View
                {...endResponder.panHandlers}
                style={[styles.handle, styles.handleEnd, { left: endX }]}
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}
              >
                <View style={styles.handleGrip} />
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const TIMELINE_HEIGHT = 56;

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.navy,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  title: {
    color: colors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  headerButton: {
    color: colors.offWhite,
    fontSize: 15,
    fontWeight: '600',
  },
  doneButton: {
    color: colors.brightGreen,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.4,
  },
  videoWrap: {
    flex: 1,
    backgroundColor: '#000',
  },
  videoOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    gap: 8,
  },
  overlayText: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '600',
  },
  rangeText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 16,
    fontVariant: ['tabular-nums'],
  },
  hintText: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
  warningText: {
    color: colors.red,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 4,
  },
  // Inset so the outer halves of the handles stay on screen.
  timeline: {
    height: TIMELINE_HEIGHT,
    marginTop: 16,
    marginHorizontal: 20 + HANDLE_WIDTH,
  },
  thumbStrip: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: colors.navyCard,
  },
  thumb: {
    flex: 1,
    height: '100%',
  },
  thumbPlaceholder: {
    backgroundColor: colors.navyCard,
    borderRightWidth: 1,
    borderRightColor: colors.navyBorder,
  },
  dim: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(6,14,26,0.7)',
  },
  selection: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: colors.gold,
  },
  handle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: HANDLE_WIDTH,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleStart: {
    borderTopLeftRadius: 6,
    borderBottomLeftRadius: 6,
  },
  handleEnd: {
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
  },
  handleGrip: {
    width: 3,
    height: 18,
    borderRadius: 2,
    backgroundColor: colors.navy,
  },
});
