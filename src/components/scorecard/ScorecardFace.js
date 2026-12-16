import { View, Text, Image, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import colors from '../../theme/colors';

// What the two sides of the scorecard trading card share: its fixed 4:5 size,
// the frame with its SaveitGolf plate, and the player / course / date header.

// The card is laid out once at this size (4:5, Instagram's portrait feed
// format) and scaled to wherever it's shown or exported by ScaledCard, so it
// always looks the same and its content can't outgrow the shape.
export const CARD_WIDTH = 400;
export const CARD_HEIGHT = 500;

// The frame's color, also used behind its rounded corners in feed exports.
export const FRAME_COLOR = '#1a3158';

// Over-par scores: the app's red is too dark to read on the card's navy or
// over a photo.
export const OVER_PAR_RED = '#ff6b6b';

// Transparent cutout of the app icon (icon.png has its navy background baked
// in).
const LOGO = require('../../../assets/watermark-logo.png');

// Card text ignores the system font size: it's part of a fixed-size picture.
export function CardText(props) {
  return <Text allowFontScaling={false} {...props} />;
}

export function ScaledCard({ width, children }) {
  return (
    <View style={{ width, height: (width * CARD_HEIGHT) / CARD_WIDTH }}>
      <View style={[styles.scaled, { transform: [{ scale: width / CARD_WIDTH }] }]}>{children}</View>
    </View>
  );
}

// `username` and `onLogoLoad` are only passed for exported images.
export function ScorecardFrame({ children, username, onLogoLoad }) {
  return (
    <View style={styles.frame}>
      <View style={styles.face}>
        <LinearGradient
          colors={['#1d3966', colors.navy]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.7, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        {children}
      </View>
      <View style={styles.plate}>
        <Image source={LOGO} style={styles.plateLogo} resizeMode="contain" onLoad={onLogoLoad} />
        <CardText style={styles.plateText}>SaveitGolf</CardText>
        {username ? (
          <CardText style={styles.plateUsername} numberOfLines={1}>
            @{username}
          </CardText>
        ) : null}
      </View>
    </View>
  );
}

// "Blue" / "Ridge" / "Blue Nine" typed verbatim by the user — shown exactly
// as entered, never suffixed with "Nine"/"9". 18-hole rounds with both a
// front and back name join them with " / "; either half may be omitted.
function compositeNameFor(scorecard) {
  const front = (scorecard.compositeFront || '').trim();
  const back = (scorecard.compositeBack || '').trim();
  if (!scorecard.back?.length) return front || null;
  if (front && back) return `${front} / ${back}`;
  return front || back || null;
}

// Base (unscaled) sizes for the big first-letters / small-rest-of-word name
// styling, and the longest name that fits at that size — nameFontScale below
// shrinks longer ones to keep the name on one line. `compact` is the narrow
// column of the "side" photo layout.
const NAME_SIZES = {
  regular: { big: 26, small: 17, comfortableLength: 24 },
  compact: { big: 21, small: 14, comfortableLength: 19 },
};
const NAME_MIN_SCALE = 0.5;

// react-native-web has no adjustsFontSizeToFit, and this card is captured
// as a share image on both native and web, so the name can't rely on
// platform auto-shrink — it has to be sized up front from the text itself.
function nameFontScale(fullName, comfortableLength) {
  const length = (fullName || '').trim().length;
  if (length <= comfortableLength) return 1;
  return Math.max(NAME_MIN_SCALE, comfortableLength / length);
}

// "OWEN HAGGERTY" -> O and H rendered larger than the rest of their words.
// A single-word name collapses first-word/last-word onto the same letter.
function StyledPlayerName({ fullName, compact }) {
  const words = (fullName || '').trim().split(/\s+/).filter(Boolean);
  const { big, small, comfortableLength } = compact ? NAME_SIZES.compact : NAME_SIZES.regular;
  const scale = nameFontScale(fullName, comfortableLength);
  const bigStyle = [styles.name, { fontSize: big * scale, letterSpacing: big * scale * 0.05 }];
  const smallStyle = [styles.name, { fontSize: small * scale, letterSpacing: small * scale * 0.05 }];
  return (
    <CardText style={styles.nameLine} numberOfLines={1}>
      {words.map((word, wi) => {
        const isEdgeWord = wi === 0 || wi === words.length - 1;
        const rest = word.slice(1);
        return (
          <Text key={wi}>
            <Text style={isEdgeWord ? bigStyle : smallStyle}>{word.slice(0, 1)}</Text>
            {rest ? <Text style={smallStyle}>{rest}</Text> : null}
            {wi < words.length - 1 ? <Text style={smallStyle}> </Text> : null}
          </Text>
        );
      })}
    </CardText>
  );
}

// `children` sits at the right of the header (the round's total).
export function ScorecardHeader({ scorecard, fullName, compact, children }) {
  const compositeName = compositeNameFor(scorecard);
  return (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <StyledPlayerName fullName={fullName} compact={compact} />
        <CardText style={[styles.courseName, compact && styles.courseNameCompact]} numberOfLines={2}>
          {scorecard.courseName}
        </CardText>
        {compositeName ? (
          <CardText style={styles.compositeName} numberOfLines={1}>
            {compositeName}
          </CardText>
        ) : null}
        {scorecard.date ? (
          <CardText style={styles.date} numberOfLines={1}>
            {scorecard.date}
          </CardText>
        ) : null}
      </View>
      {children}
    </View>
  );
}

// The big total at the right of the header. `children` goes beside its label.
export function HeaderTotal({ totalScore, children }) {
  return (
    <View style={styles.headerTotal}>
      <CardText style={styles.headerTotalScore}>{totalScore}</CardText>
      <View style={styles.headerTotalRow}>
        <CardText style={styles.totalLabel}>TOTAL</CardText>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scaled: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    transformOrigin: 'top left',
  },
  frame: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    backgroundColor: FRAME_COLOR,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(212,175,55,0.55)',
    paddingTop: 8,
    paddingHorizontal: 8,
    overflow: 'hidden',
  },
  face: {
    flex: 1,
    backgroundColor: colors.navy,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  plate: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 34,
  },
  plateLogo: {
    width: 20,
    height: 20,
  },
  // Same font and solid white as the app header's logo.
  plateText: {
    fontFamily: 'DancingScript_700Bold',
    fontSize: 18,
    color: colors.white,
  },
  // Pinned right so the wordmark stays centered; maxWidth keeps a long
  // username clear of it.
  plateUsername: {
    position: 'absolute',
    right: 4,
    maxWidth: '32%',
    color: colors.lightBlue,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
  },
  nameLine: {
    textTransform: 'uppercase',
  },
  name: {
    fontFamily: 'BarlowCondensed_700Bold',
    color: colors.white,
    textTransform: 'uppercase',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingBottom: 8,
    marginBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.16)',
  },
  headerText: {
    flex: 1,
  },
  courseName: {
    fontFamily: 'Cinzel_700Bold',
    fontSize: 14,
    lineHeight: 18,
    color: colors.lightBlue,
    marginTop: 2,
  },
  courseNameCompact: {
    fontSize: 12,
    lineHeight: 16,
  },
  compositeName: {
    fontFamily: 'Cinzel_700Bold',
    fontStyle: 'italic',
    fontSize: 11,
    lineHeight: 15,
    color: '#8aa8cc',
  },
  date: {
    color: colors.offWhite,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    marginTop: 2,
  },
  headerTotal: {
    alignItems: 'center',
  },
  headerTotalScore: {
    color: colors.white,
    fontSize: 46,
    lineHeight: 50,
    fontWeight: '800',
  },
  headerTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  totalLabel: {
    color: colors.lightBlue,
    fontSize: 11,
    lineHeight: 18,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
});
