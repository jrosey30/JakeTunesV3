/**
 * The nightly brain trainer writes embeddings.bin and mood-index.bin on the
 * NAS (an SMB mount) and reads them straight back (scripts/brain-nas-io.mjs).
 *
 * The mount fails for a moment now and then, and one such moment used to cost
 * the whole night:
 *   2026-08-25  the read-back's close threw EBADF, then the restore copy did too
 *   2026-12-14  the first read's close threw EBADF
 *   2026-12-26  EBUSY on the rename, after 76 songs were learned
 *   2026-12-29  the read-back returned bytes that did not start with EMBD;
 *               the file on the NAS was right
 *
 * Every test runs on a fake file system that fails where it is told to. No
 * disk, no clock, synthetic vectors only.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isTransient, retrySync, sleepSync, renameRetry, copyRetry, readRetry, replaceFile, publish, readBack, publishVerified,
  READ_WAITS_MS, RENAME_WAITS_MS, COPY_WAITS_MS,
} from '../../../scripts/brain-nas-io.mjs'

const DIM = 4
const REC = 4 + DIM * 4

/** A small EMBD blob: `ids` vectors, each filled with its id plus `salt`. */
function blob(ids: number[], salt = 0): Buffer {
  const buf = Buffer.alloc(12 + ids.length * REC)
  buf.write('EMBD', 0, 4, 'ascii'); buf.writeUInt16LE(1, 4); buf.writeUInt16LE(DIM, 6); buf.writeUInt32LE(ids.length, 8)
  let off = 12
  for (const id of ids) {
    buf.writeUInt32LE(id, off); off += 4
    for (let j = 0; j < DIM; j++) { buf.writeFloatLE(id + salt + j / 10, off); off += 4 }
  }
  return buf
}

/** The trainer's parser in small: the same two refusals (bad magic, truncated read). */
function parse(buf: Buffer): { dim: number; map: Map<number, number> } {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'EMBD') throw new Error('embeddings.bin: bad magic')
  const dim = buf.readUInt16LE(6), count = buf.readUInt32LE(8), rec = 4 + dim * 4
  if (buf.length < 12 + count * rec) throw new Error('truncated read')
  const map = new Map<number, number>()
  for (let i = 0, off = 12; i < count; i++, off += rec) map.set(buf.readUInt32LE(off), buf.readFloatLE(off + 4))
  return { dim, map }
}

const fsError = (code: string, what = 'op'): Error =>
  Object.assign(new Error(`${code}: fault, ${what}`), { code })

type Op = 'read' | 'write' | 'rename' | 'copy'
/** A fault runs in place of the real call. It throws, or returns bytes (a read), or returns nothing to let the call go on. */
type Fault = (fs: FakeFs, ...args: string[]) => Buffer | void

class FakeFs {
  files = new Map<string, Buffer>()
  calls: Record<Op, number> = { read: 0, write: 0, rename: 0, copy: 0 }
  faults: Record<Op, Fault[]> = { read: [], write: [], rename: [], copy: [] }
  slept: number[] = []
  said: string[] = []

  constructor(files: Record<string, Buffer> = {}) { for (const [p, b] of Object.entries(files)) this.files.set(p, b) }
  /** What the helpers are given in place of node:fs, a real sleep and the log. */
  get io() { return { fs: this, sleep: (ms: number) => { this.slept.push(ms) }, log: (line: string) => { this.said.push(line) } } }
  fail(op: Op, ...faults: Fault[]) { this.faults[op].push(...faults); return this }

  private must(p: string): Buffer {
    const b = this.files.get(p)
    if (!b) throw fsError('ENOENT', p)
    return b
  }
  existsSync = (p: string) => this.files.has(p)
  readFileSync = (p: string) => {
    this.calls.read++
    const out = this.faults.read.shift()?.(this, p)
    return out ?? Buffer.from(this.must(p))
  }
  writeFileSync = (p: string, data: Buffer) => {
    this.calls.write++
    this.faults.write.shift()?.(this, p)
    this.files.set(p, Buffer.from(data))
  }
  renameSync = (from: string, to: string) => {
    this.calls.rename++
    this.faults.rename.shift()?.(this, from, to)
    this.files.set(to, this.must(from)); this.files.delete(from)
  }
  copyFileSync = (from: string, to: string) => {
    this.calls.copy++
    this.faults.copy.shift()?.(this, from, to)
    this.files.set(to, Buffer.from(this.must(from)))
  }
}

