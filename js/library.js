// Built-in songs: public-domain melodies, written out note by note here.
// Notation: "C4:1 D4:0.5 r:1" = note:beats, r = rest. One melody part each.

const SONGS = [
  {
    id: 'frere-jacques', title: 'Frère Jacques', bpm: 100,
    notes: 'C4:1 D4:1 E4:1 C4:1 C4:1 D4:1 E4:1 C4:1 E4:1 F4:1 G4:2 E4:1 F4:1 G4:2 ' +
      'G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:1 C4:1 G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:1 C4:1 ' +
      'C4:1 G3:1 C4:2 C4:1 G3:1 C4:2',
  },
  {
    id: 'au-clair', title: 'Au clair de la lune', bpm: 96,
    notes: 'C4:1 C4:1 C4:1 D4:1 E4:2 D4:2 C4:1 E4:1 D4:1 D4:1 C4:4 ' +
      'C4:1 C4:1 C4:1 D4:1 E4:2 D4:2 C4:1 E4:1 D4:1 D4:1 C4:4 ' +
      'D4:1 D4:1 D4:1 D4:1 A3:2 A3:2 D4:1 C4:1 B3:1 A3:1 G3:4 ' +
      'C4:1 C4:1 C4:1 D4:1 E4:2 D4:2 C4:1 E4:1 D4:1 D4:1 C4:4',
  },
  {
    id: 'ah-vous-dirai-je', title: 'Ah ! vous dirai-je, maman', bpm: 100,
    notes: 'C4:1 C4:1 G4:1 G4:1 A4:1 A4:1 G4:2 F4:1 F4:1 E4:1 E4:1 D4:1 D4:1 C4:2 ' +
      'G4:1 G4:1 F4:1 F4:1 E4:1 E4:1 D4:2 G4:1 G4:1 F4:1 F4:1 E4:1 E4:1 D4:2 ' +
      'C4:1 C4:1 G4:1 G4:1 A4:1 A4:1 G4:2 F4:1 F4:1 E4:1 E4:1 D4:1 D4:1 C4:2',
  },
  {
    id: 'ode-to-joy', title: 'Ode to Joy (Beethoven)', bpm: 108,
    notes: 'F#4:1 F#4:1 G4:1 A4:1 A4:1 G4:1 F#4:1 E4:1 D4:1 D4:1 E4:1 F#4:1 F#4:1.5 E4:0.5 E4:2 ' +
      'F#4:1 F#4:1 G4:1 A4:1 A4:1 G4:1 F#4:1 E4:1 D4:1 D4:1 E4:1 F#4:1 E4:1.5 D4:0.5 D4:2 ' +
      'E4:1 E4:1 F#4:1 D4:1 E4:1 F#4:0.5 G4:0.5 F#4:1 D4:1 E4:1 F#4:0.5 G4:0.5 F#4:1 E4:1 D4:1 E4:1 A3:2 ' +
      'F#4:1 F#4:1 G4:1 A4:1 A4:1 G4:1 F#4:1 E4:1 D4:1 D4:1 E4:1 F#4:1 E4:1.5 D4:0.5 D4:2',
  },
  {
    id: 'amazing-grace', title: 'Amazing Grace', bpm: 80,
    notes: 'D4:1 G4:2 B4:0.5 G4:0.5 B4:2 A4:1 G4:2 E4:1 D4:2 D4:1 G4:2 B4:0.5 G4:0.5 B4:2 A4:1 D5:3 ' +
      'D5:2 B4:1 D5:1.5 B4:0.5 G4:1 B4:2 A4:1 G4:2 E4:1 D4:2 D4:1 G4:2 B4:0.5 G4:0.5 B4:2 A4:1 G4:3',
  },
  {
    id: 'greensleeves', title: 'Greensleeves', bpm: 110,
    notes: 'A4:1 C5:2 D5:1 E5:1.5 F5:0.5 E5:1 D5:2 B4:1 G4:1.5 A4:0.5 B4:1 C5:2 A4:1 ' +
      'A4:1.5 G#4:0.5 A4:1 B4:2 G#4:1 E4:2 A4:1 C5:2 D5:1 E5:1.5 F5:0.5 E5:1 D5:2 B4:1 ' +
      'G4:1.5 A4:0.5 B4:1 C5:1.5 B4:0.5 A4:1 G#4:1.5 F#4:0.5 G#4:1 A4:3',
  },
  {
    id: 'auld-lang-syne', title: 'Auld Lang Syne', bpm: 90,
    notes: 'C4:1 F4:1.5 F4:0.5 F4:1 A4:1 G4:1.5 F4:0.5 G4:1 A4:0.5 G4:0.5 F4:1.5 F4:0.5 A4:1 C5:1 D5:3 ' +
      'D5:1 C5:1.5 A4:0.5 A4:1 F4:1 G4:1.5 F4:0.5 G4:1 A4:0.5 G4:0.5 F4:1.5 D4:0.5 D4:1 C4:1 F4:3',
  },
];

