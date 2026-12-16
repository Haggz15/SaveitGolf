import { View, Image, StyleSheet, Platform } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import colors from '../../theme/colors';
import { CardText, OVER_PAR_RED, ScorecardFrame, ScorecardHeader } from './ScorecardFace';

export function sumPar(holes) {
  return holes.reduce((sum, h) => sum + h.par, 0);
}

export function sumScore(holes) {
  return holes.reduce((sum, h) => sum + h.score, 0);
}

export function computeTotals(scorecard) {
  const isNineHoleRound = !scorecard.back || scorecard.back.length === 0;
  // The owner's Edit Score overrides, when set, replace the hole-by-hole sums.
  const totalPar =
    scorecard.manualPar ?? sumPar(scorecard.front) + (isNineHoleRound ? 0 : sumPar(scorecard.back));
  const totalScore =
    scorecard.manualTotal ?? sumScore(scorecard.front) + (isNineHoleRound ? 0 : sumScore(scorecard.back));
  const diff = totalScore - totalPar;
  const diffLabel = diff === 0 ? 'E' : diff > 0 ? `+${diff}` : `${diff}`;
  return { isNineHoleRound, totalPar, totalScore, diff, diffLabel };
}

// Birdie: green circle border. Bogey: red square border. Par: plain white
// number, no shape. Eagle (or better) adds a second green circle around the
// first; double bogey adds a second red square. Triple bogey or worse keeps
// the double square but thickens the outer ring and tints the inside red so
// it reads as worse than a double. The extra ring is absolutely positioned
// outside the cell, in the space each row leaves around it, so nothing
// shifts. When `parsKnown` is false (course not in the API, so par is only a
// guess) every score is a plain white number — no shapes, rings or tint.
function ScoreCell({ score, par, parsKnown = true }) {
  const diff = parsKnown ? score - par : 0;
  const isUnder = diff <= -1;
  const isOver = diff >= 1;
  const hasOuterRing = diff <= -2 || diff >= 2;
  const isTriplePlus = diff >= 3;
  const color = isUnder ? colors.brightGreen : isOver ? OVER_PAR_RED : colors.white;

  return (
    <View
      style={[
        styles.scoreCell,
        isUnder && styles.scoreCellCircle,
        isOver && styles.scoreCellSquare,
        (isUnder || isOver) && { borderColor: color },
        isTriplePlus && styles.scoreCellTripleFill,
      ]}
    >
      {hasOuterRing && (
        <View
          pointerEvents="none"
          style={[
            styles.scoreOuterRing,
            isUnder ? styles.scoreOuterCircle : styles.scoreOuterSquare,
            isTriplePlus && styles.scoreOuterTriple,
            { borderColor: color },
          ]}
        />
      )}
      <CardText style={[styles.scoreDigit, { color }]}>{score}</CardText>
    </View>
  );
}

// One nine: its hole rows, sharing the available height equally, then its
// total. The total row has the same slots as a hole row — [hole number |
// score cell] — so the total sits directly under the score column with its
// label to the left. Both texts are wider than their slots, so they get a
// fixed wider width with negative margins that keep the slot's footprint. (No
// numberOfLines on them: on web it caps the text at its slot's width and cuts
// it off.) `holeNumberOffset` shifts the displayed hole numbers (+9 so a
// back-nine round reads 10-18) without touching the underlying holes data.
function NineColumn({ holes, label, holeNumberOffset = 0, parsKnown }) {
  return (
    <View style={styles.nineColumn}>
      {holes.map((h) => (
        <View key={h.hole} style={styles.holeRow}>
          <CardText style={styles.holeNumber}>{h.hole + holeNumberOffset}</CardText>
          <ScoreCell score={h.score} par={h.par} parsKnown={parsKnown} />
        </View>
      ))}
      <View style={styles.nineTotalRow}>
        <View style={styles.nineLabelSlot}>
          <CardText style={styles.nineLabel}>{label}</CardText>
        </View>
        <View style={styles.nineScoreSlot}>
          <CardText style={styles.nineScore}>{sumScore(holes)}</CardText>
        </View>
      </View>
    </View>
  );
}

// One nine laid out across the card, hole numbers over scores with the nine's
// total at the end: short enough to leave room for the photo below.
function NineRow({ holes, label, holeNumberOffset = 0, parsKnown }) {
  return (
    <View style={styles.nineRow}>
      {holes.map((h) => (
        <View key={h.hole} style={styles.holeColumn}>
          <CardText style={styles.holeNumberAbove}>{h.hole + holeNumberOffset}</CardText>
          <ScoreCell score={h.score} par={h.par} parsKnown={parsKnown} />
        </View>
      ))}
      <View style={styles.nineRowTotal}>
        <CardText style={styles.nineRowLabel}>{label}</CardText>
        <CardText style={styles.nineRowScore}>{sumScore(holes)}</CardText>
      </View>
    </View>
  );
}