const throws = (code: string): Fault => () => { throw fsError(code) }
const returns = (bytes: Buffer): Fault => () => bytes
const forever = (f: Fault, n = 50): Fault[] => Array.from({ length: n }, () => f)

const EMB = '/nas/embeddings.bin'
const BAK = EMB + '.bak'
const TMP = EMB + '.train.tmp'
const OLD = blob([1, 2, 3])
const NEW = blob([1, 2, 3, 4], 0.5)
const GARBAGE = Buffer.alloc(OLD.length, 0)

/** A NAS holding last night's brain and its backup, as the trainer leaves it before a write. */
const nas = () => new FakeFs({ [EMB]: OLD, [BAK]: OLD })
const sameBytes = (fs: FakeFs, path: string, want: Buffer) => assert.ok(fs.files.get(path)?.equals(want), `${path} holds the expected bytes`)

describe('which faults pass', () => {
  it('the ones the mount has thrown at the trainer are passing faults', () => {
    for (const code of ['EBUSY', 'EBADF', 'ETIMEDOUT']) assert.equal(isTransient(fsError(code)), true, code)
  })
  it('a missing file, a refusal and a full disk are not', () => {
    for (const code of ['ENOENT', 'EACCES', 'EPERM', 'ENOSPC', 'EROFS']) assert.equal(isTransient(fsError(code)), false, code)
    assert.equal(isTransient(new Error('embeddings.bin: bad magic')), false)
    assert.equal(isTransient(null), false)
  })
  it('the waits are short: a bad night adds about a minute, never an hour', () => {
    const sum = (a: readonly number[]) => a.reduce((n, x) => n + x, 0)
    assert.ok(sum(READ_WAITS_MS) <= 30_000 && READ_WAITS_MS.length >= 3)
    assert.ok(sum(RENAME_WAITS_MS) <= 90_000 && RENAME_WAITS_MS.length >= 4)
    assert.ok(sum(COPY_WAITS_MS) <= 30_000 && COPY_WAITS_MS.length >= 3)
  })
  it('retrySync gives up after the last wait and throws the last error', () => {
    let n = 0
    assert.throws(() => retrySync(() => { n++; throw new Error(`try ${n}`) }, { waits: [1, 2], sleep: () => {} }), /try 3/)
    assert.equal(n, 3)
  })
})

