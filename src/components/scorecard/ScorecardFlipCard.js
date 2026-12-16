import { useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet } from 'react-native';
import ScorecardCard from './ScorecardCard';
import ScorecardBack from './ScorecardBack';
import { CARD_HEIGHT, CARD_WIDTH, ScaledCard } from './ScorecardFace';

const FLIP_MS = 480;

// The scorecard as a trading card: tap anywhere on it to flip between the
// scores (ScorecardCard) and the round's stats (ScorecardBack). Pass
// key={scorecard.id} so a different round always starts on its front.
export default function ScorecardFlipCard({ scorecard, fullName, photoUri, photoLayout, photoPosition }) {
  const [width, setWidth] = useState(0);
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

  function hiddenProps(hidden) {
    return {
      'aria-hidden': hidden,
      accessibilityElementsHidden: hidden,
      importantForAccessibility: hidden ? 'no-hide-descendants' : 'auto',
    };
  }

  return (
    <Pressable
      onPress={handleFlip}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={styles.card}
      accessibilityHint={flipped ? 'Shows the scores' : 'Shows the round stats'}
    >
      {width > 0 && (
        <>
          <Animated.View style={[styles.side, sideStyle('0deg', '180deg', [1, 1, 0, 0])]} {...hiddenProps(flipped)}>
            <ScaledCard width={width}>
              <ScorecardCard
                scorecard={scorecard}
                fullName={fullName}
                photoUri={photoUri}
                photoLayout={photoLayout}
                photoPosition={photoPosition}
              />
            </ScaledCard>
          </Animated.View>
          <Animated.View style={[styles.side, sideStyle('-180deg', '0deg', [0, 0, 1, 1])]} {...hiddenProps(!flipped)}>
            <ScaledCard width={width}>
              <ScorecardBack scorecard={scorecard} fullName={fullName} />
            </ScaledCard>
          </Animated.View>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Capped near the card's own size, so it isn't blown up on a tablet.
  card: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    aspectRatio: CARD_WIDTH / CARD_HEIGHT,
  },
  side: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backfaceVisibility: 'hidden',
  },
});
