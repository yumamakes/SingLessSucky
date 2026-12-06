// Guided mode: play a note, the singer holds it within ±15¢ for 2 s, next note.
// Default drill: the major scale up, do to do, for 1, 3 or 5 reps.

import { playNote, stopAll } from './tone.js';
import { midiName, JUST_CENTS } from './tuning.js';
import { placeTonic } from './melody.js';
import { load, save } from './store.js';

const ZONE = 15;         // ± cents
const HOLD_SEC = 2.0;    // in the zone this long to pass
const GRACE_SEC = 0.15;  // a dropout shorter than this doesn't reset the hold
const REF_SEC = 1.2;     // let the reference ring this long, then listen
const TIMEOUT_SEC = 15;  // give up on a step after this
const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12];
const SOLFEGE = ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti', 'do'];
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

  // ---------- drill ----------

  function buildSteps() {
    const tonic = placeTonic(state.tonic, state.range.comf, 12);
    const steps = [];
    for (let r = 0; r < reps; r++) {
      MAJOR.forEach((off, i) => steps.push({ rep: r, index: i, midi: tonic + off, degree: (i % 7) + 1 }));
    }
    return steps;
  }

  function targetMidi(step) {
    return step.midi + (tuning === 'just' ? JUST_CENTS[step.degree] / 100 : 0);
  }

  // ---------- run ----------

  async function start() {
    const err = await api.startListening('guided');
    if (err) { $('gStatus').textContent = err; return; }
    run = { steps: buildSteps(), i: -1, results: [], phase: 'ref', phaseEnd: 0 };
    $('gSummary').hidden = true;
    $('gLive').hidden = false;
    $('gStatus').textContent = 'Headphones help: the reference note stays out of the mic.';
    setRunning(true);
    nextStep();
    requestAnimationFrame(loop);
  }

  async function stop(results) {
    if (!run) return;
    const r = run;
    run = null;
    stopAll();
    setRunning(false);
    await api.stopListening(results ? { results } : null);
    if (results) showSummary(r);
    else $('gStatus').textContent = '';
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
    const step = run.steps[run.i];
    playNote(step.midi);
    api.muteFor(REF_SEC + 0.3);
    run.phase = 'ref';
    run.phaseEnd = performance.now() / 1000 + REF_SEC;
  }

  function nextStep() {
    run.i++;
    if (run.i >= run.steps.length) {
      stop(run.results.map((r) => ({ midi: r.midi, degree: r.degree, passed: r.passed, cents: r.cents })));
      return;
    }
    run.zoneStart = null;
    run.lastIn = null;
    run.inZone = [];
    drawDots();
    playRef();
  }

  function record(passed) {
    const step = run.steps[run.i];
    // Offset from equal temperament, from the readings that passed
    const cents = passed ? (median(run.inZone) - step.midi) * 100 : null;
    run.results.push({ ...step, passed, cents });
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

    let err = null;
    if (run.phase === 'listen') {
      const cur = state.current;
      err = cur ? (cur.midi - targetMidi(step)) * 100 : null;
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
      if (held >= HOLD_SEC) { record(true); return requestAnimationFrame(loop); }
      if (now - run.listenStart > TIMEOUT_SEC) { record(false); return requestAnimationFrame(loop); }
    } else {
      drawLive(step, null, 0);
    }
    requestAnimationFrame(loop);
  }

  // ---------- drawing ----------

  function drawDots() {
    const rep = run.steps[run.i].rep;
    $('gRep').textContent = `Major scale · rep ${rep + 1} of ${reps}`;
    const cells = MAJOR.map((_, i) => {
      const done = run.results.find((r) => r.rep === rep && r.index === i);
      const current = i === run.steps[run.i].index;
      let mark = '';
      if (done) mark = done.passed ? fmt(done.cents) : 'miss';
      else if (current) mark = 'now';
      const cls = current ? 'dot current' : done ? (done.passed ? 'dot done' : 'dot missed') : 'dot';
      return `<div class="${cls}"><div class="bar"></div><div class="lbl">${SOLFEGE[i]}</div><div class="val">${mark}</div></div>`;
    });
    $('gDots').innerHTML = cells.join('');
  }

  function drawLive(step, err, held) {
    $('gNote').textContent = midiName(step.midi);
    $('gSolfege').textContent = run.phase === 'ref' ? 'Listen' : `Sing · ${SOLFEGE[step.index]}`;
    const just = tuning === 'just' ? JUST_CENTS[step.degree] : 0;
    $('gTargetLbl').textContent = tuning === 'just' && just ? `just target ${fmt(just)}` : 'target';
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
    $('gHoldBar').style.width = Math.min(100, (held / HOLD_SEC) * 100) + '%';
    $('gHoldTxt').textContent = `${held.toFixed(1)} / ${HOLD_SEC.toFixed(1)} s`;
  }

  function showSummary(r) {
    $('gLive').hidden = true;
    const passed = r.results.filter((x) => x.passed);
    const byIndex = MAJOR.map((_, i) => {
      const xs = passed.filter((x) => x.index === i).map((x) => x.cents);
      const avg = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
      const just = JUST_CENTS[(i % 7) + 1];
      return `<div class="sum-row"><span>${SOLFEGE[i]}</span><span class="${avg !== null && Math.abs(avg) > 10 ? 'warn' : ''}">${avg === null ? '–' : fmt(avg)}</span><span class="muted">${just ? 'just ' + fmt(just) : ''}</span></div>`;
    });
    $('gSummary').innerHTML =
      `<h2>${passed.length} of ${r.results.length} notes held</h2>` +
      `<p class="muted">Average offset from equal temperament, per note</p>` +
      byIndex.join('');
    $('gSummary').hidden = false;
    $('gStatus').textContent = 'Saved. Tap Start for another round.';
  }

  // ---------- controls ----------

  function setTuning(t) {
    tuning = t;
    save('guidedTuning', t);
    $('gEqual').setAttribute('aria-pressed', t === 'equal');
    $('gJust').setAttribute('aria-pressed', t === 'just');
    $('gCenter').setAttribute('stroke', t === 'just' ? '#6EA8FE' : '#ECEEF1');
  }

  $('gStart').addEventListener('click', () => (run ? stop(null) : start()));
  $('gReplay').addEventListener('click', () => run && playRef());
  $('gSkip').addEventListener('click', () => run && record(false));
  $('gEqual').addEventListener('click', () => setTuning('equal'));
  $('gJust').addEventListener('click', () => setTuning('just'));
  $('gReps').value = reps;
  $('gReps').addEventListener('change', () => { reps = Number($('gReps').value); save('guidedReps', reps); });
  setTuning(tuning);
  setRunning(false);

  return {
    leave: () => stop(null),
    refresh: () => {
      if (run) return;
      const tonic = placeTonic(state.tonic, state.range.comf, 12);
      $('gNote').textContent = midiName(tonic);
      $('gSolfege').textContent = `Starts on do · ${midiName(tonic)} to ${midiName(tonic + 12)}`;
    },
  };
}