describe('the rename onto the live file', () => {
  it('refused once (2026-12-26: EBUSY), it goes through on the next try', () => {
    const fs = new FakeFs({ [EMB]: OLD, [TMP]: NEW }).fail('rename', throws('EBUSY'))
    renameRetry(TMP, EMB, fs.io)
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.existsSync(TMP), false)
    assert.deepEqual(fs.slept, [RENAME_WAITS_MS[0]])
    assert.equal(fs.said.length, 1, 'the retry is in the log')
    assert.match(fs.said[0], /EBUSY/)
  })
  it('refused every time, it fails with the mount\'s own error and the live file is untouched', () => {
    const fs = new FakeFs({ [EMB]: OLD, [TMP]: NEW }).fail('rename', ...forever(throws('EBUSY')))
    assert.throws(() => renameRetry(TMP, EMB, fs.io), /EBUSY/)
    sameBytes(fs, EMB, OLD)
    assert.equal(fs.calls.rename, RENAME_WAITS_MS.length + 1)
    assert.deepEqual(fs.slept, [...RENAME_WAITS_MS])
  })
  it('refused for a real reason, it is not tried again', () => {
    const fs = new FakeFs({ [EMB]: OLD, [TMP]: NEW }).fail('rename', throws('EACCES'))
    assert.throws(() => renameRetry(TMP, EMB, fs.io), /EACCES/)
    assert.equal(fs.calls.rename, 1)
    assert.deepEqual(fs.slept, [])
  })
  it('reported failed but carried out: the next try finds the temp file gone, and a caller that reads back may go on', () => {
    const landsThenThrows: Fault = (f, from, to) => { f.files.set(to, f.files.get(from)!); f.files.delete(from); throw fsError('ETIMEDOUT') }
    const fs = new FakeFs({ [EMB]: OLD, [TMP]: NEW }).fail('rename', landsThenThrows)
    renameRetry(TMP, EMB, { ...fs.io, landedOk: true })
    sameBytes(fs, EMB, NEW)
  })
  it('carried out, reported failed, then refused as busy on every later try: still done for a caller that reads back', () => {
    const landsThenThrows: Fault = (f, from, to) => { f.files.set(to, f.files.get(from)!); f.files.delete(from); throw fsError('ETIMEDOUT') }
    const fs = new FakeFs({ [EMB]: OLD, [TMP]: NEW }).fail('rename', landsThenThrows, ...forever(throws('EBUSY')))
    renameRetry(TMP, EMB, { ...fs.io, landedOk: true })
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.rename, 2, 'the second try sees it is done')
  })
  it('carried out on the very last try, which also reports failure: still done for a caller that reads back', () => {
    const landsThenThrows: Fault = (f, from, to) => { f.files.set(to, f.files.get(from)!); f.files.delete(from); throw fsError('ETIMEDOUT') }
    const fs = new FakeFs({ [EMB]: OLD, [TMP]: NEW }).fail('rename', ...forever(throws('EBUSY'), RENAME_WAITS_MS.length), landsThenThrows)
    renameRetry(TMP, EMB, { ...fs.io, landedOk: true })
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.rename, RENAME_WAITS_MS.length + 1)
  })
  it('the same, for a caller that does not read back, is still an error', () => {
    const landsThenThrows: Fault = (f, from, to) => { f.files.set(to, f.files.get(from)!); f.files.delete(from); throw fsError('ETIMEDOUT') }
    const fs = new FakeFs({ [EMB]: OLD, [TMP]: NEW }).fail('rename', landsThenThrows)
    assert.throws(() => renameRetry(TMP, EMB, fs.io), /ENOENT/)
  })
  it('a temp file that was never there is an error on the first try, read back or not', () => {
    const fs = new FakeFs({ [EMB]: OLD })
    assert.throws(() => renameRetry(TMP, EMB, { ...fs.io, landedOk: true }), /ENOENT/)
    assert.equal(fs.calls.rename, 1)
  })
})

describe('saving a JSON file beside the indexes', () => {
  const DESC = '/nas/brain-descriptors.json'
  it('a write and a rename that each fail once still leave the new file in place', () => {
    const fs = new FakeFs({ [DESC]: Buffer.from('{"1":"old"}') }).fail('write', throws('EBADF')).fail('rename', throws('EBUSY'))
    replaceFile(DESC, '{"1":"new"}', fs.io)
    assert.equal(fs.files.get(DESC)!.toString(), '{"1":"new"}')
    assert.equal(fs.existsSync(DESC + '.tmp'), false)
    assert.equal(fs.said.length, 2)
  })
  it('a disk that is full fails at once and the old file stays', () => {
    const fs = new FakeFs({ [DESC]: Buffer.from('{"1":"old"}') }).fail('write', throws('ENOSPC'))
    assert.throws(() => replaceFile(DESC, '{"1":"new"}', fs.io), /ENOSPC/)
    assert.equal(fs.files.get(DESC)!.toString(), '{"1":"old"}')
    assert.equal(fs.calls.write, 1)
  })
})

