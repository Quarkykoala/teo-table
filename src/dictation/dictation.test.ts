import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  createTranscriptionSession,
  DictationError,
  getDebugInfo,
  getModelStatus,
  preloadModel,
  resetDictationCrashes,
} from './dictation.ts';
import { DICTATION_SAMPLE_RATE, type WorkerRequest, type WorkerResponse } from './protocol.ts';

class FakeWorker {
  static instances: FakeWorker[] = [];

  readonly posted: WorkerRequest[] = [];
  terminated = false;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  private readonly messageListeners = new Set<(event: MessageEvent<WorkerResponse>) => void>();

  constructor() {
    FakeWorker.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent<WorkerResponse>) => void): void {
    if (type === 'message') {
      this.messageListeners.add(listener);
    }
  }

  postMessage(message: WorkerRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: WorkerResponse): void {
    const event = { data } as MessageEvent<WorkerResponse>;
    for (const listener of this.messageListeners) {
      listener(event);
    }
  }

  emitError(message: string): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

function makeNonSilentAudio(seconds = 1): Float32Array {
  const audio = new Float32Array(Math.floor(DICTATION_SAMPLE_RATE * seconds));
  for (let i = 0; i < audio.length; i += 1) {
    audio[i] = Math.sin(i * 0.1) * 0.25;
  }
  return audio;
}

const originalWorker = globalThis.Worker;

afterEach(() => {
  // Clean up any live fake worker by triggering a worker error + reset so module state returns to idle.
  const latest = FakeWorker.instances[FakeWorker.instances.length - 1];
  if (latest && !latest.terminated) {
    latest.emitError('test cleanup');
  }
  resetDictationCrashes();
  FakeWorker.instances.length = 0;
  if (originalWorker === undefined) {
    delete (globalThis as { Worker?: typeof Worker }).Worker;
  } else {
    globalThis.Worker = originalWorker;
  }
});

test('keyed worker load error transitions modelStatus to error, rejects all pending chunks, and allows retry', async () => {
  globalThis.Worker = FakeWorker as unknown as typeof Worker;

  preloadModel();
  assert.equal(getModelStatus().state, 'downloading');
  assert.equal(FakeWorker.instances.length, 1);
  const worker = FakeWorker.instances[0];
  assert.equal(worker.posted.length, 1);
  assert.equal(worker.posted[0].type, 'load');

  const sessionA = createTranscriptionSession();
  const sessionB = createTranscriptionSession();
  sessionA.enqueue(makeNonSilentAudio(1));
  sessionB.enqueue(makeNonSilentAudio(1));

  // Let queued promises post their transcribe requests to the worker.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const transcribeRequests = worker.posted.filter((req) => req.type === 'transcribe');
  assert.equal(transcribeRequests.length, 2);

  // Worker fails loadModel() during the first transcribe request (keyed load error).
  worker.emitMessage({
    type: 'error',
    id: transcribeRequests[0].id,
    stage: 'load',
    message: 'Failed to fetch model',
  });

  // Model status must transition to 'error' (not stay stuck in 'downloading').
  assert.deepEqual(getModelStatus(), {
    state: 'error',
    message: 'Failed to fetch model',
  });
  assert.equal(getDebugInfo().lastErrorKind, 'download');

  // Both sessions must reject cleanly with DictationError('download') instead of hanging.
  await assert.rejects(
    () => sessionA.finish(),
    (err: unknown) => err instanceof DictationError && err.kind === 'download',
  );
  await assert.rejects(
    () => sessionB.finish(),
    (err: unknown) => err instanceof DictationError && err.kind === 'download',
  );

  // preloadModel() must now retry loading the model.
  preloadModel();
  assert.equal(getModelStatus().state, 'downloading');
  const loadRequests = worker.posted.filter((req) => req.type === 'load');
  assert.equal(loadRequests.length, 2);

  // Subsequent ready + transcribe succeeds.
  worker.emitMessage({ type: 'ready', loadMs: 1200 });
  assert.deepEqual(getModelStatus(), { state: 'ready' });

  const sessionC = createTranscriptionSession();
  sessionC.enqueue(makeNonSilentAudio(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const retryReq = worker.posted.filter((req) => req.type === 'transcribe')[2];
  assert.ok(retryReq);
  worker.emitMessage({
    type: 'result',
    id: retryReq.id,
    text: 'hello world',
    processMs: 150,
  });
  assert.equal(await sessionC.finish(), 'hello world');
});

test('resetDictationCrashes clears lastErrorKind and resets error status to idle', () => {
  globalThis.Worker = FakeWorker as unknown as typeof Worker;

  preloadModel();
  const worker = FakeWorker.instances[0];
  worker.emitMessage({
    type: 'error',
    stage: 'load',
    message: 'Offline',
  });

  assert.equal(getModelStatus().state, 'error');
  assert.equal(getDebugInfo().lastErrorKind, 'download');

  resetDictationCrashes();

  assert.deepEqual(getModelStatus(), { state: 'idle' });
  assert.equal(getDebugInfo().lastErrorKind, null);
});

test('resetDictationCrashes preserves ready modelStatus', () => {
  globalThis.Worker = FakeWorker as unknown as typeof Worker;

  preloadModel();
  const worker = FakeWorker.instances[0];
  worker.emitMessage({ type: 'ready', loadMs: 500 });
  assert.deepEqual(getModelStatus(), { state: 'ready' });

  resetDictationCrashes();
  assert.deepEqual(getModelStatus(), { state: 'ready' });
});
