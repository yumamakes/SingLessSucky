import { startMic, stopMic } from './audio.js';
import { yin } from './yin.js';
import { hzToMidi, midiToHz, analyse, degreeOf, NOTE_NAMES, JUST_CENTS } from './tuning.js';

const RMS_GATE = 0.01;     // below this, treat as silence
const MEDIAN_OF = 5;       // readings in the smoothing median
const HISTORY_SEC = 60;    // graph keeps this much
const DEGREES_SPAN = 90;   // dial: 50 cents = 90 degrees

const $ = (id) => document.getElementById(id);

const state = {
  running: false,
  view: 'needle',
  tonic: 0,
  windowSec: 10,
  recent: [],      // raw MIDI values for the median
  history: [],     // { t, midi | null }
  current: null,   // { midi, hz } or null when silent
  wakeLock: null,
};

// ---------- settings ----------

function load(key, fallback) {
  try {
    const v = localStorage.getItem('sls.' + key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try { localStorage.setItem('sls.' + key, JSON.stringify(value)); } catch {}
}

// ---------- audio -> readings ----------

function rms(x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function onFrame(samples, sampleRate) {
  const t = performance.now() / 1000;
  let midi = null;

  if (rms(samples) >= RMS_GATE) {
    const hz = yin(samples, sampleRate);
    if (hz > 0) {
      state.recent.push(hzToMidi(hz));
      if (state.recent.length > MEDIAN_OF) state.recent.shift();
      midi = median(state.recent);
    }
  }
  if (midi === null) state.recent = [];

  state.current = midi === null ? null : { midi, hz: midiToHz(midi) };
  state.history.push({ t, midi });
  while (state.history.length && state.history[0].t < t - HISTORY_SEC) state.history.shift();
}

// ---------- readout + needle ----------

const SOLFEGE_LABEL = (a) => (a.degree ? `Degree ${a.degree} · ${a.solfege}` : 'Outside the key');

function formatCents(c) {
  const r = Math.round(c);
  if (r === 0) return '0¢';
  return (r > 0 ? '+' : '−') + Math.abs(r) + '¢';
}

function drawReadout() {
  const cur = state.current;
  $('readout').classList.toggle('idle', !cur);
  if (!cur) return; // keep the last note on screen, dimmed

  const a = analyse(cur.midi, state.tonic);
  $('noteName').textContent = a.name;
  $('noteOct').textContent = a.octave;
  $('cents').textContent = formatCents(a.cents);
  $('hz').textContent = cur.hz.toFixed(1) + ' Hz';

  let label = SOLFEGE_LABEL(a);
  if (a.justCents) label += ` · just ${formatCents(a.justCents)}`;
  $('degree').textContent = label;

  if (state.view === 'needle') {
    const clamp = (v) => Math.max(-50, Math.min(50, v));
    $('needle').setAttribute('transform', `rotate(${(clamp(a.cents) / 50) * DEGREES_SPAN} 179 179)`);
    const just = $('justMark');
    if (a.justCents) {
      just.setAttribute('transform', `rotate(${(a.justCents / 50) * DEGREES_SPAN} 179 179)`);
      just.setAttribute('visibility', 'visible');
    } else {
      just.setAttribute('visibility', 'hidden');
    }
  }
}

// ---------- graph ----------

const canvas = $('graph');
const g = canvas.getContext('2d');

function sizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawGraph() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * (window.devicePixelRatio || 1))) sizeCanvas();

  const now = performance.now() / 1000;
  const from = now - state.windowSec;
  const pts = state.history.filter((p) => p.t >= from);

  // Vertical range: fit the visible notes, at least one octave tall
  const voiced = pts.filter((p) => p.midi !== null).map((p) => p.midi);
  let lo, hi;
  if (voiced.length) {
    lo = Math.floor(Math.min(...voiced)) - 2;
    hi = Math.ceil(Math.max(...voiced)) + 2;
  } else {
    lo = 51; hi = 63;
  }
  if (hi - lo < 12) {
    const pad = (12 - (hi - lo)) / 2;
    lo = Math.floor(lo - pad);
    hi = Math.ceil(hi + pad);
  }

  const left = 34, right = w - 8, top = 10, bottom = h - 10;
  const x = (t) => left + ((t - from) / state.windowSec) * (right - left);
  const y = (m) => bottom - ((m - lo) / (hi - lo)) * (bottom - top);

  g.clearRect(0, 0, w, h);
  g.font = '11px ui-monospace, Menlo, monospace';
  g.textBaseline = 'middle';

  // Lanes for notes in the key, plus just targets for degrees 3, 6, 7
  for (let m = Math.ceil(lo); m <= Math.floor(hi); m++) {
    const deg = degreeOf(m, state.tonic);
    if (!deg) continue;
    g.strokeStyle = deg === 1 ? '#3A404A' : '#262A31';
    g.lineWidth = 1;
    g.setLineDash([]);
    g.beginPath(); g.moveTo(left, y(m)); g.lineTo(right, y(m)); g.stroke();

    g.fillStyle = '#9AA1AC';
    g.fillText(NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1), 4, y(m));

    const jc = JUST_CENTS[deg];
    if (Math.abs(jc) >= 10) {
      g.strokeStyle = 'rgba(110,168,254,0.7)';
      g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(left, y(m + jc / 100)); g.lineTo(right, y(m + jc / 100)); g.stroke();
    }
  }
  g.setLineDash([]);

  // Your pitch line, broken at silences
  g.strokeStyle = '#F2A93B';
  g.lineWidth = 3;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.beginPath();
  let pen = false;
  for (const p of pts) {
    if (p.midi === null) { pen = false; continue; }
    if (pen) g.lineTo(x(p.t), y(p.midi));
    else { g.moveTo(x(p.t), y(p.midi)); pen = true; }
  }
  g.stroke();

  const last = pts[pts.length - 1];
  if (last && last.midi !== null) {
    g.fillStyle = '#F2A93B';
    g.beginPath(); g.arc(x(last.t), y(last.midi), 5, 0, Math.PI * 2); g.fill();
  }
}

