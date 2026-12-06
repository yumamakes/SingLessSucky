// Scales, tonic placement and the melody generator. Pure functions.

export const SCALES = {
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Natural minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  pentatonic: { name: 'Pentatonic', steps: [0, 2, 4, 7, 9] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
};

// Largest move between neighbouring notes, in scale steps
export const LEAPS = {
  steps: { name: 'Steps only', max: 1 },
  third: { name: 'Up to a 3rd', max: 2 },
  fifth: { name: 'Up to a 5th', max: 4 },
  any: { name: 'Any', max: 99 },
};

const pc = (n) => ((n % 12) + 12) % 12;

// Lowest tonic in [lo, hi] that leaves room for `span` semitones above it.
// Falls back to the tonic whose span best fits the range.
export function placeTonic(tonic, [lo, hi], span = 12) {
  let best = null;
  let bestOver = Infinity;
  for (let m = lo - 12; m <= hi; m++) {
    if (pc(m - tonic) !== 0) continue;
    if (m >= lo && m + span <= hi) return m;
    const over = Math.max(0, lo - m) + Math.max(0, m + span - hi);
    if (over < bestOver) { bestOver = over; best = m; }
  }
  return best;
}

// All notes of the scale inside [lo, hi], ascending
export function scalePitches(tonic, scaleKey, [lo, hi]) {
  const steps = SCALES[scaleKey].steps;
  const out = [];
  for (let m = lo; m <= hi; m++) if (steps.includes(pc(m - tonic))) out.push(m);
  return out;
}

// Random melody: starts and ends on the tonic, moves at most `leaps` scale
// steps at a time, never repeats a note more than twice in a row, and stays
// inside the range. Returns MIDI notes, or null if the range is too small.
export function generateMelody({ tonic, scale, length, leaps, range }, rand = Math.random) {
  let [lo, hi] = range;
  if (hi - lo < 7) { lo -= 2; hi += 2; } // give a tiny range some room
  const pitches = scalePitches(tonic, scale, [lo, hi]);
  const tonics = pitches.map((m, i) => (pc(m - tonic) === 0 ? i : -1)).filter((i) => i >= 0);
  if (pitches.length < 3 || !tonics.length) return null;

  const max = LEAPS[leaps].max;
  const mid = (pitches.length - 1) / 2;
  const start = tonics.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));

  const options = (seq) => {
    const prev = seq[seq.length - 1];
    const threeInRow = seq.length >= 2 && seq[seq.length - 2] === prev;
    const out = [];
    for (let j = Math.max(0, prev - max); j <= Math.min(pitches.length - 1, prev + max); j++) {
      if (j === prev && threeInRow) continue;
      out.push(j);
    }
    return out;
  };

  for (let attempt = 0; attempt < 500; attempt++) {
    const seq = [start];
    while (seq.length < length - 1) {
      const opts = options(seq);
      seq.push(opts[Math.floor(rand() * opts.length)]);
    }
    const ends = options(seq).filter((j) => tonics.includes(j));
    if (!ends.length) continue;
    seq.push(ends[Math.floor(rand() * ends.length)]);
    return seq.map((i) => pitches[i]);
  }
  return null;
}
