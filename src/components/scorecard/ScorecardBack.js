import { View, StyleSheet } from 'react-native';
import colors from '../../theme/colors';
import { computeTotals } from './ScorecardCard';
import { CardText, HeaderTotal, OVER_PAR_RED, ScorecardFrame, ScorecardHeader } from './ScorecardFace';
import { advancedStatRows, scoreCounts } from '../../utils/scorecardStats';

function diffColor(diff) {
  if (diff > 0) return colors.red;
  if (diff < 0) return colors.brightGreen;
  return '#4a9eff';
}

// The back of the scorecard trading card: total and score vs par, how many
// eagles / birdies / pars... were made, and the advanced stats when the round
// has any. When the course's pars aren't known it's just the total score.
// Always CARD_WIDTH x CARD_HEIGHT — show it through ScaledCard.
export default function ScorecardBack({ scorecard, fullName, username, onLogoLoad }) {
  const { totalScore, diff, diffLabel } = computeTotals(scorecard);
  const counts = scoreCounts(scorecard);
  const statRows = advancedStatRows(scorecard);

  // The advanced stats need the room, so the total moves up into the header.
  const hasStats = statRows.length > 0;
  const diffPill = counts && (
    <View style={[styles.diffPill, hasStats && styles.diffPillSmall, { backgroundColor: diffColor(diff) }]}>
      <CardText style={[styles.diffText, hasStats && styles.diffTextSmall, diff < 0 && styles.diffTextUnder]}>
        {diffLabel}
      </CardText>
    </View>
  );

  // Rare enough to get their own line, and only when there are any.
  const highlights = counts
    ? [
        counts.holeInOnes > 0 && { label: counts.holeInOnes === 1 ? 'Hole-in-one' : 'Hole-in-ones', value: counts.holeInOnes },
        counts.albatrosses > 0 && { label: counts.albatrosses === 1 ? 'Albatross' : 'Albatrosses', value: counts.albatrosses },
      ].filter(Boolean)
    : [];
  const tiles = counts
    ? [
        { label: 'Eagles', value: counts.eagles, color: colors.brightGreen },
        { label: 'Birdies', value: counts.birdies, color: colors.brightGreen },
        { label: 'Pars', value: counts.pars, color: colors.white },
        { label: 'Bogeys', value: counts.bogeys, color: OVER_PAR_RED },
        { label: 'Doubles', value: counts.doubles, color: OVER_PAR_RED },
        { label: 'Triples', value: counts.triples, color: OVER_PAR_RED },
        { label: 'Quad+', value: counts.quadsOrWorse, color: OVER_PAR_RED },
      ]
    : [];

  return (
    <ScorecardFrame username={username} onLogoLoad={onLogoLoad}>
      <View style={styles.body}>
        <ScorecardHeader scorecard={scorecard} fullName={fullName}>
          {hasStats && <HeaderTotal totalScore={totalScore}>{diffPill}</HeaderTotal>}
        </ScorecardHeader>

        <View style={styles.content}>
          {!hasStats && (
            <View style={styles.totalRow}>
              <CardText style={styles.total}>{totalScore}</CardText>
              {diffPill}
            </View>
          )}

          {highlights.length > 0 && (
            <View style={styles.highlights}>
              {highlights.map((item) => (
                <View key={item.label} style={styles.highlight}>
                  <CardText style={styles.highlightText}>
                    {item.label} × {item.value}
                  </CardText>
                </View>
              ))}
            </View>
          )}

          {tiles.length > 0 && (
            <View style={styles.tiles}>
              {tiles.map((tile) => (
                <View key={tile.label} style={[styles.tile, !hasStats && styles.tileTall]}>
                  <CardText style={[styles.tileValue, { color: tile.value ? tile.color : colors.muted }]}>{tile.value}</CardText>
                  <CardText style={styles.tileLabel} numberOfLines={1}>
                    {tile.label}
                  </CardText>
                </View>
              ))}
            </View>
          )}

          {hasStats && (
            <View style={styles.stats}>
              {statRows.map((row, i) => (
                <View key={row.label} style={[styles.statRow, i > 0 && styles.statRowDivider]}>
                  <CardText style={styles.statLabel}>{row.label}</CardText>
                  <CardText style={styles.statValue}>{row.value}</CardText>
                </View>
              ))}
            </View>
          )}
        </View>
      </View>
    </ScorecardFrame>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    padding: 14,
    paddingBottom: 10,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    gap: 8,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  total: {
    color: colors.white,
    fontSize: 60,
    lineHeight: 68,
    fontWeight: '800',
  },
  diffPill: {
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  diffPillSmall: {
    borderRadius: 9,
    paddingHorizontal: 7,
    paddingVertical: 0,
  },
  diffTextSmall: {
    fontSize: 13,
    lineHeight: 18,
  },
  diffText: {
    color: colors.white,
    fontSize: 18,
    fontWeight: '800',
  },
  diffTextUnder: {
    color: colors.brightGreenText,
  },
  highlights: {
    flexDirection: 'row',
    gap: 6,
  },
  highlight: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: 'rgba(212,175,55,0.16)',
    paddingVertical: 4,
    alignItems: 'center',
  },
  highlightText: {
    color: colors.gold,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '800',
  },
  tiles: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  // Four to a row, the last row's three stretching to fill it.
  tile: {
    flexGrow: 1,
    flexBasis: '22%',
    alignItems: 'center',
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  tileTall: {
    paddingVertical: 12,
  },
  tileValue: {
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '800',
  },
  tileLabel: {
    color: colors.lightBlue,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '600',
  },
  stats: {
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.07)',
    paddingHorizontal: 12,
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  statRowDivider: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  statLabel: {
    color: colors.offWhite,
    fontSize: 13,
    lineHeight: 18,
  },
  statValue: {
    color: colors.white,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '800',
  },
});
