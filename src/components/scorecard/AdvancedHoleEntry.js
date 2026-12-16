import { useEffect, useRef } from 'react';
import { Keyboard, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import colors from '../../theme/colors';
import { OVER_PAR_RED } from './ScorecardFace';
import { calculatedGir, entryError, entryGir, isEntryComplete, tracksFairway } from '../../utils/scorecardStats';

const AUTO_ADVANCE_DELAY_MS = 500;
const YES_NO = [
  { label: 'Yes', value: true },
  { label: 'No', value: false },
];
const PARS = [3, 4, 5].map((par) => ({ label: String(par), value: par }));

export function AdvancedToggle({ value, onChange, disabled }) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.toggleText}>
        <Text style={styles.toggleTitle}>Advanced scorecard</Text>
        <Text style={styles.toggleSubtitle}>Track putts, fairways and greens on each hole</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: colors.navyBorder, true: colors.red }}
        thumbColor={colors.white}
        activeThumbColor={colors.white} // web's name for the thumb when on
        accessibilityLabel="Advanced scorecard"
      />
    </View>
  );
}

function Chips({ label, options, value, onSelect }) {
  return (
    <View style={styles.chips}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <TouchableOpacity
            key={option.label}
            style={[styles.chip, selected && styles.chipSelected]}
            onPress={() => onSelect(option.value)}
            activeOpacity={0.8}
            accessibilityLabel={`${label} ${option.label}`}
            accessibilityState={{ selected }}
          >
            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// Par 3 / 4 / 5 on its own, for the basic hole list.
export function ParPicker({ hole, value, onSelect }) {
  return <Chips label={`Hole ${hole} par`} options={PARS} value={value} onSelect={onSelect} />;
}

function ChipField({ label, options, value, onSelect }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Chips label={label} options={options} value={value} onSelect={onSelect} />
    </View>
  );
}

// The advanced-mode hole list: par, score, putts, fairway (par 4s and 5s) and
// green in regulation for each hole. `entries` is keyed by hole — see
// utils/scorecardStats for the shape. `onChange(hole, changes)` merges into
// one hole's entry. `holeLabelStart` is 10 for a back-nine round, whose holes
// are still keyed 1-9.
export default function AdvancedHoleEntry({ holeNumbers, entries, onChange, holeLabelStart = 1 }) {
  const scrollRef = useRef(null);
  const viewportHeight = useRef(0);
  const rowLayouts = useRef({});
  const scoreRefs = useRef({});
  const puttsRefs = useRef({});
  const advanceTimer = useRef(null);

  useEffect(() => () => clearTimeout(advanceTimer.current), []);

  // Moves on to putts shortly after the score is typed; each keystroke
  // restarts the timer so a two-digit score isn't cut off.
  function handleScoreChange(hole, text) {
    const digits = text.replace(/[^0-9]/g, '').slice(0, 2);
    onChange(hole, { score: digits });
    clearTimeout(advanceTimer.current);
    if (digits) {
      advanceTimer.current = setTimeout(() => {
        if (scoreRefs.current[hole]?.isFocused()) puttsRefs.current[hole]?.focus();
      }, AUTO_ADVANCE_DELAY_MS);
    }
  }

  function goToNextHole(hole) {
    clearTimeout(advanceTimer.current);
    const next = holeNumbers[holeNumbers.indexOf(hole) + 1];
    if (!next) {
      Keyboard.dismiss();
      return;
    }
    scoreRefs.current[next]?.focus();
    const layout = rowLayouts.current[next];
    if (layout) {
      const y = Math.max(0, layout.y - viewportHeight.current / 2 + layout.height / 2);
      scrollRef.current?.scrollTo({ y, animated: true });
    }
  }

  // Once every score is in, point at the holes still keeping the round from
  // being saved (no par, or more putts than strokes).
  const allScored = holeNumbers.every((hole) => Number(entries[hole].score) > 0);
  const toFix = allScored ? holeNumbers.filter((hole) => !isEntryComplete(entries[hole])) : [];
  const missingPars = toFix.filter((hole) => !entries[hole].par).length;

  return (
    <>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        keyboardShouldPersistTaps="handled"
        onLayout={(e) => {
          viewportHeight.current = e.nativeEvent.layout.height;
        }}
      >
        {holeNumbers.map((hole) => {
          const entry = entries[hole];
          const error = entryError(entry);
          const isLast = hole === holeNumbers[holeNumbers.length - 1];
          return (
            <View
              key={hole}
              style={styles.hole}
              onLayout={(e) => {
                const { y, height } = e.nativeEvent.layout;
                rowLayouts.current[hole] = { y, height };
              }}
            >
              <View style={styles.holeHeader}>
                <Text style={styles.holeTitle}>Hole {holeLabelStart + hole - 1}</Text>
                <TouchableOpacity
                  onPress={() => goToNextHole(hole)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel={isLast ? 'Done' : 'Next hole'}
                >
                  <Ionicons
                    name={isLast ? 'checkmark-circle' : 'arrow-forward-circle'}
                    size={26}
                    color={isLast ? colors.green : colors.red}
                  />
                </TouchableOpacity>
              </View>

              <View style={styles.fields}>
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>SCORE</Text>
                  <TextInput
                    ref={(node) => {
                      scoreRefs.current[hole] = node;
                    }}
                    style={styles.input}
                    value={entry.score}
                    onChangeText={(text) => handleScoreChange(hole, text)}
                    keyboardType="number-pad"
                    maxLength={2}
                    placeholder="-"
                    placeholderTextColor={colors.muted}
                    onSubmitEditing={() => puttsRefs.current[hole]?.focus()}
                    accessibilityLabel={`Hole ${holeLabelStart + hole - 1} score`}
                  />
                </View>
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>PUTTS</Text>
                  <TextInput
                    ref={(node) => {
                      puttsRefs.current[hole] = node;
                    }}
                    style={[styles.input, error && styles.inputError]}
                    value={entry.putts}
                    onChangeText={(text) => onChange(hole, { putts: text.replace(/[^0-9]/g, '').slice(0, 2) })}
                    keyboardType="number-pad"
                    maxLength={2}
                    placeholder="-"
                    placeholderTextColor={colors.muted}
                    onSubmitEditing={() => goToNextHole(hole)}
                    accessibilityLabel={`Hole ${holeLabelStart + hole - 1} putts`}
                  />
                </View>
                <ChipField label="PAR" options={PARS} value={entry.par} onSelect={(par) => onChange(hole, { par })} />
              </View>

              <View style={styles.fields}>
                {tracksFairway(entry.par) && (
                  <ChipField
                    label="FAIRWAY HIT"
                    options={YES_NO}
                    value={entry.fairway}
                    // Tapping the selected answer clears it.
                    onSelect={(value) => onChange(hole, { fairway: value === entry.fairway ? null : value })}
                  />
                )}
                <ChipField
                  label="GREEN IN REG."
                  options={YES_NO}
                  value={entryGir(entry)}
                  // Agreeing with the math isn't a correction — keep following it.
                  onSelect={(value) => onChange(hole, { gir: value === calculatedGir(entry) ? null : value })}
                />
              </View>

              {error && <Text style={styles.errorText}>{error}</Text>}
            </View>
          );
        })}
      </ScrollView>
      {toFix.length > 0 && (
        <Text style={styles.toFix}>
          {missingPars > 0
            ? `Pick a par for ${missingPars} more ${missingPars === 1 ? 'hole' : 'holes'}`
            : `Check ${toFix.length === 1 ? 'hole' : 'holes'} ${toFix.map((hole) => holeLabelStart + hole - 1).join(', ')}`}
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  toggleText: {
    flex: 1,
  },
  toggleTitle: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
  toggleSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  scroll: {
    flex: 1,
  },
  hole: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.navyBorder,
    gap: 10,
  },
  holeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  holeTitle: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
  fields: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 16,
    rowGap: 10,
  },
  field: {
    gap: 5,
  },
  fieldLabel: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  input: {
    width: 56,
    height: 42,
    backgroundColor: colors.navyCard,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    borderRadius: 10,
    color: colors.white,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  inputError: {
    borderColor: colors.red,
  },
  chips: {
    flexDirection: 'row',
    gap: 6,
  },
  chip: {
    minWidth: 42,
    height: 42,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.navyBorder,
    backgroundColor: colors.navyCard,
  },
  chipSelected: {
    backgroundColor: colors.red,
    borderColor: colors.red,
  },
  chipText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
  },
  chipTextSelected: {
    color: colors.white,
  },
  toFix: {
    color: OVER_PAR_RED,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    paddingVertical: 8,
  },
  errorText: {
    color: OVER_PAR_RED,
    fontSize: 12,
  },
});
