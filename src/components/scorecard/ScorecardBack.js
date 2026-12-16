import { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import colors from '../../theme/colors';
import { compositeNameFor, computeTotals, ExportWatermark, StyledPlayerName, TextWatermark } from './ScorecardCard';
import { CardText, OVER_PAR_RED } from './ScorecardFace';
import { advancedStats, scoreCounts } from '../../utils/scorecardStats';

function diffColor(diff) {
  if (diff > 0) return colors.red;
  if (diff < 0) return colors.brightGreen;
  return '#4a9eff';
}

function ScoreBlock({ label, value, color, small, tall }) {
  return (
    <View style={[styles.block, tall && styles.blockTall, small && styles.blockSmall, small && tall && styles.blockSmallTall]}>
      <CardText
        style={[
          styles.blockValue,
          tall && styles.blockValueTall,
          small && styles.blockValueSmall,
          small && tall && styles.blockValueSmallTall,
          { color: value ? color : colors.muted },
        ]}
      >
        {value}
      </CardText>
      <CardText style={[styles.blockLabel, tall && styles.blockLabelTall, small && !tall && styles.blockLabelSmall]} numberOfLines={1}>
        {label}
      </CardText>
    </View>
  );
}

// Room for the last italic digit's lean, which Android would cut off.
const STAT_SLANT = 4;
const STAT_MIN_HEIGHT = 44;
const STAT_LINE = 1.1; // line height, as a share of the number's size
const STAT_MAX_SIZE = 50; // always well under the total
const DIGIT_WIDTH = 0.5; // generous, as a share of the number's size

// The advanced stats, top to bottom, one equal row each over whatever height
// the score blocks leave. The numbers grow with the rows, up to STAT_MAX_SIZE;
// they end and the labels start on the same line all the way down.
function StatList({ stats }) {
  const [height, setHeight] = useState(0);
  const rowHeight = Math.max(height / stats.length, STAT_MIN_HEIGHT);
  const fontSize = Math.min(Math.floor(rowHeight / STAT_LINE), STAT_MAX_SIZE);
  const digits = Math.max(...stats.map(({ value }) => value.length));
  const numberStyle = {
    fontSize,
    lineHeight: Math.round(fontSize * STAT_LINE),
    minWidth: Math.ceil(fontSize * DIGIT_WIDTH * digits) + STAT_SLANT,
  };
  return (
    <View
      style={[styles.stats, { flexBasis: stats.length * STAT_MIN_HEIGHT }]}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
    >
      {stats.map((stat) => (
        <View key={stat.key} style={styles.stat}>
          <CardText style={[styles.statValue, numberStyle]}>{stat.value}</CardText>
          <CardText style={styles.statLabel}>{stat.label}</CardText>
        </View>
      ))}
    </View>
  );
}

// The back of the scorecard: whose round it was, the total (the largest number
// here) with its score vs par, a block for every kind of score (zeros
// included), and the advanced stats when the round has any. Rounds saved before
// pars were required can have no counts, and show just the total.
// At least `minHeight` tall, taller if the content needs it. `username` is only
// passed for the exported image.
export default function ScorecardBack({ scorecard, fullName, username, minHeight }) {
  const { isNineHoleRound, totalScore, diff, diffLabel } = computeTotals(scorecard);
  const counts = scoreCounts(scorecard);
  const stats = advancedStats(scorecard);
  const compositeName = compositeNameFor(scorecard, isNineHoleRound);

  const hasStats = stats.length > 0;

  // Rare enough to get their own line, and only when there are any.
  const highlights = counts
    ? [
        counts.holeInOnes > 0 && { label: counts.holeInOnes === 1 ? 'Hole-in-one' : 'Hole-in-ones', value: counts.holeInOnes },
        counts.albatrosses > 0 && { label: counts.albatrosses === 1 ? 'Albatross' : 'Albatrosses', value: counts.albatrosses },
      ].filter(Boolean)
    : [];

  return (
    <View style={[styles.card, { minHeight }]}>
      <View style={styles.body}>
        <View style={styles.header}>
          <StyledPlayerName fullName={fullName} plain />
          <CardText style={styles.courseName} numberOfLines={2}>
            {scorecard.courseName}
          </CardText>
          {compositeName ? (
            <CardText style={styles.compositeName} numberOfLines={1}>
              {compositeName}
            </CardText>
          ) : null}
          {scorecard.date ? <CardText style={styles.date}>{scorecard.date}</CardText> : null}
        </View>

        <View style={[styles.content, !hasStats && styles.contentNoStats]}>
          {/* Equal sides keep the total centered, with or without the pill. */}
          <View style={styles.totalRow}>
            <View style={styles.totalSide} />
            <CardText style={[styles.total, !hasStats && styles.totalNoStats]}>{totalScore}</CardText>
            <View style={styles.totalSide}>
              {counts && (
                <View style={[styles.diffPill, { backgroundColor: diffColor(diff) }]}>
                  <CardText style={[styles.diffText, diff < 0 && styles.diffTextUnder]}>{diffLabel}</CardText>
                </View>
              )}
            </View>
          </View>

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

          {counts && (
            <View style={[styles.blocks, !hasStats && styles.blocksTall]}>
              <View style={styles.blockRow}>
                <ScoreBlock label="Eagles" value={counts.eagles} color={colors.brightGreen} tall={!hasStats} />
                <ScoreBlock label="Birdies" value={counts.birdies} color={colors.brightGreen} tall={!hasStats} />
                <ScoreBlock label="Pars" value={counts.pars} color={colors.white} tall={!hasStats} />
                <ScoreBlock label="Bogeys" value={counts.bogeys} color={OVER_PAR_RED} tall={!hasStats} />
              </View>
              <View style={[styles.blockRow, styles.blockRowSmall]}>
                <ScoreBlock small tall={!hasStats} label="Doubles" value={counts.doubles} color={OVER_PAR_RED} />
                <ScoreBlock small tall={!hasStats} label="Triples" value={counts.triples} color={OVER_PAR_RED} />
                <ScoreBlock small tall={!hasStats} label="Quad+" value={counts.quadsOrWorse} color={OVER_PAR_RED} />
              </View>
            </View>
          )}

          {hasStats && <StatList stats={stats} />}
        </View>
      </View>
      <ExportWatermark visible username={username} />
      <TextWatermark />
    </View>
  );
}

const styles = StyleSheet.create({
  // Same stock as the front.
  card: {
    backgroundColor: colors.navy,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.gold,
    overflow: 'hidden',
  },
  body: {
    flexGrow: 1,
    paddingHorizontal: 14,
    paddingTop: 16,
  },
  // Clear of the Share button, which sits over the top right corner.
  header: {
    paddingRight: 84,
  },
  courseName: {
    fontFamily: 'Cinzel_700Bold',
    fontSize: 14,
    lineHeight: 18,
    marginTop: 3,
    color: colors.lightBlue,
  },
  compositeName: {
    fontFamily: 'Cinzel_700Bold',
    fontStyle: 'italic',
    fontSize: 11,
    lineHeight: 15,
    color: '#6a8ab0',
  },
  date: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    marginTop: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: 10,
    paddingTop: 6,
  },
  contentNoStats: {
    gap: 24,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  totalSide: {
    flex: 1,
    alignItems: 'flex-start',
  },
  total: {
    color: colors.white,
    fontSize: 72,
    lineHeight: 76,
    fontWeight: '800',
  },
  totalNoStats: {
    fontSize: 92,
    lineHeight: 98,
  },
  diffPill: {
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 2,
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
  blocks: {
    gap: 6,
  },
  blocksTall: {
    gap: 10,
  },
  blockRow: {
    flexDirection: 'row',
    gap: 6,
  },
  blockRowSmall: {
    justifyContent: 'center',
  },
  block: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  blockTall: {
    paddingVertical: 16,
  },
  blockSmall: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 58,
    paddingVertical: 3,
    borderRadius: 6,
  },
  blockSmallTall: {
    flexBasis: 72,
    paddingVertical: 8,
  },
  blockValue: {
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '800',
  },
  blockValueTall: {
    fontSize: 32,
    lineHeight: 38,
  },
  blockValueSmall: {
    fontSize: 13,
    lineHeight: 16,
  },
  blockValueSmallTall: {
    fontSize: 18,
    lineHeight: 22,
  },
  blockLabel: {
    color: colors.lightBlue,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    // Room for the tails of letters like g, without making the block taller.
    paddingBottom: 3,
    marginBottom: -3,
  },
  blockLabelTall: {
    fontSize: 12,
    lineHeight: 16,
  },
  blockLabelSmall: {
    fontSize: 9,
    lineHeight: 12,
  },
  // Takes all the height the score blocks leave. The basis (set per stat)
  // rather than the text decides its smallest size, so the text can be sized
  // from it. As wide as its longest row, and centered under the blocks.
  stats: {
    flexGrow: 1,
    flexShrink: 0,
    alignSelf: 'center',
  },
  stat: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  statValue: {
    fontFamily: 'BarlowCondensed_800ExtraBold_Italic',
    textAlign: 'right',
    paddingRight: STAT_SLANT,
    color: colors.white,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
});
