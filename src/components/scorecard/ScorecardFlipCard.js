import { useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';
import ScorecardCard from './ScorecardCard';
import ScorecardBack from './ScorecardBack';

const FLIP_MS = 480;

// The scorecard with its two sides: the scores (ScorecardCard) and the
// round's stats (ScorecardBack). Tapping anywhere on the card turns it over;
// the front's own small buttons (plus, pencil, remove photo) and Share, shown
// at the top right when `onShare` is passed, keep their taps. Every other prop
// goes to the front. Pass key={scorecard.id} so a different round always starts
// on its front.
//
// The front sets the card's height. The back is at least that tall, and the
// card grows while it's showing if the stats need more room.
export default function ScorecardFlipCard({ onShare, ...front }) {
  const { scorecard, fullName, photoUri, photoLayout, onRemovePhoto } = front;
  const [frontHeight, setFrontHeight] = useState(0);
  const [backHeight, setBackHeight] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const progress = useRef(new Animated.Value(0)).current; // 0 = front, 1 = back

  function handleFlip() {
    const next = !flipped;
    setFlipped(next);
    Animated.timing(progress, {
      toValue: next ? 1 : 0,
      duration: FLIP_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }

  // Each side also goes transparent past the halfway point, when it's
  // edge-on — Android doesn't reliably honor backfaceVisibility alone.
  function sideStyle(from, to, opacities) {
    return {
      opacity: progress.interpolate({ inputRange: [0, 0.499, 0.501, 1], outputRange: opacities }),
      transform: [
        { perspective: 1200 },
        { rotateY: progress.interpolate({ inputRange: [0, 1], outputRange: [from, to] }) },
      ],
    };
  }

  function sideProps(hidden) {
    return {
      pointerEvents: hidden ? 'none' : 'auto',
      'aria-hidden': hidden,
      accessibilityElementsHidden: hidden,
      importantForAccessibility: hidden ? 'no-hide-descendants' : 'auto',
    };
  }

  // The "behind" layout has its remove-photo button in the same corner, so
  // Share drops below it.
  const belowRemoveButton = !flipped && photoUri && photoLayout === 'behind' && onRemovePhoto;

  return (
    <View>
      <Pressable
        onPress={handleFlip}
        style={flipped && { minHeight: backHeight }}
        accessibilityHint={flipped ? 'Shows the scores' : 'Shows the round stats'}
      >
        <Animated.View
          style={[styles.side, sideStyle('0deg', '180deg', [1, 1, 0, 0])]}
          onLayout={(e) => setFrontHeight(e.nativeEvent.layout.height)}
          {...sideProps(flipped)}
        >
          <ScorecardCard {...front} />
        </Animated.View>
        <Animated.View
          style={[styles.side, styles.back, sideStyle('-180deg', '0deg', [0, 0, 1, 1])]}
          onLayout={(e) => setBackHeight(e.nativeEvent.layout.height)}
          {...sideProps(!flipped)}
        >
          <ScorecardBack scorecard={scorecard} fullName={fullName} minHeight={frontHeight} />
        </Animated.View>
      </Pressable>

      {/* On top of the card rather than part of it, so it stays put during
          the flip and never appears in a share image. */}
      {onShare && (
        <TouchableOpacity
          style={[styles.shareButton, belowRemoveButton && styles.shareButtonBelowRemoveButton]}
          onPress={onShare}
          activeOpacity={0.8}
        >
          <Ionicons name="share-outline" size={13} color={colors.white} />
          <Text style={styles.shareButtonText}>Share</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  side: {
    backfaceVisibility: 'hidden',
  },
  back: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  shareButton: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.red,
    borderRadius: 20,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
  shareButtonBelowRemoveButton: {
    top: 46,
  },
  shareButtonText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
});
