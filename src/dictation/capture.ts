/**
 * Live microphone PCM capture via Web Audio AudioWorklet, resampled on the main
 * thread to 16 kHz mono for TinyASR.
 */

// Must work in `vite build` (standalone asset or inlined data URL under CSP).
import workletUrl from './captureWorklet.js?url';
import { DictationError } from './errors';
import { DICTATION_SAMPLE_RATE } from './protocol';
import { LinearResampler } from './resample';

const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
};

export interface LiveCapture {
  readonly sampleRate: number;
  stop: () => Promise<void>;
}

async function addWorkletModule(ctx: AudioContext): Promise<void> {
  if (!workletUrl.startsWith('data:')) {
    await ctx.audioWorklet.addModule(workletUrl);
    return;
  }
  // Vite may inline small `?url` modules as `data:` URLs, which `script-src` blocks;
  // re-wrap as a `blob:` URL so AudioWorklet loading works under strict CSP.
  const response = await fetch(workletUrl);
  const code = await response.text();
  const blobUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
  try {
    await ctx.audioWorklet.addModule(blobUrl);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/**
 * Creates the capture AudioContext at the native sample rate and resumes it. Call it
 * synchronously in the click handler, before any await: Safari only lets audio start
 * from inside the user gesture.
 */
export function createCaptureContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  const ctx = new AudioContext();
  void ctx.resume().catch(() => {});
  return ctx;
}

export async function startCapture(
  onSamples: (samples16k: Float32Array) => void,
  existingContext: AudioContext | null = createCaptureContext(),
): Promise<LiveCapture> {
  if (!existingContext || typeof AudioWorkletNode === 'undefined') {
    void existingContext?.close().catch(() => {});
    throw new DictationError('unsupported', 'Live audio capture is not supported in this browser.');
  }

  const ctx = existingContext;
  void ctx.resume().catch(() => {});

  let stream: MediaStream | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let worklet: AudioWorkletNode | null = null;
  let silentGain: GainNode | null = null;
  let stopped = false;

  const release = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    if (worklet) {
      worklet.port.onmessage = null;
      try {
        worklet.disconnect();
      } catch {
        // Ignore already-disconnected nodes.
      }
      worklet = null;
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        // Ignore already-disconnected nodes.
      }
      source = null;
    }
    if (silentGain) {
      try {
        silentGain.disconnect();
      } catch {
        // Ignore already-disconnected nodes.
      }
      silentGain = null;
    }
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
    if (ctx.state !== 'closed') {
      await ctx.close().catch(() => {});
    }
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
    // The permission question can pause audio on phones. Ask again now, but never wait on it for ever.
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1500))]);
    }

    if (!ctx.audioWorklet) {
      throw new DictationError('unsupported', 'AudioWorklet is not supported in this browser.');
    }
    await addWorkletModule(ctx);

    const resampler = new LinearResampler(ctx.sampleRate, DICTATION_SAMPLE_RATE);
    source = ctx.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(ctx, 'tt-capture-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: 'explicit', // down-mix any stereo input to mono
    });
    silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (stopped) return;
      const frame = event.data;
      if (!(frame instanceof Float32Array) || frame.length === 0) return;
      const resampled = resampler.process(frame);
      if (resampled.length > 0) {
        onSamples(resampled);
      }
    };

    source.connect(worklet);
    worklet.connect(silentGain);
    silentGain.connect(ctx.destination);

    return {
      sampleRate: ctx.sampleRate,
      stop: release,
    };
  } catch (error) {
    await release();
    throw error;
  }
}
