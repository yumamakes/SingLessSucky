// Synthesised instruments and a look-ahead scheduler for playing songs.
// No samples: Guitar is the plucked string from tone.js, the rest are oscillators.

import { getCtx, pluck } from './tone.js';
import { midiToHz } from './tuning.js';

export const INSTRUMENTS = { piano: 'Piano', strings: 'Strings', flute: 'Flute', guitar: 'Guitar' };

const LOOKAHEAD = 0.4;   // seconds scheduled ahead
const TICK_MS = 50;
const MELODY_LEVEL = 0.22;
const BACKING_LEVEL = 0.11;
const pluckCache = new Map();

function osc(ctx, type, freq, t, stopAt, dest, amp = 1) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = amp;
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(stopAt);
  return o;
}

// One note. t and dur are in AudioContext seconds.
function voice(ctx, inst, midi, t, dur, level, out) {
  const f = midiToHz(midi);
  const env = ctx.createGain();
  env.connect(out);
  const g = env.gain;
  const end = t + dur;

  if (inst === 'piano') {
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(level, t + 0.005);
    g.setTargetAtTime(level * 0.35, t + 0.005, 0.3);
    g.setTargetAtTime(0, end, 0.08);
    const stop = end + 0.6;
    osc(ctx, 'triangle', f, t, stop, env);
    osc(ctx, 'sine', 2 * f, t, stop, env, 0.25);
    osc(ctx, 'sine', 3 * f, t, stop, env, 0.08);
  } else if (inst === 'strings') {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    lp.connect(env);
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(level * 0.8, t + 0.12);
    g.setTargetAtTime(0, end, 0.12);
    const stop = end + 0.8;
    osc(ctx, 'sawtooth', f * Math.pow(2, 7 / 1200), t, stop, lp, 0.5);
    osc(ctx, 'sawtooth', f * Math.pow(2, -7 / 1200), t, stop, lp, 0.5);
  } else if (inst === 'flute') {
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(level, t + 0.06);
    g.setTargetAtTime(0, end, 0.06);
    const stop = end + 0.5;
    const a = osc(ctx, 'sine', f, t, stop, env);
    const b = osc(ctx, 'sine', 2 * f, t, stop, env, 0.12);
    // Gentle vibrato after the attack (about ±7 cents at 5 Hz)
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(f * 0.004, t + 0.35);
    lfo.connect(depth);
    depth.connect(a.frequency);
    lfo.start(t);
    lfo.stop(stop);
  } else { // guitar
    const key = ctx.sampleRate + ':' + f.toFixed(3);
    let note = pluckCache.get(key);
    if (!note) {
      const { samples, rate } = pluck(ctx.sampleRate, f);
      const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      note = { buffer, rate };
      pluckCache.set(key, note);
    }
    const src = ctx.createBufferSource();
    src.buffer = note.buffer;
    src.playbackRate.value = note.rate;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3200;
    src.connect(lp).connect(env);
    g.setValueAtTime(level * 1.6, t);
    g.setTargetAtTime(0, end, 0.1);
    src.start(t);
    src.stop(end + 0.6);
  }
}

// Plays a list of notes from song position `from` (seconds) at `tempo` (1 = 100 %).
// notes: [{ midi, time, duration, melody }] sorted by time, already transposed.
export class Player {
  constructor() {
    this.timer = null;
    this.master = null;
  }

  start({ notes, from = 0, tempo = 1, instrument = 'piano', hear = 'all', duration, onEnd }) {
    this.stop();
    const ctx = getCtx();
    this.ctx = ctx;
    this.notes = notes;
    this.from = from;
    this.tempo = tempo;
    this.instrument = instrument;
    this.hear = hear;
    this.duration = duration;
    this.onEnd = onEnd;
    // Same instant on both clocks, so song time can be read from performance.now()
    this.ctxT0 = ctx.currentTime + 0.25;
    this.perfT0 = performance.now() / 1000 + 0.25;
    this.idx = notes.findIndex((n) => n.time >= from);
    if (this.idx < 0) this.idx = notes.length;

    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(comp);
    this.master._comp = comp;

    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  // Song position (seconds) at a performance.now()/1000 time
  songTime(perfSec) {
    return this.from + (perfSec - this.perfT0) * this.tempo;
  }

  realTime(songSec) {
    return this.ctxT0 + (songSec - this.from) / this.tempo;
  }

  tick() {
    const horizon = this.ctx.currentTime + LOOKAHEAD;
    while (this.idx < this.notes.length && this.realTime(this.notes[this.idx].time) <= horizon) {
      const n = this.notes[this.idx++];
      const audible = this.hear === 'all' || (this.hear === 'melody') === n.melody;
      if (!audible) continue;
      const t = Math.max(this.ctx.currentTime, this.realTime(n.time));
      voice(this.ctx, this.instrument, n.midi, t, n.duration / this.tempo,
        n.melody ? MELODY_LEVEL : BACKING_LEVEL, this.master);
    }
    if (this.songTime(performance.now() / 1000) > this.duration + 0.5) {
      const cb = this.onEnd;
      this.stop();
      if (cb) cb();
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.master) {
      const m = this.master;
      const t = this.ctx.currentTime;
      m.gain.cancelScheduledValues(t);
      m.gain.setValueAtTime(m.gain.value, t);
      m.gain.linearRampToValueAtTime(0, t + 0.08);
      setTimeout(() => { m.disconnect(); m._comp.disconnect(); }, 300);
      this.master = null;
    }
  }

  get playing() {
    return this.timer !== null;
  }
}