describe('reading an index', () => {
  it('a first read that does not start with EMBD (2026-12-29) is read again, and the good read is used', () => {
    const fs = nas().fail('read', returns(GARBAGE))
    assert.equal(readRetry(EMB, parse, fs.io).map.size, 3)
    assert.equal(fs.calls.read, 2)
    assert.match(fs.said[0], /bad magic/)
  })
  it('a first read whose close throws EBADF (2026-12-14) is read again', () => {
    const fs = nas().fail('read', throws('EBADF'))
    assert.equal(readRetry(EMB, parse, fs.io).map.size, 3)
    assert.equal(fs.calls.read, 2)
  })
  it('a short read is read again', () => {
    const fs = nas().fail('read', returns(OLD.subarray(0, OLD.length - REC)))
    assert.equal(readRetry(EMB, parse, fs.io).map.size, 3)
  })
  it('a file that really is bad is still refused, after every try', () => {
    const fs = new FakeFs({ [EMB]: GARBAGE })
    assert.throws(() => readRetry(EMB, parse, fs.io), /bad magic/)
    assert.equal(fs.calls.read, READ_WAITS_MS.length + 1)
    assert.deepEqual(fs.slept, [...READ_WAITS_MS])
  })
  it('a missing file is not waited for', () => {
    const fs = new FakeFs()
    assert.throws(() => readRetry(EMB, parse, fs.io), /ENOENT/)
    assert.equal(fs.calls.read, 1)
  })
})

describe('the read-back', () => {
  it('passes only on the bytes that were written', () => {
    const fs = nas()
    const receipt = publish(EMB, NEW, { ...fs.io, tmp: TMP })
    assert.equal(readBack(receipt, parse, fs.io).map.size, 4)
    fs.files.set(EMB, blob([1, 2, 3, 4], 0.75))                 // parses, same size, other vectors
    assert.throws(() => readBack(receipt, parse, fs.io), /not the bytes that were written/)
  })
  it('a write to the temp file that fails for a moment is written again', () => {
    const fs = nas().fail('write', throws('EBADF'))
    publish(EMB, NEW, { ...fs.io, tmp: TMP })
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.write, 2)
  })
})

