// Plays a reference note: a soft tone with a few harmonics, 1.5 s.

import { midiToHz } from './tuning.js';

const SEC = 1.5;
const LEVEL = 0.25;
const HARMONICS = [[1, 1], [2, 0.35], [3, 0.15]]; // [multiple, amplitude]

let ctx = null;

export function playNote(midi) {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();

  const hz = midiToHz(midi);
  const t = ctx.currentTime;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(LEVEL, t + 0.03);
  env.gain.setValueAtTime(LEVEL, t + SEC - 0.25);
  env.gain.linearRampToValueAtTime(0, t + SEC);
  env.connect(ctx.destination);

  for (const [mult, amp] of HARMONICS) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = hz * mult;
    g.gain.value = amp;
    osc.connect(g).connect(env);
    osc.start(t);
    osc.stop(t + SEC);
  }
  return SEC;
}
