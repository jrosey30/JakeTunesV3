# Save bench

What one library save costs the **main process**, measured the same way for the save as it was
before Project Fluidity Step 3 and as it is now. (The renderer's half is the renderer rig's
`scenarios/library-save.mjs`.)

```bash
node tools/save-bench/build.mjs                                  # the real modules, type-stripped into .out/js
node tools/save-bench/make-fixtures.mjs <a library.json>         # a COPY, as-is (~15k) and scaled to 30k / 50k
E=$(node -e "console.log(require('electron'))")
ELECTRON_RUN_AS_NODE=1 $E tools/save-bench/before.mjs tools/save-bench/.out/fixtures/library-15k.json 6
ELECTRON_RUN_AS_NODE=1 $E tools/save-bench/after.mjs  tools/save-bench/.out/fixtures/library-15k.json 6
```

Both run under Electron 30's own runtime (Node 20.16 / V8 12.4), like the app's main process, and
write only in a temp folder. `.out/` is gitignored: the fixtures are copies of a real library.

- **before.mjs**: a step-for-step replay of the old `saveLibraryImpl` + NAS mirror (index.ts at
  `cf70cdbc`) over the real helper modules: the library arrives as objects (deserialized on main),
  and every parse, stringify, hash and encode runs on the main thread.
- **after.mjs**: the real `library-save.ts` with the real save worker thread: the bytes arrive, main
  forwards them, the worker does the rest. Also: the first `libraryCache.get()` after a save (now a
  lazy re-read) and the older objects path (the renderer's fallback).

Per save (`harness.mjs`): main-thread stalls over 4 ms (a 1 ms heartbeat) and the longest; wall
time to the answer and until the NAS copy settles; CPU (all threads); GC; peak RSS above the start
(all threads, so the worker's heap counts).

Measure one run at a time, at normal priority (never under `~/bin/jt-heavy`: background QoS
roughly triples every timing).
