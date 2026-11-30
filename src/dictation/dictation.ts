/**
 * Page side of dictation: one shared worker for the whole page, a tiny store for
 * model-download status (so every mic button shows the same progress), and
 * helpers to record the microphone and turn it into 16 kHz mono samples.
 */

import { DICTATION_SAMPLE_RATE, type WorkerRequest, type WorkerResponse } from './protocol';

export type ModelStatus =
  | { state: 'idle' }
  | { state: 'downloading'; percent: number }
  | { state: 'ready' }
  | { state: 'error'; message: string };

/** Longest single recording; Moonshine is trained on short utterances, so we chunk. */
export const MAX_RECORDING_MS = 120_000;
const CHUNK_SECONDS = 25;

let worker: Worker | null = null;
let modelStatus: ModelStatus = { state: 'idle' };
let nextId = 1;
const pending = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>();
const listeners = new Set<() => void>();

function setStatus(next: ModelStatus): void {
  modelStatus = next;
  listeners.forEach((listener) => listener());
}

export function subscribeModelStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getModelStatus(): ModelStatus {
  return modelStatus;
}

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
    const message = event.data;
    switch (message.type) {
      case 'progress':
        if (modelStatus.state !== 'ready') {
          setStatus({
            state: 'downloading',
            percent: message.total > 0 ? Math.min(99, Math.round((message.loaded / message.total) * 100)) : 0,
          });
        }
        break;
      case 'ready':
        setStatus({ state: 'ready' });
        break;
      case 'result':
        pending.get(message.id)?.resolve(message.text);
        pending.delete(message.id);
        break;
      case 'error':
        if (message.id !== undefined) {
          pending.get(message.id)?.reject(new Error(message.message));
          pending.delete(message.id);
        } else {
          setStatus({ state: 'error', message: message.message });
        }
        break;
    }
  });
  return worker;
}

function send(request: WorkerRequest, transfer: Transferable[] = []): void {
  getWorker().postMessage(request, transfer);
}

/** Starts downloading the model (no-op once started). Safe to call on every mic press. */
export function preloadModel(): void {
  if (modelStatus.state === 'idle' || modelStatus.state === 'error') {
    setStatus({ state: 'downloading', percent: 0 });
    send({ type: 'load' });
  }
}

function transcribeChunk(audio: Float32Array): Promise<string> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ type: 'transcribe', id, audio }, [audio.buffer]);
  });
}

/** Splits 16 kHz audio into model-sized chunks and joins the transcripts. */
export async function transcribe(audio: Float32Array): Promise<string> {
  preloadModel();
  const chunkLength = CHUNK_SECONDS * DICTATION_SAMPLE_RATE;
  const parts: string[] = [];
  for (let start = 0; start < audio.length; start += chunkLength) {
    const chunk = audio.slice(start, Math.min(audio.length, start + chunkLength));
    if (chunk.length < DICTATION_SAMPLE_RATE / 4) continue; // ignore < 250 ms tails
    const text = await transcribeChunk(chunk);
    if (text) parts.push(text);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function isDictationSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

/** Decodes a recorded blob (webm/ogg/mp4) to 16 kHz mono samples. */
export async function decodeToMono16k(blob: Blob): Promise<Float32Array> {
  const bytes = await blob.arrayBuffer();
  const context = new AudioContext({ sampleRate: DICTATION_SAMPLE_RATE });
  try {
    const decoded = await context.decodeAudioData(bytes);
    if (decoded.numberOfChannels === 1) {
      return decoded.getChannelData(0).slice();
    }
    const mono = new Float32Array(decoded.length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
      const data = decoded.getChannelData(channel);
      for (let i = 0; i < data.length; i += 1) mono[i] += data[i] / decoded.numberOfChannels;
    }
    return mono;
  } finally {
    void context.close();
  }
}
