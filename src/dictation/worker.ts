/// <reference lib="webworker" />
/**
 * Dictation worker: runs TinyASR (WebAssembly) entirely in the browser and streams text while
 * the person talks. Audio never leaves the device; the model files are downloaded once from
 * Hugging Face and kept in the browser cache.
 *
 * Raw transcript only: no AI clean-up, rewriting or summarising.
 */

import { shouldAbandonLive, shouldRedoAtStop } from './backlog';
import { TinyAsrEngine, type LiveSession } from './engine';
import { DICTATION_SAMPLE_RATE, type WorkerErrorStage, type WorkerRequest, type WorkerResponse } from './protocol';
import { joinWords, LiveTranscript, stripTrailingEllipsis } from './transcript';

/** Pinned revision, so the model cannot change underneath us. */
const MODEL_BASE =
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/7a22af6ecb5b28aab96afb92be6b528b079a4d7d/models/';
const ASR_FILE = { name: 'en-ru-uk.tzf.gz', bytes: 33_400_935 };
const VAD_FILE = { name: 'silero_vad.onnx.gz', bytes: 1_936_861 };
const TOTAL_BYTES = ASR_FILE.bytes + VAD_FILE.bytes;
const CACHE_NAME = 'tt-voice-tinyasr-1';
/** Transformers.js kept the previous 64 MB Moonshine model here. */
const OLD_CACHE_NAME = 'transformers-cache';
/** Audio handed to the engine per step, so stop and cancel are noticed quickly. */
const STEP_SAMPLES = DICTATION_SAMPLE_RATE / 2;
/** Smaller steps cost much more processing for the same audio. */
const MIN_STEP_SAMPLES = DICTATION_SAMPLE_RATE / 4;

interface Recording {
  id: number;
  chunks: Float32Array[];
  /** Chunks already given to the live session. */
  fed: number;
  totalSamples: number;
  waitingSamples: number;
  waitingAtStart: number;
  live: LiveSession | null;
  abandoned: boolean;
  transcript: LiveTranscript;
  lastText: string;
  stopping: boolean;
  processMs: number;
}

let enginePromise: Promise<TinyAsrEngine> | null = null;
let current: Recording | null = null;

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function openCache(): Promise<Cache | null> {
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null; // Private mode: the model is downloaded each visit.
  }
}

