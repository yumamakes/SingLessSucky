// Sing-along mode: play a song (library or MIDI file) through headphones and
// draw the melody's notes and the singer's voice in one scrolling piano roll.

import { parseMidi, pickMelody, autoTranspose } from './midi.js';
import { librarySongs, librarySong, MIDIWORLD } from './library.js';
import { Player, INSTRUMENTS } from './synth.js';
import { getCtx, playClick } from './tone.js';
import { midiName } from './tuning.js';
import { load, save, saveMidi, listMidi, getMidi, deleteMidi } from './store.js';

const WINDOW_SEC = 18;     // real seconds across the roll
const NOW_AT = 0.4;        // now-line position across the roll
const GOOD = 25;           // cents counted as "on"
const MIN_NOTE = 0.15;     // shorter notes aren't scored
const CAL_CLICKS = 8;
const CAL_GAP = 0.6;

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const fmt = (c) => { const r = Math.round(c); return r === 0 ? '0¢' : (r > 0 ? '+' : '−') + Math.abs(r) + '¢'; };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createSingAlong(api) {
  const { state, $ } = api;
  const player = new Player();
  const opts = {
    source: load('sSource', 'lib:' + librarySongs()[0].id),
    instrument: load('sInstrument', 'piano'),
    tempo: load('sTempo', 1),
    transpose: load('sTranspose', 'auto'),
    hear: load('sHear', 'all'),
    output: load('sOutput', 'wired'),
  };
  let latencies = load('sLatency', {}); // output -> ms, from calibration
  let song = null;       // parsed song
  let melodyIdx = 0;
  let shift = 0;         // semitones actually applied
  let notes = [];        // all notes to play, transposed, sorted
  let melody = [];       // melody notes only, transposed
  let pos = 0;           // song position when not playing
  let run = null;        // { startPerf, scores: Map, session }
  let files = [];
  let rangeKey = '';

  // ---------- latency ----------

  function latencyMs() {
    if (latencies[opts.output] !== undefined) return latencies[opts.output];
    if (opts.output === 'bluetooth') return 200;
    const ctx = getCtx();
    return Math.round(((ctx.outputLatency || ctx.baseLatency || 0.01) * 1000)) + 20;
  }

  function showLatency() {
    const cal = latencies[opts.output] !== undefined;
    $('sLatency').textContent = `${latencyMs()} ms${cal ? '' : ' (est.)'}`;
    $('sStatus').textContent = opts.output === 'speaker'
      ? 'Use headphones if you can: music from the speaker leaks into the mic.' : '';
  }

  // ---------- songs ----------

  async function fillSongs() {
    try { files = await listMidi(state.singer.id); } catch { files = []; }
    const sel = $('sSong');
    sel.innerHTML = '';
    const lib = document.createElement('optgroup');
    lib.label = 'Library';
    librarySongs().forEach((s) => lib.appendChild(new Option(s.title, 'lib:' + s.id)));
    sel.appendChild(lib);
    if (files.length) {
      const mine = document.createElement('optgroup');
      mine.label = 'Your files';
      files.forEach((f) => mine.appendChild(new Option(f.name, 'file:' + f.id)));
      sel.appendChild(mine);
    }
    sel.appendChild(new Option('+ Add a song…', 'add'));
    if (![...sel.options].some((o) => o.value === opts.source)) opts.source = 'lib:' + librarySongs()[0].id;
    sel.value = opts.source;
  }

  async function loadSource(source) {
    stopPlayback();
    let next = null;
    try {
      if (source.startsWith('lib:')) next = librarySong(source.slice(4));
      else if (source.startsWith('file:')) {
        const f = await getMidi(Number(source.slice(5)));
        next = parseMidi(f.data, f.name);
      }
    } catch (e) {
      $('sStatus').textContent = 'Could not open that song: ' + e.message;
      return;
    }
    if (!next) return;
    song = next;
    opts.source = source;
    save('sSource', source);
    melodyIdx = pickMelody(song.parts);
    pos = 0;

    $('sTrack').innerHTML = '';
    song.parts.forEach((p, i) => $('sTrack').add(new Option(`${p.name} (${p.notes.length})`, i)));
    $('sTrack').value = melodyIdx;
    const single = song.parts.length === 1;
    $('sTrack').disabled = single;
    $('sHear').disabled = single;
    if (single) $('sHear').value = 'all';
    $('sRemove').hidden = !source.startsWith('file:');
    prepare();
  }

  // Transpose and flatten the song for playback and drawing
  function prepare() {
    rangeKey = state.range.comf.join(':');
    const mel = song.parts[melodyIdx].notes;
    const auto = autoTranspose(mel, state.range.comf);
    shift = opts.transpose === 'auto' ? auto : Number(opts.transpose);
    const autoOpt = $('sTranspose').options[0];
    autoOpt.textContent = `Auto (${auto > 0 ? '+' : auto < 0 ? '−' : ''}${Math.abs(auto)})`;

    notes = [];
    song.parts.forEach((p, i) => p.notes.forEach((n) => {
      notes.push({ midi: n.midi + shift, time: n.time, duration: n.duration, melody: i === melodyIdx });
    }));
    notes.sort((a, b) => a.time - b.time);
    melody = notes.filter((n) => n.melody);
    $('sDur').textContent = clock(song.duration / opts.tempo);
    $('sScore').textContent = '';
    draw();
  }

  // ---------- playback ----------

  async function play() {
    if (!song) return;
    if (!run) {
      const err = await api.startListening('song');
      if (err) { $('sStatus').textContent = err; return; }
      run = { scores: new Map(), startPerf: 0 };
    }
    if (pos >= song.duration) pos = 0;
    player.start({
      notes, from: pos, tempo: opts.tempo, instrument: opts.instrument, hear: opts.hear,
      duration: song.duration, onEnd: () => finish(),
    });
    run.startPerf = performance.now() / 1000;
    run.scoreFrom = pos;
    if (opts.output === 'speaker') api.muteFor((song.duration - pos) / opts.tempo + 1);
    setPlaying(true);
    requestAnimationFrame(loop);
  }

  function pause() {
    if (!player.playing) return;
    pos = player.songTime(performance.now() / 1000);
    player.stop();
    setPlaying(false);
    draw();
  }

  function stopPlayback() {
    player.stop();
    setPlaying(false);
  }

  async function finish() {
    if (player.playing) player.stop();
    setPlaying(false);
    pos = song ? song.duration : 0;
    await endSession();
    draw();
  }

  async function endSession() {
    if (!run) return;
    const r = run;
    run = null;
    const scored = melody.map((n, i) => ({ midi: n.midi, cents: r.scores.has(i) ? r.scores.get(i) : undefined }))
      .filter((n) => n.cents !== undefined);
    await api.stopListening(scored.length ? { results: { title: song.title, shift, notes: scored } } : null);
  }

  function setPlaying(on) {
    $('sPlay').textContent = on ? 'Pause' : pos > 0 && song && pos < song.duration ? 'Resume' : 'Play';
    $('sPlay').classList.toggle('running', on);
    ['sSong', 'sSound', 'sTrack', 'sTempo', 'sTranspose', 'sOutput', 'sCalibrate'].forEach((id) => { $(id).disabled = on; });
    if (!on && song && song.parts.length === 1) $('sTrack').disabled = true;
  }

  // ---------- voice vs song ----------

  const lat = () => latencyMs() / 1000;

  // Song time of a reading taken at performance time t
  const voiceSongTime = (t) => player.songTime(t - lat());

  function score() {
    const voiceNow = voiceSongTime(performance.now() / 1000);
    const readings = state.history.filter((p) => p.t >= run.startPerf && p.midi !== null);
    melody.forEach((n, i) => {
      if (run.scores.has(i) || n.duration < MIN_NOTE) return;
      if (n.time < run.scoreFrom) return; // started before this play/resume
      if (voiceNow < n.time + n.duration + 0.05) return;
      const a = n.time + 0.2 * n.duration;
      const b = n.time + 0.8 * n.duration;
      const xs = readings.filter((p) => { const s = voiceSongTime(p.t); return s >= a && s <= b; }).map((p) => p.midi);
      run.scores.set(i, xs.length >= 5 ? (median(xs) - n.midi) * 100 : null);
    });
    const vals = [...run.scores.values()];
    const sung = vals.filter((v) => v !== null);
    const on = sung.filter((v) => Math.abs(v) <= GOOD).length;
    $('sScore').textContent = vals.length ? `${on} of ${vals.length} notes within ±${GOOD}¢` : '';
  }

  function loop() {
    if (!player.playing) return;
    score();
    const now = performance.now() / 1000;
    const songNow = player.songTime(now);
    const voiceNow = voiceSongTime(now);
    const cur = melody.find((n) => n.time <= voiceNow && n.time + n.duration > voiceNow);
    const v = state.current;
    $('sNow').textContent = cur && v ? `${midiName(cur.midi)} ${fmt((v.midi - cur.midi) * 100)}` : cur ? midiName(cur.midi) : '';
    $('sPos').textContent = clock(Math.max(0, songNow) / opts.tempo);
    $('sProg').style.width = Math.min(100, (Math.max(0, songNow) / song.duration) * 100) + '%';
    draw(songNow);
    requestAnimationFrame(loop);
  }

  // ---------- drawing ----------

  const canvas = $('sRoll');
  const g = canvas.getContext('2d');

  function draw(songNow = pos) {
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
    if (!song || !melody.length) return;

    const span = WINDOW_SEC * opts.tempo; // song seconds across the roll
    const from = songNow - NOW_AT * span;
    const to = from + span;
    const lo = Math.min(...melody.map((n) => n.midi)) - 2;
    const hi = Math.max(...melody.map((n) => n.midi)) + 2;
    const left = 34, right = w - 6, top = 8, bottom = h - 8;
    const x = (s) => left + ((s - from) / span) * (right - left);
    const y = (m) => bottom - ((m - lo) / (hi - lo)) * (bottom - top);
    const laneH = (bottom - top) / (hi - lo);

    // Lanes: label the natural notes
    g.font = '10px ui-monospace, Menlo, monospace';
    g.textBaseline = 'middle';
    for (let m = Math.ceil(lo); m <= hi; m++) {
      const natural = [0, 2, 4, 5, 7, 9, 11].includes(((m % 12) + 12) % 12);
      if (!natural) continue;
      g.strokeStyle = m % 12 === 0 ? '#3A404A' : '#20242B';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(left, y(m)); g.lineTo(right, y(m)); g.stroke();
      if (laneH >= 6 || m % 12 === 0) { g.fillStyle = '#9AA1AC'; g.fillText(midiName(m), 2, y(m)); }
    }

    // Melody notes
    const bh = Math.max(6, Math.min(14, laneH * 0.8));
    for (const n of melody) {
      if (n.time + n.duration < from || n.time > to) continue;
      const x0 = Math.max(left, x(n.time));
      const x1 = Math.min(right, x(n.time + n.duration));
      if (x1 <= x0) continue;
      const active = n.time <= songNow && n.time + n.duration > songNow;
      if (active) {
        g.strokeStyle = '#F2A93B';
        g.lineWidth = 2;
        g.strokeRect(x0, y(n.midi) - bh / 2, x1 - x0, bh);
      } else {
        g.fillStyle = n.time + n.duration <= songNow ? '#2A2F37' : '#3A404A';
        g.fillRect(x0, y(n.midi) - bh / 2, Math.max(2, x1 - x0 - 1), bh);
      }
    }

    // Your voice, shifted by the output delay
    if (run && run.startPerf) {
      g.strokeStyle = '#F2A93B';
      g.lineWidth = 3;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.beginPath();
      let pen = false;
      for (const p of state.history) {
        if (p.t < run.startPerf) continue;
        const s = voiceSongTime(p.t);
        if (s < from || s > songNow || p.midi === null || p.midi < lo - 1 || p.midi > hi + 1) { pen = false; continue; }
        if (pen) g.lineTo(x(s), y(p.midi));
        else { g.moveTo(x(s), y(p.midi)); pen = true; }
      }
      g.stroke();
    }

    // Now-line
    g.strokeStyle = '#ECEEF1';
    g.lineWidth = 1;
    g.setLineDash([3, 3]);
    g.beginPath(); g.moveTo(x(songNow), top); g.lineTo(x(songNow), bottom); g.stroke();
    g.setLineDash([]);
  }

  // ---------- add a song ----------

  function showAdd(on) {
    $('sAdd').hidden = !on;
    $('sStage').hidden = on || !$('sCal').hidden;
  }

  async function addFile(file) {
    $('sAddStatus').textContent = 'Reading…';
    try {
      const data = await file.arrayBuffer();
      const name = file.name.replace(/\.(mid|midi)$/i, '');
      parseMidi(data, name); // check it before saving
      const id = await saveMidi({ singer: state.singer.id, name, data, addedAt: Date.now() });
      opts.source = 'file:' + id;
      await fillSongs();
      showAdd(false);
      $('sAddStatus').textContent = '';
      await loadSource(opts.source);
    } catch (e) {
      $('sAddStatus').textContent = 'Could not use that file: ' + e.message;
    }
  }

  // ---------- calibration ----------

  let cal = null;

  function showCal(on) {
    $('sCal').hidden = !on;
    $('sStage').hidden = on || !$('sAdd').hidden;
    if (on) {
      $('sCalText').innerHTML = `You'll hear ${CAL_CLICKS} clicks through your ${opts.output === 'speaker' ? 'speaker' : '<b>headphones</b>'}. Tap the big button exactly on each click.`;
      $('sTap').disabled = true;
      $('sCalStart').disabled = false;
    }
  }

  function startCal() {
    const ctx = getCtx();
    const ctxT0 = ctx.currentTime + 1;
    const perfT0 = performance.now() / 1000 + 1;
    cal = { clicks: [], taps: [] };
    for (let i = 0; i < CAL_CLICKS; i++) {
      playClick(i === 0, ctxT0 + i * CAL_GAP);
      cal.clicks.push(perfT0 + i * CAL_GAP);
    }
    $('sTap').disabled = false;
    $('sCalStart').disabled = true;
    $('sCalText').textContent = 'Tap on each click…';
    setTimeout(endCal, (1 + CAL_CLICKS * CAL_GAP + 0.6) * 1000);
  }

  function endCal() {
    if (!cal) return;
    const offsets = [];
    for (const tap of cal.taps) {
      const c = cal.clicks.reduce((a, b) => (Math.abs(b - tap) < Math.abs(a - tap) ? b : a));
      if (Math.abs(tap - c) < CAL_GAP / 2) offsets.push(tap - c);
    }
    cal = null;
    $('sTap').disabled = true;
    $('sCalStart').disabled = false;
    if (offsets.length < 5) {
      $('sCalText').textContent = `Only ${offsets.length} taps matched a click. Tap Start to try again.`;
      return;
    }
    const ms = Math.max(0, Math.min(500, Math.round(median(offsets) * 1000)));
    latencies = { ...latencies, [opts.output]: ms };
    save('sLatency', latencies);
    showLatency();
    $('sCalText').textContent = `Measured ${ms} ms for ${$('sOutput').selectedOptions[0].text}. Saved.`;
  }

  // ---------- controls ----------

  for (const [k, v] of Object.entries(INSTRUMENTS)) $('sSound').add(new Option(v, k));
  $('sTranspose').add(new Option('Auto', 'auto'));
  for (let s = -12; s <= 12; s++) $('sTranspose').add(new Option(s > 0 ? `+${s}` : s < 0 ? `−${-s}` : '0', String(s)));
  $('sSound').value = opts.instrument;
  $('sTempo').value = String(opts.tempo);
  $('sTranspose').value = String(opts.transpose);
  $('sHear').value = opts.hear;
  $('sOutput').value = opts.output;

  $('sLinks').innerHTML = MIDIWORLD.map(([song, artist, url]) =>
    `<a class="link-row" href="${url}" target="_blank" rel="noopener"><span>${esc(song)}</span><span class="muted">${esc(artist)}</span></a>`).join('');

  $('sSong').addEventListener('change', () => {
    const v = $('sSong').value;
    if (v === 'add') { showCal(false); showAdd(true); return; }
    showAdd(false);
    loadSource(v);
  });
  $('sFile').addEventListener('change', () => {
    const f = $('sFile').files[0];
    $('sFile').value = '';
    if (f) addFile(f);
  });
  $('sSound').addEventListener('change', () => { opts.instrument = $('sSound').value; save('sInstrument', opts.instrument); });
  $('sTrack').addEventListener('change', () => { melodyIdx = Number($('sTrack').value); prepare(); });
  $('sTempo').addEventListener('change', () => { opts.tempo = Number($('sTempo').value); save('sTempo', opts.tempo); prepare(); });
  $('sTranspose').addEventListener('change', () => {
    const v = $('sTranspose').value;
    opts.transpose = v === 'auto' ? 'auto' : Number(v);
    save('sTranspose', opts.transpose);
    prepare();
  });
  $('sHear').addEventListener('change', () => {
    opts.hear = $('sHear').value;
    save('sHear', opts.hear);
    if (player.playing) { pause(); play(); }
  });
  $('sOutput').addEventListener('change', () => { opts.output = $('sOutput').value; save('sOutput', opts.output); showLatency(); });
  $('sCalibrate').addEventListener('click', () => { showAdd(false); showCal($('sCal').hidden); });
  $('sCalStart').addEventListener('click', startCal);
  $('sCalDone').addEventListener('click', () => showCal(false));
  $('sTap').addEventListener('pointerdown', (e) => { e.preventDefault(); if (cal) cal.taps.push(performance.now() / 1000); });

  $('sPlay').addEventListener('click', () => (player.playing ? pause() : play()));
  $('sRestart').addEventListener('click', async () => {
    const was = player.playing;
    stopPlayback();
    await endSession();
    pos = 0;
    $('sScore').textContent = '';
    $('sPos').textContent = '0:00';
    $('sProg').style.width = '0%';
    if (was) play(); else { setPlaying(false); draw(); }
  });
  $('sRemove').addEventListener('click', async () => {
    if (!opts.source.startsWith('file:')) return;
    try { await deleteMidi(Number(opts.source.slice(5))); } catch {}
    opts.source = 'lib:' + librarySongs()[0].id;
    await fillSongs();
    loadSource(opts.source);
  });
  window.addEventListener('resize', () => draw(player.playing ? undefined : pos));

  let ready = false;

  return {
    leave: async () => {
      stopPlayback();
      showCal(false);
      await endSession();
    },
    // rangeOnly (range moved after a session): keep the song, shift and score
    refresh: async (rangeOnly = false) => {
      if (player.playing || (rangeOnly && song)) return;
      showLatency();
      if (!ready) {
        ready = true;
        await fillSongs();
        await loadSource(opts.source);
      } else if (song && rangeKey !== state.range.comf.join(':')) {
        prepare(); // the singer's range changed: re-fit the transpose
      }
    },
  };
}
