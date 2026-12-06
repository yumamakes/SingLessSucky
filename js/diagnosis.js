// Diagnosis: a fixed rule table over saved Guided and Melody note attempts.
// Pure functions, no DOM.
//
// An attempt: { midi, rel, label, cents, trace, tonic, session, mode, rep, index }
//   rel   = semitones above the tonic (0..11)
//   cents = median offset from equal temperament while held, or null if missed
//   trace = [[ms, centsFromET], ...] voiced readings while listening

export const REL_LABEL = ['do', 'ra', 're', 'me', 'mi', 'fa', 'fi', 'sol', 'le', 'la', 'te', 'ti'];
// Just-intonation target per semitone above the tonic, in cents from ET
export const JUST_REL = [0, 12, 4, 16, -14, -2, -10, 2, 14, -16, 18, -12];
// With Just on, the natural pure intervals singers drift to are not errors
const JUST_TARGET_RELS = [4, 9, 11]; // mi, la, ti

const DEGREE_DEV = 10;      // cents from target
const DEGREE_MIN_N = 5;
const DRIFT = 10;           // cents over a session
const HALF_STEP = 15;       // cents off the target interval size
const SCOOP_CENTS = 30;
const SCOOP_SHARE = 0.5;
const OVERSHOOT_CENTS = 25;
const OVERSHOOT_SHARE = 0.3;
const UNSTEADY_SD = 12;
const SAG = 10;
const MAX_PROBLEMS = 3;
const MIN_ATTEMPTS = 8;
const MIN_TRACES = 8;

const pc = (n) => ((n % 12) + 12) % 12;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const sd = (xs) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const fmt = (c) => { const r = Math.round(c); return r === 0 ? '0¢' : (r > 0 ? '+' : '−') + Math.abs(r) + '¢'; };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (m) => NAMES[pc(m)] + (Math.floor(m / 12) - 1);

// ---------- gather ----------

export function collectAttempts(sessions) {
  const out = [];
  for (const s of sessions) {
    let list = null;
    if (s.mode === 'guided' && Array.isArray(s.results)) list = s.results;
    if (s.mode === 'melody' && s.results && Array.isArray(s.results.notes)) list = s.results.notes;
    if (!list || s.tonic === undefined) continue;
    list.forEach((r, order) => {
      if (r.rel === undefined) return;
      out.push({ ...r, tonic: s.tonic, session: s.startedAt, mode: s.mode, order });
    });
  }
  return out;
}

// The acceptable band for a note, in cents from ET. With Just on, mi, la and ti
// are on target anywhere between equal temperament and their just pitch.
export function targetBand(rel, targetMode) {
  if (targetMode === 'equal' || !JUST_TARGET_RELS.includes(rel)) return [0, 0];
  const j = JUST_REL[rel];
  return [Math.min(0, j), Math.max(0, j)];
}

// How far a pitch is outside its band (0 when inside)
export function deviation(rel, cents, targetMode) {
  const [lo, hi] = targetBand(rel, targetMode);
  return cents < lo ? cents - lo : cents > hi ? cents - hi : 0;
}

// ---------- per-note shape ----------

// Onset, early peak, hold steadiness and vibrato from one trace
export function noteShape(trace) {
  if (!trace || trace.length < 10) return null;
  const t0 = trace[0][0];
  const onset = trace.filter(([t]) => t <= t0 + 150).map(([, c]) => c);
  const early = trace.filter(([t]) => t <= t0 + 400).map(([, c]) => c);
  const hold = trace.filter(([t]) => t >= t0 + 300);
  const shape = { onset: median(onset), earlyMax: Math.max(...early), earlyMin: Math.min(...early), holdSd: null, vibrato: null };
  if (hold.length >= 25) { // at least ~0.5 s of hold
    const vals = hold.map(([, c]) => c);
    shape.holdSd = sd(vals);
    shape.vibrato = detectVibrato(hold);
  }
  return shape;
}

// A regular wave of 4.5–7 Hz with a width of at least ±20¢
export function detectVibrato(hold) {
  const vals = hold.map(([, c]) => c);
  const m = mean(vals);
  let crossings = 0;
  for (let i = 1; i < vals.length; i++) if ((vals[i - 1] - m) * (vals[i] - m) < 0) crossings++;
  const dur = (hold[hold.length - 1][0] - hold[0][0]) / 1000;
  if (dur <= 0) return null;
  const rate = crossings / 2 / dur;
  const sorted = [...vals].sort((a, b) => a - b);
  const width = (sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.05)]) / 2;
  return rate >= 4.5 && rate <= 7 && width >= 20 ? { rate, width } : null;
}

// ---------- the report ----------

