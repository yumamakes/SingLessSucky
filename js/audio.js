// Mic capture. Calls onFrame(Float32Array(2048), sampleRate) every ~20 ms.

let ctx = null;
let stream = null;

export async function startMic(onFrame) {
  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  ctx = new AudioContext();
  await ctx.audioWorklet.addModule(new URL('./pitch-worklet.js', import.meta.url));

  const source = ctx.createMediaStreamSource(stream);
  const grabber = new AudioWorkletNode(ctx, 'frame-grabber');
  const mute = ctx.createGain();
  mute.gain.value = 0;

  const rate = ctx.sampleRate;
  grabber.port.onmessage = (e) => { if (ctx) onFrame(e.data, rate); };

  // The worklet only runs while connected to the output, so route it through a silent gain.
  source.connect(grabber).connect(mute).connect(ctx.destination);

  return ctx.sampleRate;
}

export async function stopMic() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (ctx) await ctx.close();
  stream = null;
  ctx = null;
}
