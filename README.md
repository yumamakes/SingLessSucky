# SingLessSucky

A pitch trainer for singing, as a static web app for Android Chrome.

Live at **https://yumamakes.github.io/SingLessSucky/**

## Status

Phases 1–3 of 6 done.

1. **Pitch core:** mic capture (echo cancellation, noise suppression and auto gain off), YIN detection smoothed over 5 readings, Needle view (note, cents, Hz, scale degree, just marker) and Graph view (5/10/30/60 s windows).
2. **Singers and range:** singer profiles, Settings screen, vocal range learned from held notes (≥1 s, under 15¢ wobble; 2nd–98th percentile over the last 20 sessions), manual override, a 2-step range test, target mode (ET + Just / Equal / Just) and reference pitch (440/442 Hz).

Also: **Play note** on the main screen plays any note of the current key inside your comfortable range as a plucked string that rings for about 6 s (Karplus–Strong synthesis, no samples). The mic ignores the tone, so it never counts toward range learning.

3. **Guided and Melody:** a Free / Guided / Melody switch.
   - *Guided:* plays each note of the major scale (do to do, 1/3/5 reps, placed in your comfortable range); you pass a note by holding it within ±15¢ for 2 s (equal or just target). Replay, Skip, a 15 s timeout, and a per-note summary of your average offset.
   - *Melody:* generates a melody (Major, Natural minor, Pentatonic, Dorian; 4/8/12 notes; steps to any leap; starts and ends on do, stays in your comfortable range), plays it, counts in 3-2-1, then you sing it back as a now-line sweeps the piano roll. Each note is scored on the middle of its slot; optional "play each note before I sing it".
   - Every run is saved as a session with its results, ready for phase 4.

Next: results and diagnosis, MIDI sing-along, install and offline.

## Run locally

Mic access needs `https` or `localhost`:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploy

GitHub Pages serves the root of `main`. A push to `main` is a deploy.
All paths are relative, because the site lives under `/SingLessSucky/`.

## Layout

```
index.html
css/app.css
js/app.js            screens, state, drawing
js/audio.js          mic + AudioWorklet setup
js/pitch-worklet.js  2048-sample frames every 960 samples
js/yin.js            pitch detection
js/tuning.js         note/cents maths, just-intonation table
js/range.js          held-note detection, range learning
js/store.js          localStorage + IndexedDB sessions
js/tone.js           reference note (plucked string), count-in click
js/guided.js         Guided mode
js/melody.js         scales + melody generator
js/melody-ui.js      Melody mode
sw.js                network-first service worker (fresh files online, cached copy offline)
```
