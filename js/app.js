import { startMic, stopMic } from './audio.js';
import { yin } from './yin.js';
import {
  hzToMidi, midiToHz, analyse, degreeOf, midiName, setRefA4, NOTE_NAMES, JUST_CENTS,
} from './tuning.js';
import { load, save, newSinger, getSingers, saveSingers, addSession, sessionsFor } from './store.js';
import { HeldNoteDetector, computeRange, DEFAULT_RANGE } from './range.js';
import { playNote } from './tone.js';
import { createGuided } from './guided.js';
import { createMelody } from './melody-ui.js';
import { createProgress } from './progress.js';
import { createSingAlong } from './singalong.js';

const RMS_GATE = 0.01;     // below this, treat as silence
const MEDIAN_OF = 5;       // readings in the smoothing median
const HISTORY_SEC = 60;    // graph keeps this much
const DIAL_DEG = 90;       // dial: 50 cents = 90 degrees
const TEST_STEP_SEC = 25;  // each range-test step
const BAR_LO = 36;         // range bar: C2
const BAR_HI = 84;         // range bar: C6

const VERSION = '5.2'; // shown in Settings; bump with each release

const $ = (id) => document.getElementById(id);

const state = {
  running: false,
  screen: 'main',
  mode: 'free',            // 'free' | 'guided' | 'melody' | 'song'
  view: 'needle',
  tonic: 0,
  windowSec: 10,
  target: 'both',          // 'both' | 'equal' | 'just'
  recent: [],              // raw MIDI values for the median
  history: [],             // { t, midi | null }
  current: null,           // { midi, hz } or null when silent
  wakeLock: null,
  singers: [],
  singer: null,
  range: { ...DEFAULT_RANGE, source: 'learning', count: 0 },
  session: null,           // { mode, startedAt, held: [] } while listening
  test: null,              // range test in progress
  toneUntil: 0,            // while the reference tone plays, don't count held notes
};

const detector = new HeldNoteDetector((midi) => {
  if (state.test) onTestHeld(midi);
  else if (state.session) state.session.held.push(midi);
});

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
  // The speaker tone is not the singer: keep it out of range learning
  detector.push(t, t < state.toneUntil ? null : midi);
}

