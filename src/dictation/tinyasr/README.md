# TinyASR WebAssembly builds

Unmodified files from [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/web)
at commit `c2e03f2`, under the Apache License 2.0 (`LICENSE`).

- `tinyasr.wasm`, `tinyasr-relaxed.wasm`: one thread, without and with relaxed SIMD.
- `tinyasr-mt.wasm`, `tinyasr-mt-relaxed.wasm`: threads (shared memory).

The C API is documented in `include/tinyasr.h` upstream. The model itself is downloaded by the
browser from Hugging Face (`TelegramMessenger/TinyASR`, Apache-2.0); see `../worker.ts`.
