// Held-note detection and vocal-range learning.

const MIN_HOLD_SEC = 1.0;   // a note must last this long
const ONSET_SEC = 0.3;      // ignore the start of the note
const MAX_SD = 0.15;        // semitones (15 cents)
const JUMP = 0.8;           // semitones between readings that splits a note

export const DEFAULT_RANGE = { full: [45, 64], comf: [45, 64] }; // A2–E4
const MIN_SESSIONS = 3;
const LAST_SESSIONS = 20;

// Feed it readings; it calls onHeld(midi) for each steady held note.
export class HeldNoteDetector {
  constructor(onHeld) {
    this.onHeld = onHeld;
    this.seg = [];
  }

  push(t, midi) {
    if (midi === null) { this.close(); return; }
    const last = this.seg[this.seg.length - 1];
    if (last && Math.abs(midi - last.midi) > JUMP) this.close();
    this.seg.push({ t, midi });
  }

  close() {
    const seg = this.seg;
    this.seg = [];
    if (seg.length < 2) return;
    const start = seg[0].t;
    if (seg[seg.length - 1].t - start < MIN_HOLD_SEC) return;

    const hold = seg.filter((p) => p.t >= start + ONSET_SEC).map((p) => p.midi);
    const mean = hold.reduce((a, b) => a + b, 0) / hold.length;
    const sd = Math.sqrt(hold.reduce((a, b) => a + (b - mean) ** 2, 0) / hold.length);
    if (sd < MAX_SD) this.onHeld(median(hold));
  }
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function percentile(sorted, p) {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

function inset(low, high) {
  // Comfortable range: 2 semitones inside each end, never inverted
  const lo = low + 2;
  const hi = high - 2;
  return lo <= hi ? [lo, hi] : [low, high];
}

// Returns { full: [lo, hi], comf: [lo, hi], source, count }
// source: 'manual' | 'test' | 'sessions' | 'learning'
export function computeRange(singer, sessions) {
  if (singer.rangeMode === 'manual') {
    const { low, high } = singer.manual;
    return { full: [low, high], comf: inset(low, high), source: 'manual', count: 0 };
  }

  let pool = sessions.filter((s) => s.held && s.held.length);
  if (singer.test) {
    pool = pool.filter((s) => s.startedAt > singer.test.at);
    if (pool.length < MIN_SESSIONS) {
      const { low, high } = singer.test;
      return { full: [low, high], comf: inset(low, high), source: 'test', count: pool.length };
    }
  }

  pool = pool.slice(-LAST_SESSIONS);
  const notes = pool.flatMap((s) => s.held).sort((a, b) => a - b);
  if (pool.length < MIN_SESSIONS || notes.length < 5) {
    return { ...DEFAULT_RANGE, source: 'learning', count: pool.length };
  }

  const r = (p) => Math.round(percentile(notes, p));
  return {
    full: [r(0.02), r(0.98)],
    comf: [r(0.10), r(0.90)],
    source: 'sessions',
    count: pool.length,
  };
}
