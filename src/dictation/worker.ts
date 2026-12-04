/// <reference lib="webworker" />
/**
 * Dictation worker: runs Moonshine (quantized WASM) entirely in the browser
 * using Transformers.js and a self-hosted ONNX Runtime build. Audio never leaves
 * the device; the model files are downloaded once from Hugging Face and cached
 * by the browser.
 *
 * Raw transcript only: no AI clean-up, rewriting or summarising.
 */

import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { WorkerRequest, WorkerResponse } from './protocol';

const DEFAULT_MODEL_ID = 'onnx-community/moonshine-base-ONNX';

env.allowLocalModels = false;
// Use the plain SIMD+threads runtime from our own origin instead of the CDN asyncify build (WebKit bug 304810).
env.backends.onnx.wasm!.wasmPaths = { mjs: ortMjsUrl, wasm: ortWasmUrl };

let modelPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let loadedModelId: string | null = null;

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function configureThreads(threads: number | undefined): void {
  if (typeof threads === 'number' && Number.isFinite(threads) && threads >= 1) {
    env.backends.onnx.wasm!.numThreads = Math.floor(threads);
  }
}

function buildPipeline(modelId: string): Promise<AutomaticSpeechRecognitionPipeline> {
  const files = new Map<string, { loaded: number; total: number }>();
  return pipeline('automatic-speech-recognition', modelId, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (info: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (info.status !== 'progress' || !info.file || !info.total) return;
      files.set(info.file, { loaded: info.loaded ?? 0, total: info.total });
      let loaded = 0;
      let total = 0;
      files.forEach((file) => {
        loaded += file.loaded;
        total += file.total;
      });
      post({ type: 'progress', loaded, total });
    },
  }) as Promise<AutomaticSpeechRecognitionPipeline>;
}

function loadModel(modelId: string, threads?: number): Promise<AutomaticSpeechRecognitionPipeline> {
  if (modelPromise && loadedModelId === modelId) return modelPromise;
  configureThreads(threads);
  loadedModelId = modelId;
  const startedAt = performance.now();
  const promise = buildPipeline(modelId).then((asr) => {
    post({ type: 'ready', loadMs: Math.round(performance.now() - startedAt) });
    return asr;
  });
  modelPromise = promise;
  promise.catch(() => {
    if (modelPromise === promise) {
      modelPromise = null;
      loadedModelId = null;
    }
  });
  return promise;
}

async function runModel(asr: AutomaticSpeechRecognitionPipeline, audio: Float32Array): Promise<string> {
  const output = await asr(audio);
  return ((Array.isArray(output) ? output[0]?.text : output.text) ?? '').trim();
}

self.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  post({ type: 'error', stage: 'unhandled', message: errorMessage(event.reason) });
});

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'load') {
    try {
      await loadModel(request.modelId, request.threads);
    } catch (error) {
      post({ type: 'error', stage: 'load', message: errorMessage(error) });
    }
    return;
  }

  let asr: AutomaticSpeechRecognitionPipeline;
  try {
    asr = await loadModel(request.modelId ?? DEFAULT_MODEL_ID, request.threads);
  } catch (error) {
    post({ type: 'error', id: request.id, stage: 'load', message: errorMessage(error) });
    return;
  }

  try {
    const startedAt = performance.now();
    const text = await runModel(asr, request.audio);
    const processMs = Math.round(performance.now() - startedAt);
    post({ type: 'result', id: request.id, text, processMs });
  } catch (error) {
    post({ type: 'error', id: request.id, stage: 'transcribe', message: errorMessage(error) });
  }
});
