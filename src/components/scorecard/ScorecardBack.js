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

// Widths as a share of the font size, rounded up so a line always fits: a bold
// digit, a bold slash, and an average label character.
const DIGIT_WIDTH = 0.66;
const SLASH_WIDTH = 0.42;
const LABEL_CHAR_WIDTH = 0.5;
const STAT_GAP = 12;
const STAT_MIN_HEIGHT = 46;

// The text sizes that fill `width` x `height` with one line per stat, the same
// for every line: numbers as large as both allow, then labels as large as the
// width left over, staying under half the number's size.
function statSizes(stats, { width, height }) {
  const valueWidth = Math.max(
    ...stats.map(({ value }) => [...value].reduce((sum, c) => sum + (c === '/' ? SLASH_WIDTH : DIGIT_WIDTH), 0))
  );
  const labelWidth = Math.max(...stats.map(({ label }) => label.length)) * LABEL_CHAR_WIDTH;
  const value = Math.floor(
    Math.min(height / stats.length / 1.15, (width - STAT_GAP) / (valueWidth + labelWidth * 0.35))
  );
  const column = Math.ceil(value * valueWidth);
  const label = Math.floor(Math.min(value * 0.45, (width - STAT_GAP - column) / labelWidth));
  return { value, column, label };
}

// The advanced stats, top to bottom, spread evenly over whatever room the
// score blocks leave. The numbers end and the labels start on the same line all
// the way down.
function StatList({ stats }) {
  const [area, setArea] = useState(null);
  const sizes = area && statSizes(stats, area);
  return (
    <View
      style={[styles.stats, { flexBasis: stats.length * STAT_MIN_HEIGHT }]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setArea({ width, height });
      }}
    >
      {sizes &&
        stats.map((stat) => (
          <View key={stat.key} style={styles.statRow}>
            <View style={styles.stat}>
              <CardText
                style={[
                  styles.statValue,
                  { width: sizes.column, fontSize: sizes.value, lineHeight: Math.round(sizes.value * 1.12) },
                ]}
              >
                {stat.value}
              </CardText>
              <CardText style={[styles.statLabel, { fontSize: sizes.label }]}>{stat.label}</CardText>
            </View>
          </View>
        ))}
    </View>
  );
}

// The back of the scorecard: total and score vs par, a block for every kind of
// score (zeros included), and the advanced stats when the round has any. Rounds
// saved before pars were required can have none, and show just the total.
// At least `minHeight` tall, taller if the content needs it. `username` is only
// passed for the exported image.
export default function ScorecardBack({ scorecard, fullName, username, minHeight }) {
  const { isNineHoleRound, totalScore, diff, diffLabel } = computeTotals(scorecard);
  const counts = scoreCounts(scorecard);
  const stats = advancedStats(scorecard);
  const compositeName = compositeNameFor(scorecard, isNineHoleRound);

  // The advanced stats need the room, so the total moves up into the header.
  const hasStats = stats.length > 0;
  const total = (
    <View style={styles.totalRow}>
      <CardText style={[styles.total, hasStats && styles.totalSmall]}>{totalScore}</CardText>
      {counts && (
        <View style={[styles.diffPill, hasStats && styles.diffPillSmall, { backgroundColor: diffColor(diff) }]}>
          <CardText style={[styles.diffText, hasStats && styles.diffTextSmall, diff < 0 && styles.diffTextUnder]}>
            {diffLabel}
          </CardText>
        </View>
      )}
    </View>
  );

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
        <StyledPlayerName fullName={fullName} plain />
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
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
          {hasStats && total}
        </View>

        <View style={[styles.content, !hasStats && styles.contentNoStats]}>
          {!hasStats && total}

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
    paddingTop: 26,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 3,
  },
  headerText: {
    flex: 1,
  },
  courseName: {
    fontFamily: 'Cinzel_700Bold',
    fontSize: 14,
    lineHeight: 18,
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
    gap: 12,
    paddingTop: 12,
  },
  contentNoStats: {
    gap: 24,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  total: {
    color: colors.white,
    fontSize: 72,
    lineHeight: 80,
    fontWeight: '800',
  },
  totalSmall: {
    fontSize: 32,
    lineHeight: 36,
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
  diffText: {
    color: colors.white,
    fontSize: 18,
    fontWeight: '800',
  },
  diffTextSmall: {
    fontSize: 13,
    lineHeight: 18,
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
  // from it.
  stats: {
    flexGrow: 1,
    flexShrink: 0,
  },
  statRow: {
    flex: 1,
    justifyContent: 'center',
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: STAT_GAP,
  },
  statValue: {
    textAlign: 'right',
    color: colors.white,
    fontWeight: '800',
  },
  statLabel: {
    flex: 1,
    color: colors.muted,
    fontWeight: '600',
  },
});
