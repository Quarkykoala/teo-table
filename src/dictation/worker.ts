/// <reference lib="webworker" />
/**
 * Dictation worker: runs a small open-source speech-to-text model entirely in the
 * browser (Transformers.js + ONNX Runtime). Audio never leaves the device; the
 * model files are downloaded once from Hugging Face and cached by the browser.
 *
 * Raw transcript only: no AI clean-up, rewriting or summarising.
 */

import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { DICTATION_MODEL, type WorkerRequest, type WorkerResponse } from './protocol';

env.allowLocalModels = false;

let asrPromise: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

function loadModel(): Promise<AutomaticSpeechRecognitionPipeline> {
  if (!asrPromise) {
    const files = new Map<string, { loaded: number; total: number }>();
    asrPromise = (
      pipeline('automatic-speech-recognition', DICTATION_MODEL, {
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
      }) as Promise<AutomaticSpeechRecognitionPipeline>
    )
      .then((asr) => {
        post({ type: 'ready' });
        return asr;
      })
      .catch((error: unknown) => {
        asrPromise = null;
        throw error;
      });
  }
  return asrPromise;
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  try {
    if (request.type === 'load') {
      await loadModel();
      return;
    }
    const asr = await loadModel();
    const output = await asr(request.audio);
    const text = (Array.isArray(output) ? output[0]?.text : output.text) ?? '';
    post({ type: 'result', id: request.id, text: text.trim() });
  } catch (error) {
    post({
      type: 'error',
      id: request.type === 'transcribe' ? request.id : undefined,
      message: error instanceof Error ? error.message : String(error),
    });
  }
});