describe('publish, read back, restore', () => {
  const opts = (fs: FakeFs, extra: Record<string, unknown> = {}) => ({ ...fs.io, parse, tmp: TMP, backup: BAK, ...extra })

  it('a clean night: the new index is live, the backup is not touched', () => {
    const fs = nas()
    const check = publishVerified(EMB, NEW, opts(fs))
    assert.equal(check.map.size, 4)
    sameBytes(fs, EMB, NEW); sameBytes(fs, BAK, OLD)
    assert.equal(fs.calls.copy, 0)
    assert.deepEqual(fs.slept, [])
    assert.deepEqual(fs.said, [])
  })

  it('2026-12-29: the read-back is bad once and right the second time, so the night\'s work is kept', () => {
    const fs = nas().fail('read', returns(GARBAGE))
    let failed = 0
    publishVerified(EMB, NEW, opts(fs, { onFail: () => { failed++ } }))
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.copy, 0, 'the backup is not restored')
    assert.equal(failed, 0)
  })

  it('2026-08-25: the read-back\'s close throws EBADF once, and the night\'s work is kept', () => {
    const fs = nas().fail('read', throws('EBADF'))
    publishVerified(EMB, NEW, opts(fs))
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.copy, 0)
  })

  it('2026-12-26: the rename is refused once, and the night\'s work is kept', () => {
    const fs = nas().fail('rename', throws('EBUSY'))
    publishVerified(EMB, NEW, opts(fs))
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.copy, 0)
  })

  it('a stale read of last night\'s file is read again', () => {
    const fs = nas().fail('read', returns(OLD))
    publishVerified(EMB, NEW, opts(fs))
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.copy, 0)
  })

  it('the file on the NAS really is bad: every read says so, the backup is restored, and the run fails', () => {
    const corruptsOnTheWay: Fault = (f, from) => { f.files.set(from, GARBAGE) }       // the rename then lands garbage
    const fs = nas().fail('rename', corruptsOnTheWay)
    const failures: string[] = []
    assert.throws(() => publishVerified(EMB, NEW, opts(fs, { onFail: (e: Error) => failures.push(e.message) })), /bad magic/)
    sameBytes(fs, EMB, OLD)
    assert.equal(fs.calls.read, READ_WAITS_MS.length + 1, 'read as many times as allowed before giving up')
    assert.equal(fs.calls.copy, 1, 'restored once')
    assert.equal(failures.length, 1)
    assert.match(failures[0], /bad magic/)
  })

  it('the NAS holds an index that parses but is not the one written: restored, and the run fails', () => {
    const swapsIt: Fault = (f, from) => { f.files.set(from, blob([1, 2, 3, 4], 0.75)) }
    const fs = nas().fail('rename', swapsIt)
    assert.throws(() => publishVerified(EMB, NEW, opts(fs)), /not the bytes that were written/)
    sameBytes(fs, EMB, OLD)
  })

  it('the restore copy fails once (2026-08-25: EBADF) and is tried again', () => {
    const corruptsOnTheWay: Fault = (f, from) => { f.files.set(from, GARBAGE) }
    const fs = nas().fail('rename', corruptsOnTheWay).fail('copy', throws('EBADF'))
    assert.throws(() => publishVerified(EMB, NEW, opts(fs)), /bad magic/)
    sameBytes(fs, EMB, OLD)
    assert.equal(fs.calls.copy, 2)
  })

  it('a rename that went through but said it failed, then says busy: the read-back passes and the night\'s work is kept', () => {
    const landsThenThrows: Fault = (f, from, to) => { f.files.set(to, f.files.get(from)!); f.files.delete(from); throw fsError('ETIMEDOUT') }
    const fs = nas().fail('rename', landsThenThrows, ...forever(throws('EBUSY')))
    assert.equal(publishVerified(EMB, NEW, opts(fs)).map.size, 4)
    sameBytes(fs, EMB, NEW)
    assert.equal(fs.calls.copy, 0)
  })

  it('a rename that went through with bad bytes and said it failed is still read back, and the backup restored', () => {
    const landsGarbageThenThrows: Fault = (f, from, to) => { f.files.set(to, GARBAGE); f.files.delete(from); throw fsError('ETIMEDOUT') }
    const fs = nas().fail('rename', landsGarbageThenThrows, ...forever(throws('EBUSY')))
    assert.throws(() => publishVerified(EMB, NEW, opts(fs)), /bad magic/)
    sameBytes(fs, EMB, OLD)
    assert.equal(fs.calls.copy, 1)
  })

  it('a read-back that throws EBADF on every try ends in a restore, and the run fails with that error', () => {
    const fs = nas().fail('read', ...forever(throws('EBADF')))
    let failed = 0
    assert.throws(() => publishVerified(EMB, NEW, opts(fs, { onFail: () => { failed++ } })), /EBADF/)
    sameBytes(fs, EMB, OLD)
    assert.equal(fs.calls.read, READ_WAITS_MS.length + 1)
    assert.equal(failed, 1)
  })

  it('a restore copy that fails for good fails the run with the copy\'s own error, as before', () => {
    const corruptsOnTheWay: Fault = (f, from) => { f.files.set(from, GARBAGE) }
    const fs = nas().fail('rename', corruptsOnTheWay).fail('copy', ...forever(throws('EBADF')))
    let failed = 0
    assert.throws(() => publishVerified(EMB, NEW, opts(fs, { onFail: () => { failed++ } })), /EBADF/)
    assert.equal(fs.calls.copy, COPY_WAITS_MS.length + 1)
    assert.equal(failed, 1, 'the verify failure was reported before the restore was tried')
  })

  it('an index that does not parse is refused before the NAS is written at all', () => {
    const fs = nas()
    const torn = NEW.subarray(0, NEW.length - REC)                // header says 4, bytes cover 3
    const refused: string[] = []
    assert.throws(() => publishVerified(EMB, torn, opts(fs, { onRefuse: (e: Error) => refused.push(e.message), onFail: () => assert.fail('nothing to restore') })), /truncated/)
    assert.equal(refused.length, 1, 'the caller is told, so its log still says VERIFY FAILED')
    assert.equal(fs.calls.write + fs.calls.rename + fs.calls.copy, 0)
    sameBytes(fs, EMB, OLD)
  })

  it('an index the caller\'s own check refuses (fewer vectors than at the start) is refused before the NAS is written', () => {
    const fs = nas()
    const accept = (c: { map: Map<number, number> }) => c.map.size < 3 ? `verify failed: count=${c.map.size}` : null
    assert.throws(() => publishVerified(EMB, blob([1, 2]), opts(fs, { accept })), /verify failed: count=2/)
    assert.equal(fs.calls.write + fs.calls.rename + fs.calls.copy, 0)
    sameBytes(fs, EMB, OLD)
  })

  it('a rename that never goes through leaves last night\'s file live and restores nothing', () => {
    const fs = nas().fail('rename', ...forever(throws('EBUSY')))
    assert.throws(() => publishVerified(EMB, NEW, opts(fs)), /EBUSY/)
    sameBytes(fs, EMB, OLD)
    assert.equal(fs.calls.copy, 0)
  })
})

