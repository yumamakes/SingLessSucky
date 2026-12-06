// Drills: step lists that Guided mode runs.
// A drill: { name, instruction, drone (MIDI or null), steps: [{ midi, rel, label, holdSec }] }

import { placeTonic, scalePitches } from './melody.js';
import { REL_LABEL } from './diagnosis.js';
import { midiName } from './tuning.js';

const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12];

function step(tonic, off, holdSec = 2) {
  return { midi: tonic + off, rel: ((off % 12) + 12) % 12, label: REL_LABEL[((off % 12) + 12) % 12], holdSec };
}

export function buildDrill(spec, key, comf) {
  const tonic = placeTonic(key, comf, 12);
  const s = (off, hold) => step(tonic, off, hold);

  switch (spec.type) {
    case 'degree': {
      // Resolve to the nearer do: sol..ti go up, the rest come down
      const up = spec.rel >= 7;
      const home = up ? 12 : 0;
      const steps = [];
      for (let r = 0; r < 4; r++) steps.push(s(spec.rel), s(home));
      return {
        name: `${REL_LABEL[spec.rel]} → do over a drone`,
        instruction: 'A quiet do drone plays throughout. Use headphones so it stays out of the mic.',
        drone: tonic, steps,
      };
    }
    case 'drift':
      return {
        name: 'Scale over a drone',
        instruction: 'Up and down the scale while do keeps sounding. Check each note against it. Headphones on.',
        drone: tonic,
        steps: [...MAJOR, ...MAJOR.slice(0, -1).reverse()].map((o) => s(o)),
      };
    case 'halfstep':
      return {
        name: 'Half-step pairs',
        instruction: 'Small steps: mi to fa, ti to do. Keep them close together.',
        drone: null,
        steps: [4, 5, 4, 5, 11, 12, 11, 12].map((o) => s(o, 1.5)),
      };
    case 'scoop':
      return {
        name: 'Staccato clean starts',
        instruction: 'Short notes. Start each one right on pitch, with no slide up into it.',
        drone: null,
        steps: [0, 4, 7, 12, 7, 4, 0, 4, 7, 12, 7, 4, 0].map((o) => s(o, 0.5)),
      };
    case 'overshoot':
      return {
        name: 'Slow approach to long notes',
        instruction: 'Arrive gently on each note and settle there. No push past it.',
        drone: null,
        steps: MAJOR.map((o) => s(o, 3)),
      };
    case 'unsteady':
      return {
        name: '4-second holds',
        instruction: 'Hold each note steady for 4 seconds. Keep the breath even.',
        drone: null,
        steps: [0, 4, 7, 12, 7, 4, 0].map((o) => s(o, 4)),
      };
    case 'register': {
      // Scale notes from a little below the band to a little above, up and down
      const notes = scalePitches(key, 'major', [spec.lo - 3, spec.hi + 3]);
      const path = [...notes, ...notes.slice(0, -1).reverse()];
      return {
        name: `Straw sirens through ${midiName(spec.lo)}–${midiName(spec.hi)}`,
        instruction: 'Sing through a straw (or hum) and slide gently between these notes. Stay light through the shift.',
        drone: null,
        steps: path.map((m) => ({ midi: m, rel: ((m - key) % 12 + 12) % 12, label: REL_LABEL[((m - key) % 12 + 12) % 12], holdSec: 2 })),
      };
    }
    default:
      return null;
  }
}

// The default Guided exercise: the major scale, do to do
export function scaleDrill(key, comf, reps) {
  const tonic = placeTonic(key, comf, 12);
  const steps = [];
  for (let r = 0; r < reps; r++) MAJOR.forEach((o, i) => steps.push({ ...step(tonic, o), rep: r, index: i }));
  return { name: 'Major scale', instruction: null, drone: null, steps, reps };
}
