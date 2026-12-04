/**
 * The environment every Python the app starts runs in.
 *
 * Python writes a bytecode cache (`__pycache__/*.pyc`) next to every module it
 * imports. The app's scripts live inside its signed bundle
 * (`JakeTunes.app/Contents/Resources/core`), so the first iPod sync after an
 * install left `core/__pycache__/ipod_artwork.cpython-314.pyc` there, and
 * `codesign --verify --deep --strict` then failed with "a sealed resource is
 * missing or invalid / file added" (2026-12-04, the installed app and the
 * update gate's rollback copy both). The app still ran; every later signature
 * check, and the rollback copy, did not.
 *
 * PYTHONDONTWRITEBYTECODE=1 stops the writes (the same as `python -B`). It is
 * an environment variable, so it reaches every child Python starts too, and it
 * goes through wrappers like `taskpolicy -b` and `nice`.
 *
 * Every spawn / execFile / execSync of Python in src/main passes
 * `env: pythonEnv()`; python-no-bytecode.test.ts fails the build when one
 * doesn't.
 */
export function pythonEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, PYTHONDONTWRITEBYTECODE: '1' }
}