export function diagnose(sessions, targetMode = 'both') {
  const attempts = collectAttempts(sessions);
  const sung = attempts.filter((a) => a.cents !== null && a.cents !== undefined);
  const tonics = [...new Set(sung.map((a) => a.tonic))];
  const report = {
    attempts: attempts.length,
    sessions: new Set(attempts.map((a) => a.session)).size,
    keys: tonics.length,
    degrees: degreeTable(sung, targetMode),
    problems: [],
    good: [],
    enough: attempts.length >= MIN_ATTEMPTS,
  };
  if (!report.enough) return report;

  const problems = [
    ...degreeProblems(report.degrees, sung, targetMode),
    driftProblem(attempts),
    halfStepProblem(attempts, targetMode),
    ...shapeProblems(sung, targetMode, report),
    registerProblem(sung, targetMode),
  ].filter(Boolean);

  problems.sort((a, b) => b.score - a.score);
  report.problems = problems.slice(0, MAX_PROBLEMS);

  const onTarget = report.degrees.filter((d) => d.n >= DEGREE_MIN_N && Math.abs(d.dev) <= 5).map((d) => d.label);
  if (onTarget.length) report.good.unshift(`${onTarget.join(', ')} land within 5¢ of target`);
  return report;
}

// Average offset per semitone above the tonic
function degreeTable(sung, targetMode) {
  const rows = [];
  for (let rel = 0; rel < 12; rel++) {
    const xs = sung.filter((a) => a.rel === rel).map((a) => a.cents);
    if (!xs.length) continue;
    const m = mean(xs);
    rows.push({ rel, label: REL_LABEL[rel], n: xs.length, mean: m, dev: deviation(rel, m, targetMode), just: JUST_REL[rel] });
  }
  return rows;
}

// Rule 1: one scale degree off its target
function degreeProblems(degrees, sung, targetMode) {
  const out = [];
  for (const d of degrees) {
    if (d.n < DEGREE_MIN_N || Math.abs(d.dev) <= DEGREE_DEV) continue;
    const notes = sung.filter((a) => a.rel === d.rel);
    const keys = [...new Set(notes.map((a) => a.tonic))];
    const perKey = keys.map((k) => deviation(d.rel, mean(notes.filter((a) => a.tonic === k).map((a) => a.cents)), targetMode));
    const consistent = perKey.every((v) => Math.sign(v) === Math.sign(d.dev) && Math.abs(v) > 5);
    if (keys.length >= 2 && !consistent) continue; // follows pitch, not degree: the register rule covers it
    const dir = d.dev < 0 ? 'Flat' : 'Sharp';
    out.push({
      id: 'degree-' + d.rel,
      title: `${dir} ${d.label}`,
      detail: `${fmt(d.mean)} on average over ${d.n} notes, ${fmt(d.dev).replace(/^[+−]/, '')} ${d.dev < 0 ? 'below' : 'above'} its target${d.just && targetMode !== 'equal' && JUST_TARGET_RELS.includes(d.rel) ? ` (equal ${fmt(0)} to just ${fmt(d.just)})` : ''}.` +
        (keys.length < 2 ? ' Sing in a second key to tell ear from voice.' : ''),
      tag: 'Ear',
      score: Math.abs(d.dev),
      drill: { type: 'degree', rel: d.rel },
    });
  }
  return out;
}

// Rule 2: the tonic sinks from the first rep to the last within a session
function driftProblem(attempts) {
  const bySession = groupBy(attempts.filter((a) => a.mode === 'guided' && a.rel === 0 && a.cents !== null && a.rep !== undefined), (a) => a.session);
  const drifts = [];
  for (const notes of bySession.values()) {
    const reps = [...new Set(notes.map((a) => a.rep))].sort((a, b) => a - b);
    if (reps.length < 2) continue;
    const first = mean(notes.filter((a) => a.rep === reps[0]).map((a) => a.cents));
    const last = mean(notes.filter((a) => a.rep === reps[reps.length - 1]).map((a) => a.cents));
    drifts.push(last - first);
  }
  if (!drifts.length) return null;
  const d = mean(drifts);
  if (d >= -DRIFT) return null;
  return {
    id: 'drift', title: 'Drifting flat',
    detail: `Your do sinks by ${fmt(-d).replace('+', '')} from the first rep to the last.`,
    tag: 'Ear', score: Math.abs(d), drill: { type: 'drift' },
  };
}

