// Guided mode: play a note, the singer holds it within ±15¢ for its hold time,
// next note. Runs the default major-scale exercise or any drill from drills.js.

import { playNote, stopAll, startDrone, stopDrone } from './tone.js';
import { midiName } from './tuning.js';
import { placeTonic } from './melody.js';
import { scaleDrill } from './drills.js';
import { JUST_REL } from './diagnosis.js';
import { load, save } from './store.js';

const ZONE = 15;          // ± cents
const HOLD_SEC = 2.0;     // default hold to pass
const GRACE_SEC = 0.15;   // a dropout shorter than this doesn't reset the hold
const REF_SEC = 1.2;      // let the reference ring this long, then listen
const TIMEOUT_SEC = 15;   // give up on a step after this
const TRACE_MAX = 400;    // readings kept per note (8 s)
const METER_X = (c) => 179 + Math.max(-50, Math.min(50, c)) * 3.26; // −50..+50¢ → 16..342

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function fmt(c) {
  const r = Math.round(c);
  return r === 0 ? '0¢' : (r > 0 ? '+' : '−') + Math.abs(r) + '¢';
}

export function createGuided(api) {
  const { state, $ } = api;
  let run = null;
  let tuning = load('guidedTuning', 'equal'); // 'equal' | 'just'
  let reps = load('guidedReps', 3);

  const holdOf = (step) => step.holdSec ?? HOLD_SEC;
  const targetMidi = (step) => step.midi + (tuning === 'just' ? JUST_REL[step.rel] / 100 : 0);

  // ---------- run ----------

  async function start(drill) {
    drill = drill || scaleDrill(state.tonic, state.range.comf, reps);
    const err = await api.startListening('guided');
    if (err) { $('gStatus').textContent = err; return; }
    run = { drill, steps: drill.steps, i: -1, results: [], phase: 'ref', phaseEnd: 0 };
    $('gSummary').hidden = true;
    $('gLive').hidden = false;
    $('gStatus').textContent = drill.instruction || 'Headphones help: the reference note stays out of the mic.';
    if (drill.drone !== null && drill.drone !== undefined) startDrone(drill.drone);
    setRunning(true);
    nextStep();
    requestAnimationFrame(loop);
  }

  async function stop(finished) {
    if (!run) return;
    const r = run;
    run = null;
    stopAll();
    stopDrone();
    setRunning(false);
    if (finished) {
      await api.stopListening({ results: r.results, tonic: state.tonic, tuning, drill: r.drill.name });
      showSummary(r);
    } else {
      await api.stopListening(null);
      $('gStatus').textContent = '';
    }
  }

  function setRunning(on) {
    $('gStart').textContent = on ? 'Stop' : 'Start';
    $('gStart').classList.toggle('running', on);
    $('gReplay').disabled = !on;
    $('gSkip').disabled = !on;
    $('gKey').disabled = on;
    $('gReps').disabled = on;
  }

  function playRef() {
    playNote(run.steps[run.i].midi);
    api.muteFor(REF_SEC + 0.3);
    run.phase = 'ref';
    run.phaseEnd = performance.now() / 1000 + REF_SEC;
  }

  function nextStep() {
    run.i++;
    if (run.i >= run.steps.length) { stop(true); return; }
    run.zoneStart = null;
    run.lastIn = null;
    run.inZone = [];
    run.trace = [];
    drawDots();
    playRef();
  }

  function record(passed) {
    const step = run.steps[run.i];
    // Offset from equal temperament: from the readings that passed, or for a
    // missed note from what was actually sung after its onset (if enough of it)
    let cents = null;
    if (passed) cents = (median(run.inZone) - step.midi) * 100;
    else if (run.trace.length >= 25) {
      const t0 = run.trace[0][0];
      const held = run.trace.filter(([t, c]) => t >= t0 + 300 && Math.abs(c) <= 100).map(([, c]) => c);
      if (held.length >= 25) cents = median(held);
    }
    run.results.push({
      midi: step.midi, rel: step.rel, label: step.label, rep: step.rep, index: step.index,
      passed, cents, trace: run.trace,
    });
    nextStep();
  }

  function loop() {
    if (!run) return;
    const now = performance.now() / 1000;
    const step = run.steps[run.i];

    if (run.phase === 'ref' && now >= run.phaseEnd) {
      stopAll(0.2);
      run.phase = 'listen';
      run.listenStart = now;
    }

    if (run.phase === 'listen') {
      const cur = state.current;
      const err = cur ? (cur.midi - targetMidi(step)) * 100 : null;
      if (cur && run.trace.length < TRACE_MAX) {
        run.trace.push([Math.round((now - run.listenStart) * 1000), Math.round((cur.midi - step.midi) * 1000) / 10]);
      }
      if (err !== null && Math.abs(err) <= ZONE) {
        if (run.zoneStart === null) run.zoneStart = now;
        run.lastIn = now;
        run.inZone.push(cur.midi);
      } else if (run.lastIn === null || now - run.lastIn > GRACE_SEC) {
        run.zoneStart = null;
        run.inZone = [];
      }
      const held = run.zoneStart === null ? 0 : now - run.zoneStart;
      drawLive(step, err, held);
      if (held >= holdOf(step)) record(true);
      else if (now - run.listenStart > TIMEOUT_SEC) record(false);
    } else {
      drawLive(step, null, 0);
    }
    requestAnimationFrame(loop);
  }

  // ---------- drawing ----------

  function drawDots() {
    const step = run.steps[run.i];
    const n = run.steps.length;
    const chunk = Math.floor(run.i / 8);
    const from = chunk * 8;
    const to = Math.min(n, from + 8);
    $('gRep').textContent = run.drill.reps
      ? `${run.drill.name} · rep ${step.rep + 1} of ${run.drill.reps}`
      : `${run.drill.name} · ${run.i + 1} of ${n}`;
    const cells = [];
    for (let k = from; k < to; k++) {
      const done = run.results[k];
      const current = k === run.i;
      let mark = '';
      if (done) mark = done.passed ? fmt(done.cents) : 'miss';
      else if (current) mark = 'now';
      const cls = current ? 'dot current' : done ? (done.passed ? 'dot done' : 'dot missed') : 'dot';
      cells.push(`<div class="${cls}"><div class="bar"></div><div class="lbl">${run.steps[k].label}</div><div class="val">${mark}</div></div>`);
    }
    $('gDots').innerHTML = cells.join('');
  }

  function drawLive(step, err, held) {
    $('gNote').textContent = midiName(step.midi);
    $('gSolfege').textContent = run.phase === 'ref' ? 'Listen' : `Sing · ${step.label}`;
    const just = tuning === 'just' ? JUST_REL[step.rel] : 0;
    $('gTargetLbl').textContent = just ? `just target ${fmt(just)}` : 'target';
    const marker = $('gMarker');
    if (err === null) {
      marker.setAttribute('visibility', 'hidden');
      $('gCents').textContent = run.phase === 'ref' ? '' : '–';
    } else {
      marker.setAttribute('visibility', 'visible');
      marker.setAttribute('x', METER_X(err) - 4);
      $('gCents').textContent = fmt(err);
      $('gCents').classList.toggle('in', Math.abs(err) <= ZONE);
    }
    const need = holdOf(step);
    $('gHoldBar').style.width = Math.min(100, (held / need) * 100) + '%';
    $('gHoldTxt').textContent = `${held.toFixed(1)} / ${need.toFixed(1)} s`;
  }

  function showSummary(r) {
    $('gLive').hidden = true;
    const passed = r.results.filter((x) => x.passed);
    // One row per note name, in the order first sung
    const rels = [...new Set(r.results.map((x) => x.rel))];
    const rows = rels.map((rel) => {
      const xs = r.results.filter((x) => x.rel === rel && x.cents !== null).map((x) => x.cents);
      const avg = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
      const label = r.results.find((x) => x.rel === rel).label;
      const just = JUST_REL[rel];
      return `<div class="sum-row"><span>${label}</span><span class="${avg !== null && Math.abs(avg) > 10 ? 'warn' : ''}">${avg === null ? '–' : fmt(avg)}</span><span class="muted">${just ? 'just ' + fmt(just) : ''}</span></div>`;
    });
    $('gSummary').innerHTML =
      `<h2>${r.drill.name}: ${passed.length} of ${r.results.length} notes held</h2>` +
      `<p class="muted">Average offset from equal temperament, per note</p>` +
      rows.join('');
    $('gSummary').hidden = false;
    $('gStatus').textContent = 'Saved. Tap Start for the scale, or open Progress for your diagnosis.';
  }

  // ---------- controls ----------

  function setTuning(t) {
    tuning = t;
    save('guidedTuning', t);
    $('gEqual').setAttribute('aria-pressed', t === 'equal');
    $('gJust').setAttribute('aria-pressed', t === 'just');
    $('gCenter').setAttribute('stroke', t === 'just' ? '#6EA8FE' : '#ECEEF1');
  }

  $('gStart').addEventListener('click', () => (run ? stop(false) : start()));
  $('gReplay').addEventListener('click', () => run && playRef());
  $('gSkip').addEventListener('click', () => run && record(false));
  $('gEqual').addEventListener('click', () => setTuning('equal'));
  $('gJust').addEventListener('click', () => setTuning('just'));
  $('gReps').value = reps;
  $('gReps').addEventListener('change', () => { reps = Number($('gReps').value); save('guidedReps', reps); });
  setTuning(tuning);
  setRunning(false);

  return {
    leave: () => stop(false),
    startDrill: (drill) => start(drill),
    refresh: () => {
      if (run) return;
      const tonic = placeTonic(state.tonic, state.range.comf, 12);
      $('gNote').textContent = midiName(tonic);
      $('gSolfege').textContent = `Starts on do · ${midiName(tonic)} to ${midiName(tonic + 12)}`;
    },
  };
}
