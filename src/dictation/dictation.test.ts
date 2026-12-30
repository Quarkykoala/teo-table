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

const quiet = { onPartial: () => {}, onError: () => {} };

test('a session streams audio, shows live text and resolves with the final text', async () => {
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  preloadModel();
  const worker = FakeWorker.instances[0];
  worker.emitMessage({ type: 'ready', loadMs: 100 });

  const partials: string[] = [];
  const session = createTranscriptionSession({ ...quiet, onPartial: (text) => partials.push(text) });
  session.push(makeNonSilentAudio(1));
  session.push(makeNonSilentAudio(1));
  const start = worker.posted.find((req) => req.type === 'start');
  assert.ok(start);
  assert.deepEqual(worker.posted.map((req) => req.type), ['load', 'start', 'audio', 'audio']);

  worker.emitMessage({ type: 'partial', id: start.id, text: 'hello' });
  worker.emitMessage({ type: 'partial', id: start.id + 100, text: 'someone else' });
  const finished = session.finish();
  assert.equal(worker.posted.at(-1)?.type, 'stop');
  worker.emitMessage({ type: 'result', id: start.id, text: 'hello world', processMs: 150 });
  assert.equal(await finished, 'hello world');
  assert.deepEqual(partials, ['hello']);
  assert.equal(getDebugInfo().lastAudioSeconds, 2);
});

test('a cancelled session tells the worker and ignores late text', async () => {
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  preloadModel();
  const worker = FakeWorker.instances[0];
  const partials: string[] = [];
  const session = createTranscriptionSession({ ...quiet, onPartial: (text) => partials.push(text) });
  session.push(makeNonSilentAudio(1));
  session.cancel();
  const cancel = worker.posted.at(-1);
  assert.ok(cancel?.type === 'cancel');
  worker.emitMessage({ type: 'partial', id: cancel.id, text: 'late' });
  assert.deepEqual(partials, []);
  assert.equal(await session.finish(), '');
});

test('a session with no audio finishes empty without starting the worker', async () => {
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  assert.equal(await createTranscriptionSession(quiet).finish(), '');
  assert.equal(FakeWorker.instances.length, 0);
});

test('a load error ends live sessions, reports it, and allows a retry', async () => {
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  preloadModel();
  assert.equal(getModelStatus().state, 'downloading');
  const worker = FakeWorker.instances[0];

  let errors = 0;
  const talking = createTranscriptionSession({ ...quiet, onError: () => { errors += 1; } });
  talking.push(makeNonSilentAudio(1));
  const finishing = createTranscriptionSession(quiet);
  finishing.push(makeNonSilentAudio(1));
  const finished = finishing.finish();

  worker.emitMessage({ type: 'error', stage: 'load', message: 'Failed to fetch model' });

  const isDownloadError = (err: unknown) => err instanceof DictationError && err.kind === 'download';
  assert.equal(errors, 1);
  await assert.rejects(finished, isDownloadError);
  await assert.rejects(() => talking.finish(), isDownloadError);
  assert.deepEqual(getModelStatus(), { state: 'error', message: 'Failed to fetch model' });
  assert.equal(getDebugInfo().lastErrorKind, 'download');

  preloadModel();
  assert.equal(getModelStatus().state, 'downloading');
  assert.equal(worker.posted.filter((req) => req.type === 'load').length, 2);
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