// ---------- readout + needle ----------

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
  const vsJust = state.target === 'just' && a.justCents !== null;
  const shown = vsJust ? a.cents - a.justCents : a.cents;

  $('noteName').textContent = a.name;
  $('noteOct').textContent = a.octave;
  $('cents').textContent = formatCents(shown);
  $('hz').textContent = cur.hz.toFixed(1) + ' Hz';

  let label = a.degree ? `Degree ${a.degree} · ${a.solfege}` : 'Outside the key';
  if (a.justCents && state.target === 'both') label += ` · just ${formatCents(a.justCents)}`;
  if (vsJust && a.justCents) label += ' · vs just';
  $('degree').textContent = label;

  if (state.view === 'needle') {
    const clamp = (v) => Math.max(-50, Math.min(50, v));
    $('needle').setAttribute('transform', `rotate(${(clamp(shown) / 50) * DIAL_DEG} 179 179)`);
    const just = $('justMark');
    if (state.target === 'both' && a.justCents) {
      just.setAttribute('transform', `rotate(${(a.justCents / 50) * DIAL_DEG} 179 179)`);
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

  // Vertical range: fit the visible notes, at least one octave tall.
  // With nothing sung yet, show the singer's comfortable range.
  const voiced = pts.filter((p) => p.midi !== null).map((p) => p.midi);
  let lo, hi;
  if (voiced.length) {
    lo = Math.floor(Math.min(...voiced)) - 2;
    hi = Math.ceil(Math.max(...voiced)) + 2;
  } else {
    [lo, hi] = state.range.comf;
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

  for (let m = Math.ceil(lo); m <= Math.floor(hi); m++) {
    const deg = degreeOf(m, state.tonic);
    if (!deg) continue;
    g.strokeStyle = deg === 1 ? '#3A404A' : '#262A31';
    g.lineWidth = 1;
    g.setLineDash([]);
    g.beginPath(); g.moveTo(left, y(m)); g.lineTo(right, y(m)); g.stroke();

    g.fillStyle = '#9AA1AC';
    g.fillText(midiName(m), 4, y(m));

    const jc = JUST_CENTS[deg];
    if (state.target !== 'equal' && Math.abs(jc) >= 10) {
      g.strokeStyle = 'rgba(110,168,254,0.7)';
      g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(left, y(m + jc / 100)); g.lineTo(right, y(m + jc / 100)); g.stroke();
    }
  }
  g.setLineDash([]);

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
  if (state.screen === 'main' && state.mode === 'free') {
    drawReadout();
    if (state.view === 'graph') drawGraph();
  } else if (state.screen === 'test') {
    drawTest();
  }
  requestAnimationFrame(frame);
}

// ---------- listening ----------

async function requestWakeLock() {
  try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
}

async function listen() {
  try {
    await startMic(onFrame);
  } catch (err) {
    return err.name === 'NotAllowedError'
      ? 'Microphone permission was refused. Allow it in the browser settings.'
      : 'Could not start the microphone: ' + err.message;
  }
  state.running = true;
  state.history = [];
  state.recent = [];
  requestWakeLock();
  requestAnimationFrame(frame);
  return null;
}

async function unlisten() {
  state.running = false;
  state.current = null;
  detector.close();
  await stopMic();
  state.wakeLock?.release?.();
  state.wakeLock = null;
}

// Shared by every mode: mic on + a session that collects held notes
async function startListening(mode) {
  ensureNamed();
  const err = await listen();
  if (err) return err;
  state.session = { mode, startedAt: Date.now(), held: [] };
  return null;
}

// extra: { results } to store with the session, or null
async function stopListening(extra) {
  await unlisten(); // flushes the last held note into the session
  const s = state.session;
  state.session = null;
  if (s && (s.held.length || extra)) {
    try {
      await addSession({
        singer: state.singer.id, mode: s.mode, startedAt: s.startedAt, endedAt: Date.now(),
        held: s.held, ...(extra || {}),
      });
      await refreshRange();
    } catch {}
  }
}

async function start() {
  $('status').textContent = '';
  const err = await startListening('free');
  if (err) { $('status').textContent = err; return; }
  $('start').textContent = 'Stop';
  $('start').classList.add('running');
}

async function stop() {
  await stopListening(null);
  $('start').textContent = 'Start';
  $('start').classList.remove('running');
  drawReadout();
}

// Stop whatever is running, in any mode
async function stopEverything() {
  if (state.test) await cancelTest();
  if (state.mode === 'free' && state.running) await stop();
  await guided?.leave();
  await melody?.leave();
  await song?.leave();
}

const api = {
  state,
  $,
  startListening,
  stopListening,
  muteFor: (sec) => { state.toneUntil = Math.max(state.toneUntil, performance.now() / 1000 + sec); },
};
let guided = null;
let melody = null;
let song = null;
window.__sls = api; // handle for debugging in the browser console

async function setMode(mode) {
  if (mode === state.mode) return;
  await stopEverything();
  state.mode = mode;
  save('mode', mode);
  for (const m of ['free', 'guided', 'melody', 'song']) {
    const cap = m[0].toUpperCase() + m.slice(1);
    $('mode' + cap).setAttribute('aria-pressed', m === mode);
    $(m + 'Panel').hidden = m !== mode;
  }
  if (mode === 'guided') guided.refresh();
  if (mode === 'melody') melody.refresh();
  if (mode === 'song') song.refresh();
  if (mode === 'free' && state.view === 'graph') sizeCanvas();
}

// ---------- singers + range ----------

function ensureNamed() {
  if (load('named', false)) return;
  const name = (prompt('Your name (each singer keeps their own range)', state.singer.name) || '').trim();
  if (name) {
    state.singer.name = name;
    saveSingers(state.singers);
  }
  save('named', true);
  fillSingerSelect();
}

function persistSinger() {
  saveSingers(state.singers);
}

async function refreshRange() {
  let sessions = [];
  try { sessions = await sessionsFor(state.singer.id); } catch {}
  state.range = computeRange(state.singer, sessions);
  drawRangeCard();
  fillToneNotes();
  // rangeOnly: the learned range moved (e.g. after a session). Melody and Song
  // keep the current melody/song and its score; only a new pick re-fits them.
  guided?.refresh();
  melody?.refresh(true);
  if (state.mode === 'song') song?.refresh(true);
}

function selectSinger(id) {
  state.singer = state.singers.find((s) => s.id === id) || state.singers[0];
  save('singerId', state.singer.id);
  fillSingerSelect();
  refreshRange();
}

function fillSingerSelect() {
  const sel = $('singer');
  sel.innerHTML = '';
  state.singers.forEach((s) => sel.add(new Option(s.name, s.id)));
  sel.add(new Option('+ Add singer', '__add'));
  sel.value = state.singer.id;
}

function addSinger() {
  const name = (prompt('New singer name') || '').trim();
  if (!name) { $('singer').value = state.singer.id; return; }
  const s = newSinger(name);
  state.singers.push(s);
  persistSinger();
  selectSinger(s.id);
}

function drawRangeCard() {
  const r = state.range;
  const singer = state.singer;
  const manual = singer.rangeMode === 'manual';

  $('rangeAuto').setAttribute('aria-pressed', !manual);
  $('rangeManual').setAttribute('aria-pressed', manual);
  $('rangeFull').textContent = `${midiName(r.full[0])} – ${midiName(r.full[1])}`;
  $('rangeComf').textContent = `Comfortable: ${midiName(r.comf[0])} – ${midiName(r.comf[1])}`;

  const info = {
    manual: 'Set by hand. Learning carries on in the background.',
    test: 'From your range test. Sessions take over after 3 more.',
    sessions: `Learned from your last ${r.count} sessions. A note counts once you hold it steadily for 1 s.`,
    learning: r.count < 3
      ? `Still learning (${r.count} of 3 sessions). Showing a default range until then.`
      : 'Still learning: hold a few more notes steadily for 1 s each. Showing a default range until then.',
  };
  $('rangeInfo').textContent = info[r.source];

  $('manualFields').classList.toggle('disabled', !manual);
  $('manualLow').disabled = !manual;
  $('manualHigh').disabled = !manual;
  $('manualLow').value = manual ? singer.manual.low : r.full[0];
  $('manualHigh').value = manual ? singer.manual.high : r.full[1];

  drawRangeBar(r);
}

function drawRangeBar(r) {
  const X0 = 2, X1 = 328;
  const x = (m) => X0 + ((Math.max(BAR_LO, Math.min(BAR_HI, m)) - BAR_LO) / (BAR_HI - BAR_LO)) * (X1 - X0);
  let svg = `<rect x="${X0}" y="10" width="${X1 - X0}" height="16" rx="8" fill="#0E1013"/>`;
  svg += `<rect x="${x(r.full[0])}" y="10" width="${Math.max(16, x(r.full[1]) - x(r.full[0]))}" height="16" rx="8" fill="#3A404A"/>`;
  svg += `<rect x="${x(r.comf[0])}" y="10" width="${Math.max(16, x(r.comf[1]) - x(r.comf[0]))}" height="16" rx="8" fill="#F2A93B"/>`;
  for (let m = BAR_LO; m <= BAR_HI; m += 12) {
    const px = x(m);
    svg += `<line x1="${px}" y1="30" x2="${px}" y2="34" stroke="#5A616C"/>`;
    const anchor = m === BAR_LO ? 'start' : m === BAR_HI ? 'end' : 'middle';
    svg += `<text x="${px}" y="48" fill="#9AA1AC" font-size="11" text-anchor="${anchor}">${midiName(m)}</text>`;
  }
  $('rangeBar').innerHTML = svg;
}

function setRangeMode(mode) {
  const s = state.singer;
  if (mode === 'manual' && s.rangeMode !== 'manual') {
    // Start the override from what was learned
    s.manual = { low: state.range.full[0], high: state.range.full[1] };
  }
  s.rangeMode = mode;
  persistSinger();
  refreshRange();
}

function setManual() {
  let low = Number($('manualLow').value);
  let high = Number($('manualHigh').value);
  if (high - low < 5) high = low + 5; // keep at least a 4th
  state.singer.manual = { low, high };
  persistSinger();
  refreshRange();
}

// ---------- reference tone ----------

const SOLFEGE = ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti'];

// Notes of the current key inside the comfortable range; defaults to the lowest tonic
function fillToneNotes(keepSelection = true) {
  const sel = $('toneNote');
  const prev = keepSelection ? Number(sel.value) : NaN;
  sel.innerHTML = '';
  const [lo, hi] = state.range.comf;
  let firstTonic = null;
  for (let m = lo; m <= hi; m++) {
    const deg = degreeOf(m, state.tonic);
    if (!deg) continue;
    if (deg === 1 && firstTonic === null) firstTonic = m;
    sel.add(new Option(`${midiName(m)} · ${SOLFEGE[deg - 1]}`, m));
  }
  if ([...sel.options].some((o) => Number(o.value) === prev)) sel.value = prev;
  else if (firstTonic !== null) sel.value = firstTonic;
}

// ---------- range test ----------

const TEST_TEXT = {
  1: ['Step 1 of 2 · Lowest note', 'Slide down slowly and hold your lowest steady note for 2 seconds. Try it two or three times.'],
  2: ['Step 2 of 2 · Highest note', 'Now slide up and hold your highest steady note for 2 seconds. No straining: it should feel usable.'],
};

async function startTest() {
  if (state.running) await stop();
  state.test = { step: 1, low: null, high: null, stepStart: 0 };
  showScreen('test');
  $('testStatus').textContent = '';
  $('testLow').textContent = '–';
  $('testHigh').textContent = '–';
  const err = await listen();
  if (err) { $('testStatus').textContent = err; return; }
  beginStep(1);
}

function beginStep(step) {
  state.test.step = step;
  state.test.stepStart = performance.now() / 1000;
  $('testStep').textContent = TEST_TEXT[step][0];
  $('testInstr').textContent = TEST_TEXT[step][1];
  $('testNext').textContent = step === 1 ? 'Next' : 'Save range';
}

function onTestHeld(midi) {
  const t = state.test;
  if (t.step === 1 && (t.low === null || midi < t.low)) t.low = midi;
  if (t.step === 2 && (t.high === null || midi > t.high)) t.high = midi;
}

function drawTest() {
  const t = state.test;
  if (!t) return;
  $('testNote').textContent = state.current ? midiName(state.current.midi) : '–';
  $('testLow').textContent = t.low === null ? '–' : midiName(t.low);
  $('testHigh').textContent = t.high === null ? '–' : midiName(t.high);
  const elapsed = performance.now() / 1000 - t.stepStart;
  $('testBar').style.width = Math.min(100, (elapsed / TEST_STEP_SEC) * 100) + '%';
  if (elapsed >= TEST_STEP_SEC) nextTestStep();
}

async function nextTestStep() {
  const t = state.test;
  if (!t) return;
  detector.close(); // count a note still being held
  if (t.step === 1) { beginStep(2); return; }

  await unlisten();
  state.test = null;
  if (t.low === null || t.high === null || Math.round(t.high) - Math.round(t.low) < 5) {
    showScreen('settings');
    $('rangeInfo').textContent = 'The test needs a steady low note and a steady high note, at least a 4th apart. Try again.';
    return;
  }
  state.singer.test = { low: Math.round(t.low), high: Math.round(t.high), at: Date.now() };
  state.singer.rangeMode = 'auto';
  persistSinger();
  await refreshRange();
  showScreen('settings');
}

async function cancelTest() {
  state.test = null;
  if (state.running) await unlisten();
  showScreen('settings');
}

// ---------- screens + controls ----------

function showScreen(name) {
  state.screen = name;
  $('mainScreen').hidden = name !== 'main';
  $('settingsScreen').hidden = name !== 'settings';
  $('testScreen').hidden = name !== 'test';
  $('progressScreen').hidden = name !== 'progress';
  window.scrollTo(0, 0);
  if (name === 'settings') drawRangeCard();
  if (name === 'main') applyTarget();
}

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

function applyTarget() {
  $('legendJust').hidden = state.target !== 'both';
  $('legendJustGraph').hidden = state.target === 'equal';
  $('legendCenter').textContent = state.target === 'just' ? 'Just target' : 'Equal temp.';
}

function init() {
  for (let m = BAR_LO; m <= BAR_HI; m++) {
    $('manualLow').add(new Option(midiName(m), m));
    $('manualHigh').add(new Option(midiName(m), m));
  }

  // Singers
  state.singers = getSingers();
  if (!state.singers.length) {
    state.singers = [newSinger('Me')];
    saveSingers(state.singers);
  }
  selectSinger(load('singerId', state.singers[0].id));

  // Settings
  state.target = load('target', 'both');
  $('target').value = state.target;
  $('target').addEventListener('change', () => {
    state.target = $('target').value;
    save('target', state.target);
    applyTarget();
  });
  applyTarget();

  const ref = load('refA4', 440);
  setRefA4(ref);
  $('refPitch').value = ref;
  $('refPitch').addEventListener('change', () => {
    const v = Number($('refPitch').value);
    setRefA4(v);
    save('refA4', v);
  });

  $('manualLow').addEventListener('change', setManual);
  $('manualHigh').addEventListener('change', setManual);
  $('rangeAuto').addEventListener('click', () => setRangeMode('auto'));
  $('rangeManual').addEventListener('click', () => setRangeMode('manual'));

  $('singer').addEventListener('change', () => {
    const v = $('singer').value;
    if (v === '__add') addSinger();
    else selectSinger(v);
  });

  // Main screen
  state.tonic = load('tonic', 0);
  const keySels = [...document.querySelectorAll('.key-sel')];
  keySels.forEach((sel) => {
    NOTE_NAMES.forEach((n, i) => sel.add(new Option(sel.id === 'mKey' ? n : `${n} major`, i)));
    sel.value = state.tonic;
    sel.addEventListener('change', () => {
      state.tonic = Number(sel.value);
      save('tonic', state.tonic);
      keySels.forEach((other) => { other.value = state.tonic; });
      fillToneNotes(false);
      if (state.mode === 'guided') guided.refresh();
      if (state.mode === 'melody') melody.refresh();
    });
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
  $('playTone').addEventListener('click', () => {
    const sec = playNote(Number($('toneNote').value));
    state.toneUntil = performance.now() / 1000 + sec + 0.3;
  });

  // Navigation
  $('openSettings').addEventListener('click', async () => {
    await stopEverything();
    showScreen('settings');
  });
  $('settingsBack').addEventListener('click', () => showScreen('main'));
  $('retest').addEventListener('click', startTest);
  $('testNext').addEventListener('click', nextTestStep);
  $('testCancel').addEventListener('click', cancelTest);

  window.addEventListener('resize', () => state.view === 'graph' && sizeCanvas());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopEverything(); // saves sessions
  });

  guided = createGuided(api);
  melody = createMelody(api);
  song = createSingAlong(api);
  const progress = createProgress(api, async (drill) => {
    showScreen('main');
    await setMode('guided');
    guided.startDrill(drill);
  });
  $('openProgress').addEventListener('click', async () => {
    await stopEverything();
    showScreen('progress');
    progress.show();
  });
  $('progressBack').addEventListener('click', () => showScreen('main'));
  $('modeFree').addEventListener('click', () => setMode('free'));
  $('modeGuided').addEventListener('click', () => setMode('guided'));
  $('modeMelody').addEventListener('click', () => setMode('melody'));
  $('modeSong').addEventListener('click', () => setMode('song'));
  setMode(load('mode', 'free'));

  $('version').textContent = 'Version ' + VERSION;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

  if (!navigator.mediaDevices?.getUserMedia) {
    $('status').textContent = 'This browser has no microphone access. Use Chrome over https.';
    $('start').disabled = true;
  }
}

init();
