// Pure scorecard math: the back-of-card counts, and the advanced-mode hole
// entries (putts / fairway / green in regulation) shared by NewScorecardModal
// and EditScoreModal.
//
// While a round is being entered, each hole is an "entry":
//   { par, score, putts, fairway, gir }
// `score` and `putts` are the raw text typed, `par` is a number or null,
// `fairway` is true/false/null, and `gir` is only set when the user corrected
// the calculated value (null = follow the math).

const EMPTY_ENTRY = { par: null, score: '', putts: '', fairway: null, gir: null };

function toCount(text) {
  return text === '' || text == null ? null : Number(text);
}

export function allHoles(scorecard) {
  return [...(scorecard?.front ?? []), ...(scorecard?.back ?? [])];
}

// Fairways are only tracked on par 4s and longer.
export function tracksFairway(par) {
  return par >= 4;
}

// On the green with two putts left for par: score - putts <= par - 2.
// Null until score, putts and par are all known.
export function calculatedGir(entry) {
  const score = toCount(entry.score);
  const putts = toCount(entry.putts);
  if (!score || putts == null || !entry.par) return null;
  return score - putts <= entry.par - 2;
}

export function entryGir(entry) {
  return entry.gir ?? calculatedGir(entry);
}

export function entryError(entry) {
  const score = toCount(entry.score);
  const putts = toCount(entry.putts);
  if (score && putts != null && putts >= score) return 'Putts must be fewer than the score.';
  return null;
}

// Par and score are required on every hole; the stats themselves can be
// left blank.
export function isEntryComplete(entry) {
  return Boolean(entry?.par && toCount(entry.score) > 0 && !entryError(entry));
}

// Blank entries for a new round; `pars` is null when the course's real pars
// aren't known, so the user has to fill them in.
export function newEntries(holeNumbers, pars) {
  return Object.fromEntries(holeNumbers.map((hole, i) => [hole, { ...EMPTY_ENTRY, par: pars?.[i] ?? null }]));
}

// A saved round's entries, for editing. A stored GIR that disagrees with the
// math was the user's correction, so it stays one.
export function entriesFromScorecard(scorecard) {
  const statsByHole = new Map((scorecard.holeStats ?? []).map((s) => [s.hole, s]));
  return Object.fromEntries(
    allHoles(scorecard).map((h) => {
      const stats = statsByHole.get(h.hole);
      const entry = {
        par: scorecard.parsKnown === false ? null : h.par ?? null,
        score: h.score > 0 ? String(h.score) : '',
        putts: stats?.putts != null ? String(stats.putts) : '',
        fairway: stats?.fairwayHit ?? null,
        gir: null,
      };
      const gir = stats?.gir ?? null;
      return [h.hole, { ...entry, gir: gir === calculatedGir(entry) ? null : gir }];
    })
  );
}

// Entries -> the rows saved with the round: `holes` (same shape as a basic
// scorecard) and the per-hole advanced stats.
export function roundFromEntries(entries, holeNumbers) {
  return {
    holes: holeNumbers.map((hole) => ({ hole, par: entries[hole].par, score: Number(entries[hole].score) })),
    holeStats: holeNumbers.map((hole) => {
      const entry = entries[hole];
      return {
        hole,
        putts: toCount(entry.putts),
        fairwayHit: tracksFairway(entry.par) ? entry.fairway : null,
        gir: entryGir(entry),
      };
    }),
  };
}

// How many holes were eagles, birdies, pars... Null when the pars aren't
// known, since every count would be a guess. A hole-in-one counts only as a
// hole-in-one, not also as an eagle.
export function scoreCounts(scorecard) {
  const holes = allHoles(scorecard).filter((h) => h.score > 0);
  if (scorecard.parsKnown === false || !holes.length || !holes.every((h) => h.par > 0)) return null;

  const counts = {
    holeInOnes: 0,
    albatrosses: 0,
    eagles: 0,
    birdies: 0,
    pars: 0,
    bogeys: 0,
    doubles: 0,
    triples: 0,
    quadsOrWorse: 0,
  };
  for (const { score, par } of holes) {
    const diff = score - par;
    if (score === 1) counts.holeInOnes += 1;
    else if (diff <= -3) counts.albatrosses += 1;
    else if (diff === -2) counts.eagles += 1;
    else if (diff === -1) counts.birdies += 1;
    else if (diff === 0) counts.pars += 1;
    else if (diff === 1) counts.bogeys += 1;
    else if (diff === 2) counts.doubles += 1;
    else if (diff === 3) counts.triples += 1;
    else counts.quadsOrWorse += 1;
  }
  return counts;
}

// The advanced stats for the back of the card, in display order, as
// [{ key, label, value }]. Each is worked out over only the holes that have
// that stat. Empty when the round wasn't scored in advanced mode or nothing
// was filled in.
export function advancedStats(scorecard) {
  if (!scorecard.advancedMode) return [];
  const holeStats = scorecard.holeStats ?? [];
  const stats = [];

  const putts = holeStats.map((s) => s.putts).filter((p) => p != null);
  if (putts.length) {
    const isPartial = putts.length < allHoles(scorecard).length;
    const threePutts = putts.filter((p) => p >= 3).length;
    stats.push(
      {
        key: 'putts',
        label: isPartial ? `Total putts (${putts.length} ${putts.length === 1 ? 'hole' : 'holes'})` : 'Total putts',
        value: `${putts.reduce((sum, p) => sum + p, 0)}`,
      },
      { key: 'threePutts', label: '3-putts', value: isPartial ? `${threePutts}/${putts.length}` : `${threePutts}` }
    );
  }

  const greens = holeStats.filter((s) => s.gir != null);
  if (greens.length) {
    stats.push({
      key: 'greens',
      label: 'Greens in regulation',
      value: `${greens.filter((s) => s.gir).length}/${greens.length}`,
    });
  }

  const fairways = holeStats.filter((s) => s.fairwayHit != null);
  if (fairways.length) {
    stats.push({
      key: 'fairways',
      label: 'Fairways hit',
      value: `${fairways.filter((s) => s.fairwayHit).length}/${fairways.length}`,
    });
  }
  return stats;
}