// ---------- loop ----------

function frame() {
  if (!state.running) return;
  drawReadout();
  if (state.view === 'graph') drawGraph();
  requestAnimationFrame(frame);
}

// ---------- controls ----------

function setView(view) {
  state.view = view;
  save('view', view);
  $('viewNeedle').setAttribute('aria-pressed', view === 'needle');
  $('viewGraph').setAttribute('aria-pressed', view === 'graph');
  $('needleView').hidden = view !== 'needle';
  $('graphView').hidden = view !== 'graph';
  $('windowField').hidden = view !== 'graph';
  if (view === 'graph') { sizeCanvas(); drawGraph(); }
}

async function requestWakeLock() {
  try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
}

async function start() {
  $('status').textContent = '';
  try {
    await startMic(onFrame);
  } catch (err) {
    $('status').textContent = err.name === 'NotAllowedError'
      ? 'Microphone permission was refused. Allow it in the browser settings.'
      : 'Could not start the microphone: ' + err.message;
    return;
  }
  state.running = true;
  state.history = [];
  $('start').textContent = 'Stop';
  $('start').classList.add('running');
  requestWakeLock();
  requestAnimationFrame(frame);
}

async function stop() {
  state.running = false;
  state.current = null;
  await stopMic();
  state.wakeLock?.release?.();
  state.wakeLock = null;
  $('start').textContent = 'Start';
  $('start').classList.remove('running');
  drawReadout();
}

function init() {
  const keySel = $('key');
  NOTE_NAMES.forEach((n, i) => keySel.add(new Option(`${n} major`, i)));
  state.tonic = load('tonic', 0);
  keySel.value = state.tonic;
  keySel.addEventListener('change', () => {
    state.tonic = Number(keySel.value);
    save('tonic', state.tonic);
  });

  const winSel = $('window');
  state.windowSec = load('windowSec', 10);
  winSel.value = state.windowSec;
  winSel.addEventListener('change', () => {
    state.windowSec = Number(winSel.value);
    save('windowSec', state.windowSec);
  });

  $('viewNeedle').addEventListener('click', () => setView('needle'));
  $('viewGraph').addEventListener('click', () => setView('graph'));
  setView(load('view', 'needle'));

  $('start').addEventListener('click', () => (state.running ? stop() : start()));

  window.addEventListener('resize', () => state.view === 'graph' && sizeCanvas());
  document.addEventListener('visibilitychange', () => {
    if (state.running && document.visibilityState === 'visible') requestWakeLock();
  });

  if (!navigator.mediaDevices?.getUserMedia) {
    $('status').textContent = 'This browser has no microphone access. Use Chrome over https.';
    $('start').disabled = true;
  }
}

init();