async function gunzip(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  if (data[0] !== 0x1f || data[1] !== 0x8b) return data;
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function fetchModelFile(name: string, onBytes: (count: number) => void): Promise<Uint8Array> {
  const url = MODEL_BASE + name;
  const cache = await openCache();
  const hit = await cache?.match(url).catch(() => undefined);
  if (hit) {
    try {
      return await gunzip(new Uint8Array(await hit.arrayBuffer()));
    } catch {
      await cache?.delete(url); // Damaged copy: download it again.
    }
  }
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Voice model request failed (${response.status}).`);
  }
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes(value.length);
  }
  const blob = new Blob(parts);
  const data = await gunzip(new Uint8Array(await blob.arrayBuffer()));
  await cache?.put(url, new Response(blob)).catch(() => {}); // Storage full: still usable this visit.
  return data;
}

async function buildEngine(threads: number): Promise<TinyAsrEngine> {
  const startedAt = performance.now();
  let loaded = 0;
  const onBytes = (count: number): void => {
    loaded += count;
    post({ type: 'progress', loaded, total: TOTAL_BYTES });
  };
  const [engine, asr, vad] = await Promise.all([
    TinyAsrEngine.create(threads),
    fetchModelFile(ASR_FILE.name, onBytes),
    fetchModelFile(VAD_FILE.name, onBytes),
  ]);
  engine.loadModel(asr, vad);
  void caches.delete(OLD_CACHE_NAME).catch(() => {});
  post({ type: 'ready', loadMs: Math.round(performance.now() - startedAt) });
  return engine;
}

function loadEngine(threads: number): Promise<TinyAsrEngine> {
  if (!enginePromise) {
    const promise = buildEngine(threads);
    enginePromise = promise;
    promise.catch(() => {
      if (enginePromise === promise) enginePromise = null;
    });
  }
  return enginePromise;
}

function closeLive(recording: Recording): void {
  recording.live?.free();
  recording.live = null;
}

function takeStep(recording: Recording): Float32Array {
  const first = recording.fed;
  let length = 0;
  while (recording.fed < recording.chunks.length && length < STEP_SAMPLES) {
    length += recording.chunks[recording.fed].length;
    recording.fed += 1;
  }
  const step = new Float32Array(length);
  let offset = 0;
  for (const chunk of recording.chunks.slice(first, recording.fed)) {
    step.set(chunk, offset);
    offset += chunk.length;
  }
  recording.waitingSamples -= length;
  return step;
}

/** Lets queued messages (more audio, stop, cancel) in between two steps. */
const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function run(recording: Recording, threads: number): Promise<void> {
  let stage: WorkerErrorStage = 'load';
  try {
    const engine = await loadEngine(threads);
    if (current !== recording) return;
    stage = 'transcribe';
    recording.live = engine.openLive();
    recording.waitingAtStart = recording.waitingSamples / DICTATION_SAMPLE_RATE;

    for (;;) {
      const waiting = recording.waitingSamples / DICTATION_SAMPLE_RATE;
      const tooFarBehind = recording.stopping
        ? shouldRedoAtStop(waiting, recording.totalSamples / DICTATION_SAMPLE_RATE)
        : shouldAbandonLive(waiting, recording.waitingAtStart);
      if (recording.live && tooFarBehind) {
        closeLive(recording);
        recording.abandoned = true;
      }
      const enough = recording.waitingSamples >= (recording.stopping ? 1 : MIN_STEP_SAMPLES);
      if (recording.live && enough) {
        const startedAt = performance.now();
        recording.transcript.apply(recording.live.push(takeStep(recording)));
        recording.processMs += performance.now() - startedAt;
        const text = recording.transcript.text();
        if (text && text !== recording.lastText) {
          recording.lastText = text;
          post({ type: 'partial', id: recording.id, text });
        }
        await nextTask();
      } else if (recording.stopping) {
        break;
      } else {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      if (current !== recording) return;
    }

    const startedAt = performance.now();
    let text: string;
    if (recording.live) {
      recording.transcript.apply(recording.live.finish());
      text = recording.transcript.text();
    } else {
      text = stripTrailingEllipsis(joinWords(engine.transcribe(recording.chunks)));
    }
    recording.processMs += performance.now() - startedAt;
    post({ type: 'result', id: recording.id, text, processMs: Math.round(recording.processMs) });
  } catch (error) {
    if (current === recording) {
      post({ type: 'error', id: recording.id, stage, message: errorMessage(error) });
    }
  } finally {
    closeLive(recording);
    if (current === recording) current = null;
  }
}

let wake: (() => void) | null = null;
function wakeRun(): void {
  const resolve = wake;
  wake = null;
  resolve?.();
}

self.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  post({ type: 'error', stage: 'unhandled', message: errorMessage(event.reason) });
});

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  switch (request.type) {
    case 'load':
      loadEngine(request.threads).catch((error: unknown) => {
        post({ type: 'error', stage: 'load', message: errorMessage(error) });
      });
      break;
    case 'start': {
      const recording: Recording = {
        id: request.id,
        chunks: [],
        fed: 0,
        totalSamples: 0,
        waitingSamples: 0,
        waitingAtStart: 0,
        live: null,
        abandoned: false,
        transcript: new LiveTranscript(),
        lastText: '',
        stopping: false,
        processMs: 0,
      };
      current = recording;
      wakeRun(); // An older recording sees it was replaced and cleans up.
      void run(recording, request.threads);
      break;
    }
    case 'audio':
      if (current?.id !== request.id) break;
      current.chunks.push(request.samples);
      current.totalSamples += request.samples.length;
      current.waitingSamples += request.samples.length;
      if (!current.abandoned) wakeRun();
      break;
    case 'stop':
      if (current?.id !== request.id) break;
      current.stopping = true;
      wakeRun();
      break;
    case 'cancel':
      if (current?.id !== request.id) break;
      current = null;
      wakeRun();
      break;
  }
});
