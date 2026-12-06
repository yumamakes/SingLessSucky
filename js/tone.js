// Reference note as a plucked guitar-like string (Karplus–Strong synthesis).
// No samples: each note is generated once and cached.

import { midiToHz } from './tuning.js';

const RING_SEC = 6;       // buffer length
const DECAY_SEC = 6;      // time for the fundamental to fall by 40 dB
const LEVEL = 0.5;
const BODY_HZ = 3200;     // gentle low-pass, like a guitar body

let ctx = null;
const cache = new Map(); // key: sampleRate:hz -> { buffer, rate }
const active = new Set(); // ringing notes: { src, gain }

// Pure generator, exported for testing. Returns the samples and the
// playback rate that corrects the integer delay line to the exact pitch.
export function pluck(sampleRate, hz, sec = RING_SEC) {
  // The averaging filter adds half a sample of delay
  const n = Math.max(2, Math.floor(sampleRate / hz - 0.5));
  const natural = sampleRate / (n + 0.5);
  const rate = hz / natural;

  // Excitation: one period of noise, softened by a one-pole low-pass (a soft pick)
  const line = new Float32Array(n + 1);
  let lp = 0;
  for (let i = 0; i <= n; i++) {
    lp = 0.5 * lp + 0.5 * (Math.random() * 2 - 1);
    line[i] = lp;
  }

  // Loss per period so every note rings for about DECAY_SEC
  const loss = Math.pow(10, -2 / (DECAY_SEC * natural));

  const len = Math.floor(sampleRate * sec);
  const out = new Float32Array(len);
  let idx = 0;
  for (let i = 0; i < len; i++) {
    const a = line[idx];
    const next = idx + 1 > n ? 0 : idx + 1;
    const b = line[next];
    out[i] = a;
    line[idx] = loss * 0.5 * (a + b);
    idx = next;
  }

  // Normalise, and fade the last 0.3 s so the end never clicks
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
  const fade = Math.floor(sampleRate * 0.3);
  for (let i = 0; i < len; i++) {
    let g = 1 / (peak || 1);
    if (i > len - fade) g *= (len - i) / fade;
    out[i] *= g;
  }
  return { samples: out, rate };
}

// The shared output context (playback, clicks, drone)
export function getCtx() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function playNote(midi) {
  getCtx();

  const hz = midiToHz(midi);
  const key = ctx.sampleRate + ':' + hz.toFixed(3);
  let note = cache.get(key);
  if (!note) {
    const { samples, rate } = pluck(ctx.sampleRate, hz);
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.copyToChannel(samples, 0);
    note = { buffer, rate };
    cache.set(key, note);
  }

  const src = ctx.createBufferSource();
  src.buffer = note.buffer;
  src.playbackRate.value = note.rate;

  const body = ctx.createBiquadFilter();
  body.type = 'lowpass';
  body.frequency.value = BODY_HZ;

  const gain = ctx.createGain();
  gain.gain.value = LEVEL;

  src.connect(body).connect(gain).connect(ctx.destination);
  src.start();
  const entry = { src, gain };
  active.add(entry);
  src.onended = () => active.delete(entry);
  return RING_SEC / note.rate;
}

// Fade out every ringing note (used before the singer's turn)
export function stopAll(fadeSec = 0.15) {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const { src, gain } of active) {
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.linearRampToValueAtTime(0, t + fadeSec);
    try { src.stop(t + fadeSec + 0.02); } catch {}
  }
  active.clear();
}

// Short tick for count-ins
export function playClick(accent = false, when = 0) {
  getCtx();
  const t = Math.max(ctx.currentTime, when);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.frequency.value = accent ? 1760 : 1320;
  g.gain.setValueAtTime(0.3, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.07);
}

// Quiet sustained tonic for drills. Headphones keep it out of the mic.
let drone = null;

export function startDrone(midi) {
  stopDrone();
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  const hz = midiToHz(midi);
  const t = ctx.currentTime;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(0.06, t + 0.8);
  gain.connect(ctx.destination);
  const oscs = [[1, 1], [2, 0.3]].map(([mult, amp]) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = hz * mult;
    g.gain.value = amp;
    o.connect(g).connect(gain);
    o.start(t);
    return o;
  });
  drone = { gain, oscs };
}

export function stopDrone() {
  if (!drone || !ctx) return;
  const t = ctx.currentTime;
  drone.gain.gain.cancelScheduledValues(t);
  drone.gain.gain.setValueAtTime(drone.gain.gain.value, t);
  drone.gain.gain.linearRampToValueAtTime(0, t + 0.4);
  drone.oscs.forEach((o) => o.stop(t + 0.45));
  drone = null;
}
