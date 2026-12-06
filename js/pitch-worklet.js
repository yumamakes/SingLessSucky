// Runs on the audio thread. Keeps the last 2048 samples and posts a copy
// every 960 samples (20 ms at 48 kHz). Detection happens on the main thread.

const SIZE = 2048;
const HOP = 960;

class FrameGrabber extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(SIZE);
    this.filled = 0;
    this.sinceHop = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;

    const n = ch.length;
    this.buf.copyWithin(0, n);
    this.buf.set(ch, SIZE - n);
    this.filled = Math.min(SIZE, this.filled + n);
    this.sinceHop += n;

    if (this.filled === SIZE && this.sinceHop >= HOP) {
      this.sinceHop = 0;
      this.port.postMessage(this.buf.slice());
    }
    return true;
  }
}

registerProcessor('frame-grabber', FrameGrabber);
