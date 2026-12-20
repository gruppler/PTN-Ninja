# Syntaks (wasm)

[syntaks](https://github.com/Ciekce/syntaks) built for the browser with
emscripten, from `main` (`ad6c80d`, "add some no edge data") plus one
commit of ours that makes it report its supported size and komi in the TEI
handshake and take them in `teinewgame size 6 halfkomi 0` (branch
`tei-size-komi` in gruppler/syntaks). `main` has carried the wasm support since
[#155](https://github.com/Ciekce/syntaks/pull/155). The engine is a TEI program that reads commands from
stdin and prints to stdout; `syntaks.worker.js` runs it in a worker and
`src/bots/syntaks-wasm.js` talks to it.

## Building

With the emscripten SDK on the path (`source ~/emsdk/emsdk_env.sh`) and a
nightly toolchain with `rust-src` and the `wasm32-unknown-emscripten` target:

```sh
RUSTFLAGS="-C target-feature=+atomics,+simd128 -C link-arg=-pthread -C link-arg=-sPROXY_TO_PTHREAD -C link-arg=-sALLOW_MEMORY_GROWTH=1 -C link-arg=-sINITIAL_MEMORY=33554432 -C panic=abort" cargo +nightly build --release -Zbuild-std=std,panic_abort --target wasm32-unknown-emscripten
```

The initial memory has to hold the net, so it goes up with it. `-C panic=abort` keeps
the engine from unwinding on a panic: without it every function that can panic
gets a landing pad, which emscripten compiles to the deprecated WebAssembly
`try` instruction, and browsers warn about it. Copy `syntaks.js` and `syntaks.wasm` from
`target/wasm32-unknown-emscripten/release/` into this folder, unmodified.
`syntaks.worker.js` is ours.

A second build, with `+relaxed-simd` added to the target features (and a
different `CARGO_TARGET_DIR`), goes in as `syntaks-relaxed.js` and
`syntaks-relaxed.wasm`. It's about 20% faster, but only browsers with relaxed
SIMD can run it. `src/bots/syntaks-wasm.js` checks for support by validating a
tiny module that uses it, and starts the worker with `?relaxed` if so; the
worker then loads that build. Browsers without SIMD at all don't get the engine.

`+simd128` selects the engine's SIMD evaluation code, about four times as fast as
without it. Every current browser supports it; `+relaxed-simd` uses a faster dot
product still, but fewer browsers do.

## Threads

The engine's search threads run on shared memory, so the page has to be
cross-origin isolated: `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` on every response (see
`quasar.conf.js` and `firebase.json`). Without it the engine isn't offered.
`credentialless` would be more lenient, but WebKit doesn't support it, so
Safari and every iPhone browser wouldn't be isolated. `require-corp` means
anything the page embeds from another origin has to opt in with a
`Cross-Origin-Resource-Policy` header or be loaded with CORS.

## stdin

emscripten services the engine's stdio on the worker's thread, which has to stay
free to start the search threads, so the engine can't wait for input there.
`syntaks.worker.js` instead gives the page a ring buffer in shared memory to
write commands to, and replaces `fd_read` for stdin on the engine's own thread
to read from it, blocking until there is input.