// Rule 3: mi→fa or ti→do the wrong size
function halfStepProblem(attempts, targetMode) {
  const pairs = { 'mi→fa': [2, 3, 4, 5], 'ti→do': [6, 7, 11, 0] }; // [index from, index to, rel from, rel to]
  let worst = null;
  for (const [name, [i1, i2, r1, r2]] of Object.entries(pairs)) {
    const errs = [];
    const bySessionRep = groupBy(attempts.filter((a) => a.mode === 'guided' && a.index !== undefined), (a) => a.session + ':' + a.rep);
    for (const notes of bySessionRep.values()) {
      const a = notes.find((n) => n.index === i1 && n.cents !== null);
      const b = notes.find((n) => n.index === i2 && n.cents !== null);
      if (!a || !b) continue;
      const size = (b.midi * 100 + b.cents) - (a.midi * 100 + a.cents);
      // Any mix of equal and just pitches for the two notes is fine
      const [lo1, hi1] = targetBand(r1, targetMode);
      const [lo2, hi2] = targetBand(r2, targetMode);
      const wantLo = 100 + lo2 - hi1;
      const wantHi = 100 + hi2 - lo1;
      errs.push(size < wantLo ? size - wantLo : size > wantHi ? size - wantHi : 0);
    }
    if (errs.length < 3) continue;
    const m = mean(errs);
    if (Math.abs(m) > HALF_STEP && (!worst || Math.abs(m) > Math.abs(worst.m))) worst = { name, m, n: errs.length };
  }
  if (!worst) return null;
  return {
    id: 'halfstep', title: `${worst.name} too ${worst.m < 0 ? 'narrow' : 'wide'}`,
    detail: `That half step is ${fmt(worst.m)} off its size on average (${worst.n} times).`,
    tag: 'Ear', score: Math.abs(worst.m), drill: { type: 'halfstep' },
  };
}

// Rules 4–6: scooping, overshoot, unsteady holds (from note shapes)
function shapeProblems(sung, targetMode, report) {
  const shapes = sung
    .map((a) => ({ a, s: noteShape(a.trace), dv: (c) => deviation(a.rel, c, targetMode) }))
    .filter((x) => x.s);
  if (shapes.length < MIN_TRACES) return [];
  const out = [];

  const scoops = shapes.filter(({ s, dv }) => dv(s.onset) < -SCOOP_CENTS).length / shapes.length;
  if (scoops >= SCOOP_SHARE) {
    out.push({
      id: 'scoop', title: 'Scooping into notes',
      detail: `${Math.round(scoops * 100)}% of notes start more than ${SCOOP_CENTS}¢ low and slide up.`,
      tag: 'Onset', score: scoops * 40, drill: { type: 'scoop' },
    });
  }

  const overs = shapes.filter(({ s, dv }) => (dv(s.onset) < 0 ? dv(s.earlyMax) > OVERSHOOT_CENTS : dv(s.earlyMin) < -OVERSHOOT_CENTS)).length / shapes.length;
  if (overs >= OVERSHOOT_SHARE) {
    out.push({
      id: 'overshoot', title: 'Overshooting',
      detail: `${Math.round(overs * 100)}% of notes go more than ${OVERSHOOT_CENTS}¢ past the target, then settle.`,
      tag: 'Onset', score: overs * 40, drill: { type: 'overshoot' },
    });
  }

  const holds = shapes.filter(({ s }) => s.holdSd !== null);
  const vib = holds.filter(({ s }) => s.vibrato);
  const plain = holds.filter(({ s }) => !s.vibrato).map(({ s }) => s.holdSd);
  if (vib.length >= 3 && vib.length >= holds.length * 0.3) {
    const rate = mean(vib.map(({ s }) => s.vibrato.rate));
    const width = mean(vib.map(({ s }) => s.vibrato.width));
    report.good.push(`Vibrato on ${vib.length} notes (${rate.toFixed(1)} Hz, ±${Math.round(width)}¢), not counted as wobble`);
  }
  if (plain.length >= 5) {
    const m = median(plain);
    if (m > UNSTEADY_SD) {
      out.push({
        id: 'unsteady', title: 'Unsteady holds',
        detail: `Held notes wobble by ±${Math.round(m)}¢ (aim for under ±${UNSTEADY_SD}¢).`,
        tag: 'Voice', score: m, drill: { type: 'unsteady' },
      });
    } else {
      report.good.push(`Holds stay steady (±${Math.round(m)}¢)`);
    }
  }
  return out;
}

// Rule 7: the same 3-semitone pitch band runs flat in two or more keys
function registerProblem(sung, targetMode) {
  const byBand = groupBy(sung, (a) => Math.floor(a.midi / 3));
  let worst = null;
  for (const [band, notes] of byBand) {
    const byKey = groupBy(notes, (a) => a.tonic);
    const means = [...byKey.values()].filter((ns) => ns.length >= 2).map((ns) => mean(ns.map((a) => deviation(a.rel, a.cents, targetMode))));
    if (means.length < 2 || !means.every((m) => m < -SAG)) continue;
    const m = mean(means);
    if (!worst || m < worst.m) worst = { band, m, keys: means.length };
  }
  if (!worst) return null;
  const lo = worst.band * 3;
  return {
    id: 'register', title: `Sag around ${noteName(lo)}–${noteName(lo + 2)}`,
    detail: `Notes here run ${fmt(worst.m)} in ${worst.keys === 2 ? 'both keys' : `all ${worst.keys} keys`} you sang. It follows the pitch, so it's your voice, likely a register shift.`,
    tag: 'Voice', score: Math.abs(worst.m), drill: { type: 'register', lo, hi: lo + 2 },
  };
}

function groupBy(xs, key) {
  const m = new Map();
  for (const x of xs) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}
