import { View, StyleSheet } from 'react-native';
import colors from '../../theme/colors';
import { computeTotals } from './ScorecardCard';
import { CardText, HeaderTotal, OVER_PAR_RED, ScorecardFrame, ScorecardHeader } from './ScorecardFace';
import { advancedStats, scoreCounts } from '../../utils/scorecardStats';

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
  const stats = advancedStats(scorecard);

  // The advanced stats need the room, so the total moves up into the header.
  const hasStats = stats.length > 0;
  // Total putts leads at full size; the rest share the line below it.
  const totalPutts = stats.find((stat) => stat.key === 'putts');
  const otherStats = stats.filter((stat) => stat !== totalPutts);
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
      ]
    : [];
  const minorCounts = counts
    ? [
        { label: 'Doubles', value: counts.doubles },
        { label: 'Triples', value: counts.triples },
        { label: 'Quad+', value: counts.quadsOrWorse },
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
            <View>
              <View style={styles.tiles}>
                {tiles.map((tile) => (
                  <View key={tile.label} style={[styles.tile, !hasStats && styles.tileTall]}>
                    <CardText style={[styles.tileValue, { color: tile.value ? tile.color : colors.muted }]}>
                      {tile.value}
                    </CardText>
                    <CardText style={styles.tileLabel} numberOfLines={1}>
                      {tile.label}
                    </CardText>
                  </View>
                ))}
              </View>
              <View style={styles.minorCounts}>
                {minorCounts.map((item) => (
                  <CardText key={item.label} style={styles.minorCount}>
                    {item.label} {item.value}
                  </CardText>
                ))}
              </View>
            </View>
          )}

          {hasStats && (
            <View style={styles.stats}>
              {totalPutts && (
                <View style={styles.stat}>
                  <CardText style={styles.totalPuttsValue}>{totalPutts.value}</CardText>
                  <CardText style={styles.totalPuttsLabel}>{totalPutts.label}</CardText>
                </View>
              )}
              {otherStats.length > 0 && (
                <View style={styles.otherStats}>
                  {otherStats.map((stat) => (
                    <View key={stat.key} style={[styles.stat, styles.otherStat]}>
                      <CardText style={styles.statValue}>{stat.value}</CardText>
                      <CardText style={styles.statLabel}>{stat.label}</CardText>
                    </View>
                  ))}
                </View>
              )}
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
    gap: 6,
  },
  tile: {
    flex: 1,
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
  minorCounts: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 16,
    marginTop: 6,
  },
  minorCount: {
    color: colors.muted,
    fontSize: 10,
    lineHeight: 14,
  },
  stats: {
    marginTop: 4,
    gap: 10,
  },
  stat: {
    alignItems: 'center',
  },
  totalPuttsValue: {
    color: colors.white,
    fontSize: 72,
    lineHeight: 74,
    fontWeight: '800',
  },
  totalPuttsLabel: {
    color: colors.lightBlue,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
  },
  otherStats: {
    flexDirection: 'row',
  },
  otherStat: {
    flex: 1,
  },
  statValue: {
    color: colors.white,
    fontSize: 36,
    lineHeight: 42,
    fontWeight: '800',
  },
  statLabel: {
    color: colors.lightBlue,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
});
