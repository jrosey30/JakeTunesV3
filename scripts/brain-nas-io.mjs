/**
 * brain-nas-io.mjs — file steps for the brain trainer that survive a NAS that
 * fails for a moment.
 *
 * The trainer keeps embeddings.bin and mood-index.bin on the NAS, an SMB
 * mount. The mount now and then fails one call and is fine on the next:
 *
 *   2026-08-24  ETIMEDOUT on a close
 *   2026-08-25  EBADF on the read-back's close, then on the restore copy
 *   2026-12-14  EBADF on the close of the night's first read
 *   2026-12-26  EBUSY on the rename onto embeddings.bin (76 songs learned, lost)
 *   2026-12-29  the read-back did not start with EMBD; the file on the NAS did
 *
 * Each of those ended the night at the first failure. Nothing corrupt was
 * kept (the backup went back), but the night's work was thrown away.
 *
 * So every step here is tried a few times with a short wait before its
 * failure counts:
 *
 *   - a rename, a copy, a write: tried again only for an error that can pass
 *     (TRANSIENT_CODES). A real refusal (no such file, no permission, disk
 *     full) fails at once, as before.
 *   - a read: tried again for a passing error AND for bytes that do not
 *     parse, because a bad read and a bad file look the same from here. A
 *     file that really is bad is bad on every read, so it is still refused,
 *     a few seconds later.
 *   - the read-back after a write (readBack): it must return the exact bytes
 *     that were written (length and sha256). That is stricter than counting
 *     vectors, and it is what lets a re-read be trusted: a good answer can
 *     only be the file that was written.
 *
 * publishVerified puts the steps in the trainer's order: check the new index
 * in memory first (a bad build never reaches the NAS), write a temp file,
 * rename it over the live one, read it back, and only when the read-back
 * never comes right copy the backup over it and throw.
 *
 * Why not write to homemini's own disk first and copy to the NAS last: the
 * index is built in memory, so a local file would prove nothing the in-memory
 * check does not, and the copy to the NAS would still need this same
 * read-back. The trainer stays the only writer of these files.
 *
 * Everything is synchronous, like the trainer's write steps, and takes its
 * file system, sleep and log as options so tests run on a fake
 * (src/main/__tests__/brain-nas-io.test.ts).
 */
import * as nodeFs from 'node:fs'
import { createHash } from 'node:crypto'

/** Errors the SMB mount throws for a moment. The first three are the ones seen. */
export const TRANSIENT_CODES = new Set([
  'EBUSY', 'EBADF', 'ETIMEDOUT',
  'EAGAIN', 'EIO', 'EINTR', 'ESTALE', 'ENOTCONN', 'ECONNRESET', 'EHOSTDOWN', 'ENETDOWN',
])

/** Waits between tries, in ms. One more try than waits. */
export const READ_WAITS_MS = Object.freeze([1000, 2000, 4000, 8000])                   // 5 reads over 15 s
export const RENAME_WAITS_MS = Object.freeze([1000, 2000, 4000, 8000, 15000, 30000])   // 7 tries over 60 s
export const COPY_WAITS_MS = Object.freeze([1000, 2000, 4000, 8000])                   // 5 tries over 15 s

export function isTransient(e) {
  return !!e && typeof e.code === 'string' && TRANSIENT_CODES.has(e.code)
}

/** Block this thread for `ms`. The trainer's write steps are synchronous and nothing else runs beside them. */
export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Run `fn(attempt)` until it returns. After a failure `retryIf` accepts, wait
 * `waits[attempt]` and run it again; after the last wait, or a failure
 * `retryIf` refuses, throw that failure.
 */
export function retrySync(fn, { waits, retryIf = () => true, sleep = sleepSync, onRetry = () => {} }) {
  for (let attempt = 0; ; attempt++) {
    try { return fn(attempt) } catch (e) {
      if (attempt >= waits.length || !retryIf(e)) throw e
      onRetry(e, attempt)
      sleep(waits[attempt])
    }
  }
}

const base = (p) => String(p).split('/').pop()
const secs = (ms) => `${ms / 1000}s`
const retryLine = (what, waits, log) => (e, attempt) =>
  log(`${what} failed (${e?.message || e}) — trying again in ${secs(waits[attempt])} (try ${attempt + 2} of ${waits.length + 1})`)

/**
 * rename(from, to), tried again on a passing error.
 *
 * `landedOk`: SMB can carry a rename out and still report it failed. A later
 * try then finds `from` gone and `to` there, whatever error it gets (no such
 * file, or busy again). A caller that reads `to` back against what it wrote
 * passes `landedOk: true` and lets that read-back decide; for any other
 * caller it stays an error. Never on the first try: a temp file missing then
 * was never written.
 */
export function renameRetry(from, to, { fs = nodeFs, sleep = sleepSync, log = () => {}, waits = RENAME_WAITS_MS, landedOk = false } = {}) {
  const landed = () => landedOk && !fs.existsSync(from) && fs.existsSync(to)
  const sayLanded = () => log(`rename ${base(from)} → ${base(to)}: the temp file is gone and ${base(to)} is there — a try that reported failure went through; the read-back decides`)
  try {
    retrySync((attempt) => {
      try { fs.renameSync(from, to) } catch (e) {
        if (attempt > 0 && landed()) { sayLanded(); return }
        throw e
      }
    }, { waits, retryIf: isTransient, sleep, onRetry: retryLine(`rename ${base(from)} → ${base(to)}`, waits, log) })
  } catch (e) {
    // Out of tries on a passing error: the last try may be the one that went through.
    if (isTransient(e) && landed()) { sayLanded(); return }
    throw e
  }
}

