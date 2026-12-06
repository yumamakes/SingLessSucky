// YIN pitch detection (de Cheveigné & Kawahara, 2002).
// Input: a 2048-sample frame. Output: frequency in Hz, or 0 if no clear pitch.

const THRESHOLD = 0.15; // YIN absolute threshold
const N = 1024;         // integration window (half the frame)
const F_MIN = 70;       // Hz, about C#2
const F_MAX = 1100;     // Hz, about C#6

let d = null;
let cmnd = null;

export function yin(x, sampleRate) {
  const tauMin = Math.floor(sampleRate / F_MAX);
  const tauMax = Math.min(N, Math.ceil(sampleRate / F_MIN));

  if (!d || d.length !== tauMax + 1) {
    d = new Float32Array(tauMax + 1);
    cmnd = new Float32Array(tauMax + 1);
  }

  // 1. Difference function
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < N; j++) {
      const v = x[j] - x[j + tau];
      sum += v * v;
    }
    d[tau] = sum;
  }

  // 2. Cumulative mean normalised difference
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    cmnd[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }

  // 3. First dip under the threshold, then walk to its local minimum
  let tau = -1;
  for (let t = tauMin; t < tauMax; t++) {
    if (cmnd[t] < THRESHOLD) {
      while (t + 1 < tauMax && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 1) return 0;

  // 4. Parabolic interpolation for sub-sample accuracy
  const a = cmnd[tau - 1];
  const b = cmnd[tau];
  const c = cmnd[tau + 1];
  const den = a - 2 * b + c;
  const shift = den !== 0 ? (0.5 * (a - c)) / den : 0;

  return sampleRate / (tau + shift);
}
