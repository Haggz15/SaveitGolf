import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { PixelRatio, Platform, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import ViewShot from 'react-native-view-shot';
import colors from '../../theme/colors';
import ScorecardCard from './ScorecardCard';
import ScorecardBack from './ScorecardBack';

// Exported image sizes in pixels: Instagram's 4:5 portrait feed post and a
// 9:16 story. The card is drawn as large as fits inside maxWidth x maxHeight
// and centered — in a story, clear of its own header and reply bar.
const FEED = { width: 1080, height: 1350, maxWidth: 1032, maxHeight: 1302 };
const STORY = { width: 1080, height: 1920, maxWidth: 930, maxHeight: 1480 };
// The card is laid out at about a phone's card width and scaled from there, so
// the image matches what's on screen.
const CARD_WIDTH = 360;
// Makes the back fill a feed post.
const BACK_MIN_HEIGHT = (CARD_WIDTH * FEED.maxHeight) / FEED.maxWidth;
// Behind the card, a step lighter than it.
const BACKGROUND = '#1a3158';
// Bail out if the photo never loads instead of leaving the share sheet busy.
const LOAD_TIMEOUT_MS = 15000;
const CANVAS_ID = 'scorecard-export';
// Layout points are these many image pixels, so a capture at the screen's own
// density comes out at exactly the export size.
const PIXELS_PER_POINT = Platform.OS === 'web' ? 2 : PixelRatio.get();

const toPoints = (pixels) => pixels / PIXELS_PER_POINT;

// Two frames for the loaded images to commit, plus a beat for the native
// layers to actually draw them before they're read.
function nextPaint() {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 100)))
  );
}

async function captureWeb({ width, height }) {
  // Required lazily: a browser-DOM library, not meaningful (and not
  // necessarily safe to even load) on native.
  const html2canvas = require('html2canvas');
  const canvas = await html2canvas(document.getElementById(CANVAS_ID), {
    backgroundColor: BACKGROUND,
    width: toPoints(width),
    height: toPoints(height),
    scale: PIXELS_PER_POINT,
    useCORS: true,
    logging: false,
    imageTimeout: LOAD_TIMEOUT_MS,
  });
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  return blob && URL.createObjectURL(blob);
}

// Scales the card to fit, whatever height its content gives it. `onReady` fires
// once it has been measured.
function FittedCard({ maxWidth, maxHeight, onReady, children }) {
  const [height, setHeight] = useState(0);
  const measured = height > 0;
  useEffect(() => {
    if (measured) onReady();
  }, [measured]);

  const scale = measured ? Math.min(maxWidth / CARD_WIDTH, maxHeight / height) : 1;
  return (
    <View style={measured && { width: CARD_WIDTH * scale, height: height * scale }}>
      <View
        style={[styles.card, { transform: [{ scale }] }]}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      >
        {children}
      </View>
    </View>
  );
}

// Draws one side of the scorecard off-screen as a share image.
// capture('front' | 'back', { story }) waits for the card to be ready
// and resolves with the image's uri: a temporary PNG, or a blob: URL on web.
// One capture at a time — await each before starting the next.
const ScorecardExport = forwardRef(function ScorecardExport(
  { scorecard, fullName, username, photoUri, photoLayout, photoPosition },
  ref
) {
  const viewShotRef = useRef(null);
  const [job, setJob] = useState(null); // { id, side, size }
  const pendingRef = useRef(null); // { id, waitingFor, resolve, reject, timer }
  const jobIdRef = useRef(0);

  function finish(id, error, uri) {
    const pending = pendingRef.current;
    if (pending?.id !== id) return;
    clearTimeout(pending.timer);
    pendingRef.current = null;
    setJob(null);
    if (error) pending.reject(error);
    else pending.resolve(uri);
  }

  useImperativeHandle(ref, () => ({
    capture(side, { story = false } = {}) {
      const id = ++jobIdRef.current;
      return new Promise((resolve, reject) => {
        pendingRef.current = {
          id,
          // The card's layout, plus the photo and the logo drawn over it.
          waitingFor: side === 'front' && photoUri ? 3 : 1,
          resolve,
          reject,
          timer: setTimeout(() => finish(id, new Error('The image took too long to load.')), LOAD_TIMEOUT_MS),
        };
        setJob({ id, side, size: story ? STORY : FEED });
      });
    },
  }));

  async function handlePartReady() {
    const pending = pendingRef.current;
    if (pending?.id !== job.id) return;
    pending.waitingFor -= 1;
    if (pending.waitingFor !== 0) return;
    try {
      await nextPaint();
      const uri = Platform.OS === 'web' ? await captureWeb(job.size) : await viewShotRef.current.capture();
      if (!uri) throw new Error('No image was captured.');
      finish(job.id, null, uri);
    } catch (err) {
      finish(job.id, err);
    }
  }

  if (!job) return null;

  const { side, size } = job;
  const canvasSize = { width: toPoints(size.width), height: toPoints(size.height) };
  // view-shot's width/height are points on iOS and pixels on Android.
  const outputSize = Platform.OS === 'ios' ? canvasSize : { width: size.width, height: size.height };

  return (
    <View key={job.id} style={styles.offscreen} pointerEvents="none" aria-hidden>
      <ViewShot ref={viewShotRef} options={{ format: 'png', quality: 1, result: 'tmpfile', ...outputSize }}>
        <View nativeID={CANVAS_ID} collapsable={false} style={[styles.canvas, canvasSize]}>
          {size === STORY && (
            <LinearGradient
              colors={['#2a4f88', BACKGROUND, colors.navy]}
              locations={[0, 0.45, 1]}
              style={StyleSheet.absoluteFill}
            />
          )}
          <FittedCard
            maxWidth={toPoints(size.maxWidth)}
            maxHeight={toPoints(size.maxHeight)}
            onReady={handlePartReady}
          >
            {side === 'front' ? (
              <ScorecardCard
                scorecard={scorecard}
                fullName={fullName}
                username={username}
                photoUri={photoUri}
                photoLayout={photoLayout}
                photoPosition={photoPosition}
                hideShareExtras
                onPhotoLoad={handlePartReady}
                onPhotoError={() => finish(job.id, new Error('The photo could not be loaded.'))}
                onLogoLoad={handlePartReady}
              />
            ) : (
              <ScorecardBack
                scorecard={scorecard}
                fullName={fullName}
                username={username}
                minHeight={BACK_MIN_HEIGHT}
              />
            )}
          </FittedCard>
        </View>
      </ViewShot>
    </View>
  );
});

export default ScorecardExport;

const styles = StyleSheet.create({
  offscreen: {
    position: 'absolute',
    top: 0,
    left: -10000,
  },
  card: {
    width: CARD_WIDTH,
    alignSelf: 'flex-start',
    transformOrigin: 'top left',
  },
  canvas: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: BACKGROUND,
  },
});