describe('on a real disk, with nothing faked', () => {
  it('writes, reads back and leaves no temp file; a build that does not parse changes nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jt-brain-nas-io-'))
    try {
      const live = join(dir, 'embeddings.bin')
      writeFileSync(live, OLD); writeFileSync(live + '.bak', OLD)
      assert.equal(publishVerified(live, NEW, { parse }).map.size, 4)
      assert.ok(readFileSync(live).equals(NEW))
      assert.equal(existsSync(live + '.train.tmp'), false)
      assert.throws(() => publishVerified(live, GARBAGE, { parse }), /bad magic/)
      assert.ok(readFileSync(live).equals(NEW))
      assert.equal(readRetry(live, parse).map.size, 4)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('sleepSync waits', () => {
    const t0 = performance.now()
    sleepSync(30)
    assert.ok(performance.now() - t0 >= 25)
  })
})

describe('the trainer uses them', () => {
  const src = readFileSync(join(import.meta.dirname, '..', '..', '..', 'scripts', 'brain-trainer.mjs'), 'utf8')
  const code = src.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')

  it('no bare rename or copy is left in it', () => {
    assert.equal(/\brenameSync\(/.test(code), false, 'renameSync( is still called')
    assert.equal(/\bcopyFileSync\(/.test(code), false, 'copyFileSync( is still called')
  })
  it('every write of the main index goes through the one publish, read back, restore step', () => {
    assert.equal(/writeEmb\(EMB\b/.test(code), false, 'writeEmb(EMB is still called directly')
    assert.equal((code.match(/publishEmb\(map, /g) || []).length, 5, 'reembed-all, reembed-artists, tempo, meaning and the nightly write')
    assert.match(code, /publishVerified\(EMB, /)
  })
  it('both mood-index writes read back against what was written', () => {
    assert.equal((code.match(/readBackEmb\(MOOD\)/g) || []).length, 2)
  })
  it('the descriptor files are saved through the retrying temp file and rename', () => {
    assert.equal((code.match(/saveJson\(DESC, desc\)/g) || []).length, 5)
    assert.match(code, /saveJson\(DESC_NEXT, next\)/)
    assert.equal(/writeFileSync\(DESC/.test(code), false)
  })
  it('a refusal before the write and a failed read-back both log VERIFY FAILED', () => {
    assert.match(code, /onRefuse: \(e\) => log\(`\$\{label\}VERIFY FAILED —`/)
    assert.match(code, /onFail: \(e\) => log\(`\$\{label\}VERIFY FAILED —`/)
  })
  it('the mood candidate is read back too', () => {
    assert.match(code, /writeEmb\(out, cmap\)\s+readBackEmb\(out\)/)
  })
  it('no state file is read with a bare JSON.parse(readFileSync(...))', () => {
    assert.equal(/JSON\.parse\(readFileSync\((?!ENV\b)/.test(code), false)
  })
  it('every read of an index is a retrying read', () => {
    assert.match(code, /function readEmb\(path\) \{\s*return readRetry\(/)
  })
})
