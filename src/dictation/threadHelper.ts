/// <reference lib="webworker" />
/**
 * One helper thread: the same TinyASR module on the shared memory, with its own stack and
 * thread-local storage. It runs its share of every parallel step (see `parallelFor` in engine.ts).
 */

export interface HelperInit {
  module: WebAssembly.Module;
  memory: WebAssembly.Memory;
  control: Int32Array;
  stackTop: number;
  tls: number;
}

/** Spins this many times before sleeping, since steps usually follow each other closely. */
const SPIN = 2000;

self.onmessage = ({ data }: MessageEvent<HelperInit>) => {
  const exports = new WebAssembly.Instance(data.module, {
    env: {
      memory: data.memory,
      now: () => performance.now() / 1000,
      parallel_for: () => {
        throw new Error('nested parallel step');
      },
    },
  }).exports as unknown as {
    __stack_pointer: WebAssembly.Global;
    __wasm_init_tls: (address: number) => void;
    tinyasr_web_task: (task: number, context: number, index: number) => void;
  };
  exports.__stack_pointer.value = data.stackTop;
  exports.__wasm_init_tls(data.tls);
  self.postMessage('up');

  const { control } = data;
  let seen = 0;
  for (;;) {
    for (let k = 0; Atomics.load(control, 0) === seen; k += 1) {
      if (k > SPIN) Atomics.wait(control, 0, seen);
    }
    seen = Atomics.load(control, 0);
    const count = control[1];
    const task = control[4];
    const context = control[5];
    for (;;) {
      const index = Atomics.add(control, 2, 1);
      if (index >= count) break;
      exports.tinyasr_web_task(task, context, index);
    }
    Atomics.add(control, 3, 1);
    Atomics.notify(control, 3);
  }
};