const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function parseNote(s) {
  const m = s.match(/^([A-G])(#|b)?(-?\d)$/);
  if (!m) throw new Error('Bad note ' + s);
  return NAMES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12 * (Number(m[3]) + 1);
}

export function librarySongs() {
  return SONGS.map(({ id, title }) => ({ id, title }));
}

// The song in the same shape as parseMidi() returns
export function librarySong(id) {
  const s = SONGS.find((x) => x.id === id);
  const spb = 60 / s.bpm;
  let t = 0;
  const notes = [];
  for (const tok of s.notes.trim().split(/\s+/)) {
    const [n, beats] = tok.split(':');
    const len = Number(beats) * spb;
    if (n !== 'r') notes.push({ midi: parseNote(n), time: t, duration: len * 0.92, vel: 90 });
    t += len;
  }
  return { title: s.title, duration: t, parts: [{ name: 'Melody', notes }] };
}

// MIDIworld artist pages (the app opens these; it never downloads from them)
export const MIDIWORLD = [
  ["Don't Stop Believin'", 'Journey', 'https://www.midiworld.com/files/1060/'],
  ["Livin' on a Prayer", 'Bon Jovi', 'https://www.midiworld.com/files/1003/'],
  ["Sweet Child O' Mine", "Guns N' Roses", 'https://www.midiworld.com/files/1048/'],
  ['Africa', 'Toto', 'https://www.midiworld.com/files/761/'],
  ['Take On Me', 'a-ha', 'https://www.midiworld.com/files/410/'],
  ['Wonderwall', 'Oasis', 'https://www.midiworld.com/files/313/'],
  ['Total Eclipse of the Heart', 'Bonnie Tyler', 'https://www.midiworld.com/files/152/'],
  ['Careless Whisper', 'George Michael', 'https://www.midiworld.com/files/225/'],
  ['Every Breath You Take', 'The Police', 'https://www.midiworld.com/files/1087/'],
  ['Nothing Compares 2 U', "Sinéad O'Connor", 'https://www.midiworld.com/files/355/'],
  ['I Will Always Love You', 'Whitney Houston', 'https://www.midiworld.com/files/400/'],
  ['I Wanna Dance with Somebody', 'Whitney Houston', 'https://www.midiworld.com/files/400/'],
  ['Wind of Change', 'Scorpions', 'https://www.midiworld.com/files/1102/'],
  ['Girls Just Want to Have Fun', 'Cyndi Lauper', 'https://www.midiworld.com/files/186/'],
  ['Like a Prayer', 'Madonna', 'https://www.midiworld.com/files/854/'],
  ['Wannabe', 'Spice Girls', 'https://www.midiworld.com/files/362/'],
  ['…Baby One More Time', 'Britney Spears', 'https://www.midiworld.com/files/158/'],
  ["Summer of '69", 'Bryan Adams', 'https://www.midiworld.com/files/1006/'],
  ['Smells Like Teen Spirit', 'Nirvana', 'https://www.midiworld.com/files/1080/'],
  ['Bohemian Rhapsody', 'Queen', 'https://www.midiworld.com/files/1089/'],
];