/** copyFile(from, to), tried again on a passing error. Each try copies the whole file again. */
export function copyRetry(from, to, { fs = nodeFs, sleep = sleepSync, log = () => {}, waits = COPY_WAITS_MS } = {}) {
  retrySync(() => fs.copyFileSync(from, to),
    { waits, retryIf: isTransient, sleep, onRetry: retryLine(`copy ${base(from)} → ${base(to)}`, waits, log) })
}

/** writeFile(path, data), tried again on a passing error. Each try writes the whole file again. */
export function writeRetry(path, data, { fs = nodeFs, sleep = sleepSync, log = () => {}, waits = COPY_WAITS_MS } = {}) {
  retrySync(() => fs.writeFileSync(path, data),
    { waits, retryIf: isTransient, sleep, onRetry: retryLine(`write ${base(path)}`, waits, log) })
}

/**
 * Replace `path` with `data` by temp file + rename, both tried again on a
 * passing error. No read-back: for the small JSON files beside the indexes,
 * which the trainer rebuilds from the library if a night's copy is lost.
 */
export function replaceFile(path, data, { tmp = path + '.tmp', fs = nodeFs, sleep = sleepSync, log = () => {} } = {}) {
  writeRetry(tmp, data, { fs, sleep, log })
  renameRetry(tmp, path, { fs, sleep, log })
}

/** A read is tried again unless the file system gave a real refusal (ENOENT, EACCES…). A parse failure has no code. */
const readWorthRetrying = (e) => !(e && typeof e.code === 'string') || isTransient(e)

/**
 * Read `path` and parse it. A read error that can pass, and bytes `parse`
 * refuses, are read again; a file that is bad on every read throws `parse`'s
 * own error, as one read did before.
 */
export function readRetry(path, parse, { fs = nodeFs, sleep = sleepSync, log = () => {}, waits = READ_WAITS_MS } = {}) {
  return retrySync(() => parse(fs.readFileSync(path)),
    { waits, retryIf: readWorthRetrying, sleep, onRetry: retryLine(`read ${base(path)}`, waits, log) })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/**
 * Write `bytes` to a temp file beside `path` and rename it over `path`.
 * Returns the receipt readBack checks against: { path, length, sha256 }.
 */
export function publish(path, bytes, { tmp = path + '.tmp', fs = nodeFs, sleep = sleepSync, log = () => {} } = {}) {
  writeRetry(tmp, bytes, { fs, sleep, log })
  renameRetry(tmp, path, { fs, sleep, log, landedOk: true })
  return { path, length: bytes.length, sha256: sha256(bytes) }
}

/**
 * Read back what `publish` wrote. Passes only when the bytes parse AND are
 * the bytes that were written; anything else is read again, and after the
 * last try throws.
 */
export function readBack(receipt, parse, { fs = nodeFs, sleep = sleepSync, log = () => {}, waits = READ_WAITS_MS } = {}) {
  return retrySync(() => {
    const buf = fs.readFileSync(receipt.path)
    const parsed = parse(buf)
    if (buf.length !== receipt.length || sha256(buf) !== receipt.sha256) {
      throw new Error(`${base(receipt.path)}: the read-back is not the bytes that were written (read ${buf.length} bytes, wrote ${receipt.length})`)
    }
    return parsed
  }, { waits, retryIf: readWorthRetrying, sleep, onRetry: retryLine(`read-back of ${base(receipt.path)}`, waits, log) })
}

/**
 * The trainer's write of a live index.
 *
 *   1. `parse(bytes)` and `accept(parsed)` in memory. A build that does not
 *      parse, or that the caller's check refuses (accept returns the reason),
 *      is refused here: `onRefuse(error)`, then it throws. The NAS is not
 *      written and the live file stays.
 *   2. temp file + rename (publish). A rename that never goes through throws
 *      and nothing is restored: the temp file is still there, so the live
 *      file is still last night's. (A rename that went through but said it
 *      failed is caught by `landedOk` and goes on to 3.)
 *   3. read back (readBack): the exact bytes that passed 1, or it throws.
 *   4. only when 3 never comes right: `onFail(error)`, copy `backup` over
 *      `path`, throw the error. A restore copy that fails for good throws its
 *      own error, as it did before.
 *
 * Returns the parsed read-back.
 */
export function publishVerified(path, bytes, { parse, accept = () => null, backup = path + '.bak', tmp = path + '.train.tmp', onRefuse = () => {}, onFail = () => {}, fs = nodeFs, sleep = sleepSync, log = () => {} }) {
  const io = { fs, sleep, log }
  try {
    const refusal = accept(parse(bytes))
    if (refusal) throw new Error(refusal)
  } catch (e) {
    onRefuse(e)
    throw e
  }
  const receipt = publish(path, bytes, { ...io, tmp })
  try {
    return readBack(receipt, parse, io)
  } catch (e) {
    onFail(e)
    copyRetry(backup, path, io)
    throw e
  }
}
