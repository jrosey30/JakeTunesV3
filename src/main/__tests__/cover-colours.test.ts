import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCoverColourStore } from '../cover-colours.ts'

async function scratch(): Promise<{ file: string; done: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'jt-colours-'))
  return { file: join(dir, 'cover-colours.json'), done: () => rm(dir, { recursive: true, force: true }) }
}

test('a learned colour is there after a relaunch', async () => {
  const s = await scratch()
  try {
    const a = createCoverColourStore({ file: s.file, saveDelayMs: 60_000 })
    assert.equal(await a.learn({ abcdef123456: '3896d6', other_hash_1: 'FFFFFF' }), 2)
    await a.flush()
    const b = createCoverColourStore({ file: s.file })
    assert.deepEqual(await b.all(), { abcdef123456: '3896D6', other_hash_1: 'FFFFFF' })
  } finally { await s.done() }
})

test('the same colour again is not a change and writes nothing; a corrected one is', async () => {
  const s = await scratch()
  try {
    const a = createCoverColourStore({ file: s.file, saveDelayMs: 60_000 })
    await a.learn({ abcdef123456: '3896D6' }); await a.flush()
    const before = await readFile(s.file, 'utf-8')
    assert.equal(await a.learn({ abcdef123456: '3896d6' }), 0)
    await a.flush()
    assert.equal(await readFile(s.file, 'utf-8'), before)
    assert.equal(await a.learn({ abcdef123456: '101010' }), 1)
    await a.flush()
    assert.equal((await a.all()).abcdef123456, '101010')
  } finally { await s.done() }
})

test('junk is refused: not a hash, not a colour, not a table', async () => {
  const s = await scratch()
  try {
    const a = createCoverColourStore({ file: s.file })
    assert.equal(await a.learn({ '../../etc': 'FFFFFF', abcdef123456: 'red', abc: 'FFFFFF', goodhash99: 12 }), 0)
    assert.equal(await a.learn(['abcdef123456', 'FFFFFF']), 0)
    assert.equal(await a.learn(null), 0)
    assert.deepEqual(await a.all(), {})
  } finally { await s.done() }
})

test('a torn file is an empty table; the cap drops the oldest learned', async () => {
  const s = await scratch()
  try {
    await writeFile(s.file, '{"v":1,"colours":{"abcdef1234')
    const a = createCoverColourStore({ file: s.file, max: 3 })
    assert.deepEqual(await a.all(), {})
    await a.learn({ hash0001: '000001', hash0002: '000002', hash0003: '000003' })
    await a.learn({ hash0001: '0000FF' })          // corrected: now the newest
    await a.learn({ hash0004: '000004' })
    assert.deepEqual(Object.keys(await a.all()).sort(), ['hash0001', 'hash0003', 'hash0004'])
  } finally { await s.done() }
})
