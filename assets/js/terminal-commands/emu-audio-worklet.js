/**
 * terminal-commands/emu-audio-worklet.js — sound output of the emulators on
 * the audio thread (no crackling when the page is busy).
 * Receives 16-bit stereo chunks, resamples to the device rate, and corrects
 * the drift between the two clocks to keep ~60 ms buffered.
 */
'use strict';
class EmuOutput extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.rate = options.processorOptions.rate;
    this.size = 1 << 15;
    this.ring = new Float32Array(this.size * 2);
    this.w = this.r = this.pos = 0;
    this.port.onmessage = e => {
      if (e.data === 'clear') { this.r = this.w; this.pos = 0; return; }
      const d = e.data;
      for (let i = 0; i < d.length; i += 2) {
        const next = (this.w + 1) % this.size;
        if (next === this.r) break;
        this.ring[this.w * 2] = d[i] / 32768;
        this.ring[this.w * 2 + 1] = d[i + 1] / 32768;
        this.w = next;
      }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0];
    const { ring, size, rate } = this, target = rate * 0.06;
    const avail = (this.w - this.r + size) % size;
    const drift = Math.max(0.995, Math.min(1.005, 1 + (avail - target) / (target * 40)));
    const step = rate / sampleRate * drift;
    for (let i = 0; i < L.length; i++) {
      if ((this.w - this.r + size) % size < 3) { L[i] = R[i] = 0; continue; }
      const a = this.r * 2, b = ((this.r + 1) % size) * 2, p = this.pos;
      L[i] = ring[a] + (ring[b] - ring[a]) * p;
      R[i] = ring[a + 1] + (ring[b + 1] - ring[a + 1]) * p;
      this.pos += step;
      while (this.pos >= 1) { this.pos -= 1; this.r = (this.r + 1) % size; }
    }
    return true;
  }
}
registerProcessor('emu-output', EmuOutput);
