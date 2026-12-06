# SingLessSucky

A pitch trainer for singing, as a static web app for Android Chrome.

Live at **https://yumamakes.github.io/SingLessSucky/**

## Status

Phase 1 of 6: pitch core.

- Mic capture (echo cancellation, noise suppression and auto gain off)
- YIN pitch detection, smoothed over 5 readings
- Needle view: note, cents, Hz, scale degree, just-intonation marker
- Graph view: pitch line over the key's note lanes, with 5/10/30/60 s windows

Next: singers and range learning, guided and melody modes, results and diagnosis, MIDI sing-along, install and offline.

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
```