// The front of the scorecard trading card (ScorecardFlipCard turns it over to
// ScorecardBack). Top to bottom: player, course and date, every hole's score,
// the total.
// Always CARD_WIDTH x CARD_HEIGHT — show it through ScaledCard.
//
// Two photo layouts, picked by the "Below"/"Behind" toggle and persisted
// per-scorecard as `photoLayout`:
//
// - 'behind' (the default): the photo fills the card's face under a light
//   black overlay so it stays vivid behind the scores.
// - 'side' (the saved value predates the layout; it's "Below" in the app):
//   the photo fills the bottom of the face, under the total, and each nine
//   runs across the card to make room for it.
//
// With no photo the face is its default navy background regardless of
// `photoLayout`. The card has no controls of its own. `username` and the
// image callbacks are for the exported image (see ScorecardExport).
export default function ScorecardCard({
  scorecard,
  fullName,
  username,
  photoUri,
  photoLayout = 'behind',
  photoPosition,
  onPhotoLoad,
  onPhotoError,
  onLogoLoad,
}) {
  const { isNineHoleRound, totalScore } = computeTotals(scorecard);
  // Web has no native OS crop step (see WebPhotoCropModal) — instead of a
  // true pixel crop, the picker there hands back which part of the photo to
  // center the `cover`-resized frame on. Native bakes its crop into the
  // picked file itself, so photoPosition is never set there and the image
  // just keeps its default centered objectPosition.
  const photoPositionStyle =
    Platform.OS === 'web' && photoPosition ? { objectPosition: `${photoPosition.x}% ${photoPosition.y}%` } : null;
  const hasPhoto = Boolean(photoUri);
  const isBelowLayout = hasPhoto && photoLayout === 'side';
  const Nine = isBelowLayout ? NineRow : NineColumn;
  // A 9-hole round can be played on either nine — offsets the displayed hole
  // numbers and swaps the single total's label to "Back" without touching
  // the underlying holes data, which always stays 1-9.
  const isBackNine = isNineHoleRound && scorecard.nineSide === 'back';

  const photo = hasPhoto ? (
    <Image
      source={{ uri: photoUri }}
      style={[StyleSheet.absoluteFill, photoPositionStyle]}
      resizeMode="cover"
      onLoad={onPhotoLoad}
      onError={onPhotoError}
    />
  ) : null;

  const cardBody = (
    <View style={[styles.cardBody, !isBelowLayout && styles.cardBodyFill]}>
      <ScorecardHeader scorecard={scorecard} fullName={fullName} />
      <View style={isBelowLayout ? styles.ninesStacked : styles.ninesRow}>
        <Nine
          holes={scorecard.front}
          label={isBackNine ? 'Back' : 'Front'}
          holeNumberOffset={isBackNine ? 9 : 0}
          parsKnown={scorecard.parsKnown}
        />
        {!isNineHoleRound && <Nine holes={scorecard.back} label="Back" parsKnown={scorecard.parsKnown} />}
      </View>
      <View style={styles.totalRow}>
        <CardText style={styles.totalLabel}>TOTAL</CardText>
        <CardText style={styles.totalScore}>{totalScore}</CardText>
      </View>
    </View>
  );

  return (
    <ScorecardFrame username={username} onLogoLoad={onLogoLoad}>
      {isBelowLayout ? (
        <>
          {cardBody}
          <View style={styles.photoBelow}>{photo}</View>
        </>
      ) : (
        <>
          {photo}
          {hasPhoto && (
            <LinearGradient
              colors={['rgba(0,0,0,0.5)', 'rgba(0,0,0,0.4)']}
              locations={[0, 1]}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          {cardBody}
        </>
      )}
    </ScorecardFrame>
  );
}

const styles = StyleSheet.create({
  cardBody: {
    padding: 14,
    paddingBottom: 6,
  },
  cardBodyFill: {
    flex: 1,
  },
  photoBelow: {
    flex: 1,
    overflow: 'hidden',
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 2,
  },
  totalLabel: {
    color: colors.lightBlue,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  totalScore: {
    color: colors.white,
    fontSize: 40,
    lineHeight: 42,
    fontWeight: '800',
  },
  ninesStacked: {
    gap: 6,
  },
  nineRow: {
    flexDirection: 'row',
  },
  holeColumn: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingBottom: 3,
  },
  holeNumberAbove: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 10,
    lineHeight: 12,
  },
  nineRowTotal: {
    width: 44,
    alignItems: 'center',
    gap: 2,
  },
  nineRowLabel: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  nineRowScore: {
    color: colors.white,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
  },
  ninesRow: {
    flex: 1,
    flexDirection: 'row',
    gap: 12,
  },
  nineColumn: {
    flex: 1,
  },
  holeRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  holeNumber: {
    width: 16,
    textAlign: 'right',
    color: 'rgba(255,255,255,0.6)',
    fontSize: 11,
  },
  // Small enough that a cell and its outer ring fit the shortest row (a
  // two-line course name plus named nines).
  scoreCell: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreDigit: {
    fontSize: 15,
    lineHeight: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  scoreCellCircle: {
    borderWidth: 1,
    borderRadius: 10,
  },
  scoreCellSquare: {
    borderWidth: 1,
    borderRadius: 2,
  },
  scoreCellTripleFill: {
    backgroundColor: 'rgba(192,0,26,0.3)',
  },
  // Sits 3pt outside the cell's 1pt border (absolute offsets are measured
  // from inside the border, hence -4).
  scoreOuterRing: {
    position: 'absolute',
    top: -4,
    left: -4,
    right: -4,
    bottom: -4,
    borderWidth: 1,
  },
  scoreOuterCircle: {
    borderRadius: 13,
  },
  scoreOuterSquare: {
    borderRadius: 4,
  },
  scoreOuterTriple: {
    borderWidth: 2,
  },
  nineTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 2,
    paddingTop: 2,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.16)',
  },
  nineLabelSlot: {
    width: 16,
    alignItems: 'flex-end',
  },
  nineLabel: {
    width: 56,
    marginLeft: -40,
    marginRight: 4,
    textAlign: 'right',
    color: 'rgba(255,255,255,0.9)',
    fontSize: 9,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  nineScoreSlot: {
    width: 23,
    alignItems: 'center',
  },
  nineScore: {
    width: 41,
    marginHorizontal: -9,
    textAlign: 'center',
    color: colors.white,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
  },
});
