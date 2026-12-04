/**
 * AudioWorkletProcessor that forwards channel 0 PCM to the main thread in ~2048-frame blocks
 * (about 40 ms at 48 kHz) rather than every 128-frame render quantum, to keep the main thread quiet.
 * Kept as plain JS and imported via `?url` so `vite build` serves it as a standalone asset
 * (or an inline data URL, which capture.ts re-wraps as a blob URL for the CSP).
 */
const BLOCK_FRAMES = 2048;

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(BLOCK_FRAMES);
    this.filled = 0;
  }

  process(inputs) {
    const input = inputs[0];
    const channel = input && input[0];
    if (!channel || channel.length === 0) return true;
    let offset = 0;
    while (offset < channel.length) {
      const take = Math.min(channel.length - offset, BLOCK_FRAMES - this.filled);
      this.buffer.set(channel.subarray(offset, offset + take), this.filled);
      this.filled += take;
      offset += take;
      if (this.filled === BLOCK_FRAMES) {
        const block = this.buffer;
        this.port.postMessage(block, [block.buffer]);
        this.buffer = new Float32Array(BLOCK_FRAMES);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('tt-capture-processor', CaptureProcessor);
