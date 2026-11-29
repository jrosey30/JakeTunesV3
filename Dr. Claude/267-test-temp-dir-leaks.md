# Brief 267 — Tests leave their temp folders behind

## Why

2026-11-28: the MacBook's per-user temp folder (`getconf DARWIN_USER_TEMP_DIR`)
held 510 `b265-cache-*` / `b265-cap-*` folders, 48 GB, and the disk nearly
filled. `src/main/__tests__/sync-convert-cache.test.ts` makes a folder with
`mkdtemp(join(tmpdir(), …))` per test and never removes it; one test writes two
600,000,000-byte files of zeros into its folder, so every `npm test` (the
pre-commit hook, every session's run) left 1.2 GB.

Many other test files make temp folders the same way and never remove them.
They are small (bytes to a few MB each), but they add up: the folder held
thousands of `spool-*`, `preload-*`, `jt-guard-*`, `jt-publish-*`,
`jt-ipod-ipc-*`, `jt-ipod-pl-*` folders.

## Pre-flight

- What the 600 MB test asserts: `pruneToCap(dir, 1, …)` (a 1 GB cap) on two
  600 MB files removes the older. The cache code reads sizes with `stat().size`
  only (`listCache`), never the bytes, so a sparse file of the same size tests
  the same thing.
- Node's test runner runs each test file in its own process, so a root `after`
  hook in a file only sees that file's folders.

## What changes

1. `src/main/__tests__/temp-dirs.ts` (new, not a test file): `tempDir(prefix)`
   and `tempDirSync(prefix)` make the folder the old way and remember it; a
   root `after` hook, registered when the module loads, removes every folder
   the file made once all its tests finish, passed or failed. A
   `process.on('exit')` fallback covers a test that exits the process.
2. `sync-convert-cache.test.ts`: folders through `tempDir`; the cache's files
   are made sparse (`writeFile('')` + `truncate(bytes)`), so the 600 MB files
   take no disk at all while the test runs. Sizes and assertions unchanged.
3. The files behind the other prefixes seen leaking move to `tempDir` /
   `tempDirSync` with no other change: `audio-write-guard`,
   `import-publish-finished`, `ipod-onboarding-ipc`, `ipod-playlist-screens`,
   `stream-spool`, `overnight-preload`.

## What NOT to change

- No production code. No assertion, size or timing in any test.
- The other ~160 test files that call `mkdtemp` under `tmpdir()` write small
  files; they can move to `tempDir` as they are touched.

## Done looks like

- The seven files pass (151 tests) and leave no folder in the temp dir
  (counted before and after: equal). The old `stream-spool.test.ts` left 8
  folders a run; the new one leaves none.
- A 600 MB sparse file reads as 600,000,000 bytes and takes 0 KB (`du`).
