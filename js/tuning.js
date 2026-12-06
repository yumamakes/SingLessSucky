// Note and cents maths, plus the hardcoded just-intonation table.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Semitones above the tonic -> major-scale degree
const MAJOR_DEGREE = { 0: 1, 2: 2, 4: 3, 5: 4, 7: 5, 9: 6, 11: 7 };

const SOLFEGE = { 1: 'do', 2: 're', 3: 'mi', 4: 'fa', 5: 'sol', 6: 'la', 7: 'ti' };

// Just-intonation target, in cents away from the equal-tempered note
export const JUST_CENTS = { 1: 0, 2: 4, 3: -14, 4: -2, 5: 2, 6: -16, 7: -12 };

export let REF_A4 = 440; // 440 or 442, from Settings

export function setRefA4(hz) {
  REF_A4 = hz;
}

export function midiName(m) {
  const n = Math.round(m);
  return NOTE_NAMES[pitchClass(n)] + (Math.floor(n / 12) - 1);
}

export function hzToMidi(hz) {
  return 69 + 12 * Math.log2(hz / REF_A4);
}

export function midiToHz(midi) {
  return REF_A4 * Math.pow(2, (midi - 69) / 12);
}

export function pitchClass(n) {
  return ((n % 12) + 12) % 12;
}

// Degree of an integer MIDI note in a major key, or null if outside the scale
export function degreeOf(noteMidi, tonic) {
  return MAJOR_DEGREE[pitchClass(noteMidi - tonic)] ?? null;
}

// Everything the screens need about one reading
export function analyse(midi, tonic) {
  const nearest = Math.round(midi);
  const degree = degreeOf(nearest, tonic);
  return {
    name: NOTE_NAMES[pitchClass(nearest)],
    octave: Math.floor(nearest / 12) - 1,
    cents: (midi - nearest) * 100,
    degree,
    solfege: degree ? SOLFEGE[degree] : null,
    justCents: degree ? JUST_CENTS[degree] : null,
  };
}
