// Melody mode: the app plays a generated melody, counts in, then the singer
// sings it back while a now-line sweeps across the piano roll.

import { playNote, stopAll, playClick } from './tone.js';
import { midiName } from './tuning.js';
import { generateMelody, scalePitches, SCALES, LEAPS } from './melody.js';
import { load, save } from './store.js';
import { REL_LABEL } from './diagnosis.js';

const NOTE_SEC = 1.0;      // each note's slot when singing
const SCORE_FROM = 0.25;   // score the middle of each note: 25%..85% of its slot
const SCORE_TO = 0.85;
const GOOD = 25;           // cents counted as "on"
const COUNT_IN = 3;

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function fmt(c) {
  const r = Math.round(c);
  return r === 0 ? '0' : (r > 0 ? '+' : '−') + Math.abs(r);
}

export function createMelody(api) {
  const { state, $ } = api;
  const opts = {
    scale: load('mScale', 'major'),
    length: load('mLength', 8),
    leaps: load('mLeaps', 'third'),
    playEach: load('mPlayEach', false),
  };
  let melody = null;   // MIDI notes
  let run = null;
  let scores = [];     // cents per note, null = missed
  let traces = [];     // per note: [[ms, centsFromET], ...] while singing it

  // ---------- melody ----------

  function newMelody() {
    melody = generateMelody({
      tonic: state.tonic, scale: opts.scale, length: opts.length, leaps: opts.leaps, range: state.range.comf,
    });
    scores = [];
    $('mResult').textContent = melody ? '' : 'Your comfortable range is too small for this melody. Widen it in Settings.';
    drawOffsets();
    draw();
  }

  // Seconds of each slot, and where singing starts inside it
  const slotSec = () => (opts.playEach ? 2 * NOTE_SEC : NOTE_SEC);
  const singOffset = () => (opts.playEach ? NOTE_SEC : 0);

  // ---------- run ----------

  async function start() {
    if (!melody) return;
    const err = await api.startListening('melody');
    if (err) { $('mResult').textContent = err; return; }
    scores = [];
    traces = [];
    drawOffsets();
    const now = performance.now() / 1000;
    run = { phase: 'play', t0: now + 0.2, played: -1, clicks: -1 };
    api.muteFor(melody.length * NOTE_SEC + 0.6);
    setRunning(true);
    $('mResult').textContent = 'Listen…';
    requestAnimationFrame(loop);
  }

  async function stop(finished) {
    if (!run) return;
    run = null;
    stopAll();
    setRunning(false);
    $('mCount').textContent = '';
    if (finished) {
      const notes = melody.map((m, k) => {
        const rel = (((m - state.tonic) % 12) + 12) % 12;
        return { midi: m, rel, label: REL_LABEL[rel], cents: scores[k] ?? null, trace: traces[k] || [] };
      });
      await api.stopListening({
        tonic: state.tonic,
        results: { melody, scores, playEach: opts.playEach, scale: opts.scale, notes },
      });
      const got = scores.filter((s) => s !== null);
      const on = got.filter((s) => Math.abs(s) <= GOOD).length;
      const avg = got.length ? got.reduce((a, b) => a + b, 0) / got.length : null;
      $('mResult').textContent = `${on} of ${melody.length} notes within ±${GOOD}¢` +
        (avg === null ? '' : ` · average ${fmt(avg)}¢`) + '. Play again, or tap New.';
    } else {
      await api.stopListening(null);
      $('mResult').textContent = '';
    }
    draw();
  }

  function setRunning(on) {
    $('mPlay').textContent = on ? 'Stop' : 'Play melody';
    $('mPlay').classList.toggle('running', on);
    ['mNew', 'mScale', 'mKey', 'mLength', 'mLeaps', 'mPlayEach'].forEach((id) => { $(id).disabled = on; });
  }

  function loop() {
    if (!run) return;
    const now = performance.now() / 1000;
    const n = melody.length;

    if (run.phase === 'play') {
      const i = Math.floor((now - run.t0) / NOTE_SEC);
      if (i >= 0 && i < n && i > run.played) { playNote(melody[i]); run.played = i; }
      if (i >= n) {
        stopAll(0.3);
        run.phase = 'count';
        run.t0 = now + 0.4;
      }
    } else if (run.phase === 'count') {
      const c = Math.floor((now - run.t0) / NOTE_SEC);
      if (c >= 0 && c < COUNT_IN && c > run.clicks) {
        playClick(c === COUNT_IN - 1);
        run.clicks = c;
        $('mCount').textContent = String(COUNT_IN - c);
        $('mResult').textContent = 'Get ready to sing';
      }
      if (c >= COUNT_IN) {
        run.phase = 'sing';
        run.t0 = run.t0 + COUNT_IN * NOTE_SEC;
        run.scored = -1;
        run.plucked = -1;
        $('mCount').textContent = '';
        $('mResult').textContent = 'Sing';
      }
    } else if (run.phase === 'sing') {
      const elapsed = now - run.t0;
      const i = Math.floor(elapsed / slotSec());

      // Play-each-note: pluck at the start of each slot, fade it before the singer's half
      if (opts.playEach && i < n && i > run.plucked) {
        playNote(melody[i]);
        api.muteFor(NOTE_SEC + 0.2);
        run.plucked = i;
      }
      if (opts.playEach && i < n && elapsed - i * slotSec() >= NOTE_SEC - 0.15) stopAll(0.15);

      // Score every slot that has ended
      while (run.scored + 1 < Math.min(i, n)) {
        run.scored++;
        scores[run.scored] = scoreNote(run.scored);
        traces[run.scored] = noteTrace(run.scored);
        drawOffsets();
      }
      if (i >= n) { stop(true); return; }
    }
    draw(now);
    requestAnimationFrame(loop);
  }

  function noteWindow(k) {
    const start = run.t0 + k * slotSec() + singOffset();
    return [start + SCORE_FROM * NOTE_SEC, start + SCORE_TO * NOTE_SEC];
  }

  // Voiced readings across the singer's whole part of slot k
  function noteTrace(k) {
    const start = run.t0 + k * slotSec() + singOffset();
    return state.history
      .filter((p) => p.t >= start && p.t <= start + NOTE_SEC && p.midi !== null)
      .map((p) => [Math.round((p.t - start) * 1000), Math.round((p.midi - melody[k]) * 1000) / 10]);
  }

  function scoreNote(k) {
    const [a, b] = noteWindow(k);
    const xs = state.history.filter((p) => p.t >= a && p.t <= b && p.midi !== null).map((p) => p.midi);
    if (xs.length < 5) return null;
    return (median(xs) - melody[k]) * 100;
  }

  // ---------- drawing ----------

  const canvas = $('mRoll');
  const g = canvas.getContext('2d');

  function draw(now = performance.now() / 1000) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!melody) return;

    const lo = Math.min(...melody) - 1;
    const hi = Math.max(...melody) + 1;
    const lanes = scalePitches(state.tonic, opts.scale, [lo, hi]);
    const left = 34, right = w - 8, top = 14, bottom = h - 14;
    const n = melody.length;
    const slotW = (right - left) / n;
    const y = (m) => bottom - ((m - lo) / Math.max(1, hi - lo)) * (bottom - top);

    g.font = '11px ui-monospace, Menlo, monospace';
    g.textBaseline = 'middle';
    for (const m of lanes) {
      g.strokeStyle = '#262A31';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(left, y(m)); g.lineTo(right, y(m)); g.stroke();
      g.fillStyle = '#9AA1AC';
      g.fillText(midiName(m), 2, y(m));
    }

    // Which note is active
    let active = -1;
    let sweep = null;
    if (run && run.phase === 'play') active = Math.floor((now - run.t0) / NOTE_SEC);
    if (run && run.phase === 'sing') {
      const e = (now - run.t0) / slotSec();
      active = Math.floor(e);
      sweep = left + e * slotW;
    }

    // Notes: done = filled, active = amber outline, ahead = dim
    melody.forEach((m, k) => {
      const x = left + k * slotW + 3;
      const bw = slotW - 6;
      const sung = run ? run.phase === 'sing' && k < active : scores.length > 0;
      g.lineWidth = 2;
      if (k === active) {
        g.strokeStyle = '#F2A93B';
        g.strokeRect(x, y(m) - 7, bw, 14);
      } else {
        g.fillStyle = sung ? '#2A2F37' : '#3A404A';
        g.fillRect(x, y(m) - 7, bw, 14);
      }
    });

    // Your voice over the sung part
    const t0 = run && run.phase === 'sing' ? run.t0 : lastSingStart;
    if (t0 !== null) {
      const toX = (t) => left + ((t - t0) / slotSec()) * slotW;
      const pts = state.history.filter((p) => p.t >= t0 && p.t <= t0 + n * slotSec());
      g.strokeStyle = '#F2A93B';
      g.lineWidth = 3;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.beginPath();
      let pen = false;
      for (const p of pts) {
        if (p.midi === null || p.midi < lo - 2 || p.midi > hi + 2) { pen = false; continue; }
        if (pen) g.lineTo(toX(p.t), y(p.midi));
        else { g.moveTo(toX(p.t), y(p.midi)); pen = true; }
      }
      g.stroke();
    }

    if (sweep !== null) {
      g.strokeStyle = '#ECEEF1';
      g.lineWidth = 1;
      g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(sweep, top - 8); g.lineTo(sweep, bottom + 8); g.stroke();
      g.setLineDash([]);
    }
    if (run && run.phase === 'sing') lastSingStart = run.t0;
  }
  let lastSingStart = null;
  let lastKey = null;

  function drawOffsets() {
    const n = melody ? melody.length : 0;
    $('mOffsets').style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    $('mOffsets').innerHTML = Array.from({ length: n }, (_, k) => {
      if (scores[k] === undefined) return '<span class="dim">·</span>';
      if (scores[k] === null) return '<span class="dim">miss</span>';
      return `<span class="${Math.abs(scores[k]) > GOOD ? 'warn' : ''}">${fmt(scores[k])}</span>`;
    }).join('');
  }

  // ---------- controls ----------

  for (const [k, v] of Object.entries(SCALES)) $('mScale').add(new Option(v.name, k));
  for (const [k, v] of Object.entries(LEAPS)) $('mLeaps').add(new Option(v.name, k));
  $('mScale').value = opts.scale;
  $('mLength').value = opts.length;
  $('mLeaps').value = opts.leaps;
  $('mPlayEach').checked = opts.playEach;

  const bind = (id, key, num) => $(id).addEventListener('change', () => {
    opts[key] = num ? Number($(id).value) : $(id).value;
    save('m' + key[0].toUpperCase() + key.slice(1), opts[key]);
    lastSingStart = null;
    newMelody();
  });
  bind('mScale', 'scale');
  bind('mLength', 'length', true);
  bind('mLeaps', 'leaps');
  $('mPlayEach').addEventListener('change', () => {
    opts.playEach = $('mPlayEach').checked;
    save('mPlayEach', opts.playEach);
  });

  $('mPlay').addEventListener('click', () => (run ? stop(false) : start()));
  $('mNew').addEventListener('click', () => { lastSingStart = null; newMelody(); });
  window.addEventListener('resize', () => draw());

  return {
    leave: () => stop(false),
    // New melody when the key changed or on entering the mode with a new range.
    // rangeOnly (range moved after a session): keep the melody and its score.
    refresh: (rangeOnly = false) => {
      if (run) return;
      const [lo, hi] = state.range.comf;
      $('mRangeHint').textContent = `Kept inside your comfortable range, ${midiName(lo)}–${midiName(hi)}`;
      if (rangeOnly && melody) return;
      const key = `${state.tonic}:${lo}:${hi}`;
      if (key === lastKey && melody) { draw(); return; }
      lastKey = key;
      lastSingStart = null;
      newMelody();
    },
  };
}
