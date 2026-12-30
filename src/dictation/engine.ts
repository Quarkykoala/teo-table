/** Thin wrapper around the TinyASR WebAssembly C API (see tinyasr/README.md). */

import mtUrl from './tinyasr/tinyasr-mt.wasm?url';
import mtRelaxedUrl from './tinyasr/tinyasr-mt-relaxed.wasm?url';
import singleUrl from './tinyasr/tinyasr.wasm?url';
import singleRelaxedUrl from './tinyasr/tinyasr-relaxed.wasm?url';
import type { HelperInit } from './threadHelper';
import type { TinyEvent, TinyWord } from './transcript';

interface TinyExports {
  memory: WebAssembly.Memory;
  __tls_size: WebAssembly.Global;
  tinyasr_alloc(bytes: number): number;
  tinyasr_dealloc(pointer: number, bytes: number): void;
  tinyasr_clock(): number;
  tinyasr_load(asr: number, asrBytes: number, vad: number, vadBytes: number, err: number, errBytes: number): number;
  tinyasr_web_parallel_for(): number;
  tinyasr_web_task(task: number, context: number, index: number): void;
  tinyasr_set_parallel_for(models: number, fn: number, user: number, threads: number): void;
  tinyasr_session_new(models: number, lang: number, clock: number, beam: number, lowCpu: number, err: number, errBytes: number): number;
  tinyasr_session_push(session: number, pcm: number, samples: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
  tinyasr_file_new(models: number, lang: number, beam: number, err: number, errBytes: number): number;
  tinyasr_file_push(file: number, pcm: number, samples: number): void;
  tinyasr_file_next(file: number): number;
  tinyasr_file_finish(file: number): void;
  tinyasr_file_free(file: number): void;
}

const LANGUAGE = 'en';
const LIVE_BEAM = 1;
const FILE_BEAM = 4;
const ERROR_BYTES = 512;
const HELPER_STACK_BYTES = 1 << 20;
const HELPER_START_TIMEOUT_MS = 10_000;
/** Must match the limits the threaded build was linked with: 64 MiB to 1 GiB. */
const SHARED_MEMORY = { initial: 1024, maximum: 16_384, shared: true };

const now = (): number => performance.now() / 1000;

/** The relaxed SIMD build gives the same text faster, where the browser supports it. */
async function compile(urls: readonly string[]): Promise<WebAssembly.Module> {
  for (const url of urls) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Voice engine request failed (${response.status}).`);
    const bytes = await response.arrayBuffer();
    if (WebAssembly.validate(bytes)) return WebAssembly.compile(bytes);
  }
  throw new Error('This browser cannot run the voice engine.');
}

export interface LiveSession {
  push(samples: Float32Array): TinyEvent[];
  finish(): TinyEvent[];
  free(): void;
}

export class TinyAsrEngine {
  private models = 0;

  private constructor(
    private readonly wasm: TinyExports,
    private readonly memory: WebAssembly.Memory,
    readonly threads: number,
  ) {}

  static async create(threads: number): Promise<TinyAsrEngine> {
    if (threads > 1) {
      try {
        return await TinyAsrEngine.createThreaded(threads);
      } catch {
        // Helpers can be blocked or fail to start; one thread always works.
      }
    }
    const module = await compile([singleRelaxedUrl, singleUrl]);
    const instance = await WebAssembly.instantiate(module, { env: { now } });
    const wasm = instance.exports as unknown as TinyExports;
    return new TinyAsrEngine(wasm, wasm.memory, 1);
  }

  private static async createThreaded(threads: number): Promise<TinyAsrEngine> {
    const module = await compile([mtRelaxedUrl, mtUrl]);
    const memory = new WebAssembly.Memory(SHARED_MEMORY);
    // [step, task count, next task, helpers done, task, context]
    const control = new Int32Array(new SharedArrayBuffer(64));
    const helperCount = threads - 1;

    const parallelFor = (count: number, task: number, context: number): void => {
      control[1] = count;
      control[4] = task;
      control[5] = context;
      Atomics.store(control, 2, 0);
      Atomics.store(control, 3, 0);
      Atomics.add(control, 0, 1);
      Atomics.notify(control, 0);
      for (;;) {
        const index = Atomics.add(control, 2, 1);
        if (index >= count) break;
        wasm.tinyasr_web_task(task, context, index);
      }
      for (let k = 0, done = 0; (done = Atomics.load(control, 3)) < helperCount; k += 1) {
        if (k > 2000) Atomics.wait(control, 3, done, 1);
      }
    };

    const instance = await WebAssembly.instantiate(module, { env: { memory, now, parallel_for: parallelFor } });
    const wasm = instance.exports as unknown as TinyExports;
    const helpers: Worker[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Voice helpers timed out.')), HELPER_START_TIMEOUT_MS);
        let up = 0;
        for (let i = 0; i < helperCount; i += 1) {
          const helper = new Worker(new URL('./threadHelper.ts', import.meta.url), { type: 'module' });
          helpers.push(helper);
          helper.onerror = (event) => {
            event.preventDefault();
            reject(new Error('Voice helper failed to start.'));
          };
          helper.onmessageerror = () => reject(new Error('Voice helper failed to start.'));
          helper.onmessage = () => {
            up += 1;
            if (up === helperCount) resolve();
          };
          const init: HelperInit = {
            module,
            memory,
            control,
            stackTop: wasm.tinyasr_alloc(HELPER_STACK_BYTES) + HELPER_STACK_BYTES,
            tls: wasm.tinyasr_alloc(wasm.__tls_size.value as number),
          };
          helper.postMessage(init);
        }
      });
    } catch (error) {
      helpers.forEach((helper) => helper.terminate());
      throw error;
    } finally {
      clearTimeout(timer);
    }
    return new TinyAsrEngine(wasm, memory, threads);
  }

  loadModel(asr: Uint8Array, vad: Uint8Array): void {
    const a = this.copyIn(asr);
    const v = this.copyIn(vad);
    try {
      this.models = this.checked((err) => this.wasm.tinyasr_load(a, asr.length, v, vad.length, err, ERROR_BYTES));
    } finally {
      this.wasm.tinyasr_dealloc(a, asr.length);
      this.wasm.tinyasr_dealloc(v, vad.length);
    }
    if (this.threads > 1) {
      this.wasm.tinyasr_set_parallel_for(this.models, this.wasm.tinyasr_web_parallel_for(), 0, this.threads);
    }
  }

  openLive(): LiveSession {
    const { wasm } = this;
    // Single-thread devices (iPhones) are the slowest: about a third less work for live text.
    const lowCpu = this.threads > 1 ? 0 : 1;
    const session = this.withLanguage((lang) =>
      this.checked((err) =>
        wasm.tinyasr_session_new(this.models, lang, wasm.tinyasr_clock(), LIVE_BEAM, lowCpu, err, ERROR_BYTES),
      ),
    );
    const events = (pointer: number): TinyEvent[] => JSON.parse(this.readString(pointer) || '[]') as TinyEvent[];
    return {
      push: (samples) => this.withSamples(samples, (pcm) => events(wasm.tinyasr_session_push(session, pcm, samples.length))),
      finish: () => events(wasm.tinyasr_session_finish(session)),
      free: () => wasm.tinyasr_session_free(session),
    };
  }

  /** Transcribes a finished recording with the slower-to-start but cheaper full-context pass. */
  transcribe(chunks: readonly Float32Array[]): TinyWord[] {
    const { wasm } = this;
    const file = this.withLanguage((lang) =>
      this.checked((err) => wasm.tinyasr_file_new(this.models, lang, FILE_BEAM, err, ERROR_BYTES)),
    );
    const words: TinyWord[] = [];
    const drain = (): void => {
      for (let pointer = wasm.tinyasr_file_next(file); pointer; pointer = wasm.tinyasr_file_next(file)) {
        words.push(...(JSON.parse(this.readString(pointer)) as TinyWord[]));
      }
    };
    try {
      for (const chunk of chunks) {
        this.withSamples(chunk, (pcm) => wasm.tinyasr_file_push(file, pcm, chunk.length));
        drain();
      }
      wasm.tinyasr_file_finish(file);
      drain();
      return words;
    } finally {
      wasm.tinyasr_file_free(file);
    }
  }

  // Memory can grow on any call, so views are always made fresh.
  private bytes(): Uint8Array {
    return new Uint8Array(this.memory.buffer);
  }

  private copyIn(data: Uint8Array): number {
    const pointer = this.wasm.tinyasr_alloc(data.length);
    this.bytes().set(data, pointer);
    return pointer;
  }

  private readString(pointer: number): string {
    if (!pointer) return '';
    const bytes = this.bytes();
    // slice() copies: TextDecoder refuses views of shared memory.
    return new TextDecoder().decode(bytes.slice(pointer, bytes.indexOf(0, pointer)));
  }

  private withSamples<T>(samples: Float32Array, use: (pointer: number) => T): T {
    const pointer = this.wasm.tinyasr_alloc(samples.length * 4);
    new Float32Array(this.memory.buffer, pointer, samples.length).set(samples);
    try {
      return use(pointer);
    } finally {
      this.wasm.tinyasr_dealloc(pointer, samples.length * 4);
    }
  }

  private withLanguage<T>(use: (pointer: number) => T): T {
    const code = new TextEncoder().encode(`${LANGUAGE}\0`);
    const pointer = this.copyIn(code);
    try {
      return use(pointer);
    } finally {
      this.wasm.tinyasr_dealloc(pointer, code.length);
    }
  }

  /** Runs a call that returns an object, or 0 with the reason written to an error buffer. */
  private checked(call: (error: number) => number): number {
    const error = this.copyIn(new Uint8Array(ERROR_BYTES));
    try {
      const result = call(error);
      if (!result) throw new Error(this.readString(error) || 'The voice engine refused the request.');
      return result;
    } finally {
      this.wasm.tinyasr_dealloc(error, ERROR_BYTES);
    }
  }
}
