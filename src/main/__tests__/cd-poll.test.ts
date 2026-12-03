/**
 * The sidebar's CD poll (main/cd-poll.ts, Project Fluidity P4-3): `drutil status`, a new process,
 * ran every 2.5 s all day. It now runs when /Volumes changes, or when the last answer is 30 s old.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCdPoll, CD_ANSWER_MAX_AGE_MS } from '../cd-poll.ts'

function rig(start = 'Macintosh HD\nJAKE IPOD') {
  let vols: string | null = start
  let t = 1_000_000
  let looks = 0
  let answer = { hasCd: false }
  const poll = createCdPoll({ volumes: async () => vols, detect: async () => { looks++; await new Promise((r) => setTimeout(r, 5)); return answer }, now: () => t })
  return {
    poll, looks: () => looks,
    set: (v: string | null) => { vols = v }, wait: (ms: number) => { t += ms }, answer: (a: { hasCd: boolean }) => { answer = a },
  }
}

describe('the CD poll', () => {
  test('a minute of 2.5 s polls with nothing changing: the drive is asked twice, not 24 times', async () => {
    const r = rig()
    for (let i = 0; i < 24; i++) { await r.poll(); r.wait(2500) }
    assert.equal(r.looks(), 2)
  })

  test('a disc that mounts is seen on the next poll', async () => {
    const r = rig()
    await r.poll(); r.wait(2500)
    r.answer({ hasCd: true })
    r.set('Macintosh HD\nJAKE IPOD\nAudio CD')
    assert.deepEqual(await r.poll(), { hasCd: true })
    assert.equal(r.looks(), 2)
  })

  test('a disc taken out is seen on the next poll', async () => {
    const r = rig('Macintosh HD\nAudio CD')
    r.answer({ hasCd: true })
    await r.poll(); r.wait(2500)
    r.answer({ hasCd: false })
    r.set('Macintosh HD')
    assert.deepEqual(await r.poll(), { hasCd: false })
  })

  test('asks that arrive together share one look', async () => {
    const r = rig()
    await Promise.all([r.poll(), r.poll(), r.poll()])
    assert.equal(r.looks(), 1)
  })

  test('when /Volumes cannot be read, every poll asks the drive (as before)', async () => {
    const r = rig()
    r.set(null)
    await r.poll(); await r.poll(); await r.poll()
    assert.equal(r.looks(), 3)
  })

  test('an answer older than the safety net is asked again', async () => {
    const r = rig()
    await r.poll(); r.wait(CD_ANSWER_MAX_AGE_MS)
    await r.poll()
    assert.equal(r.looks(), 2)
  })

  test('the CD handler goes through it on the Mac', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const src = readFileSync(join(here, '..', 'ipc', 'cd-ipc.ts'), 'utf-8')
    assert.match(src, /const pollCd = createCdPoll\(/)
    assert.match(src, /ipc\.handle\('check-cd-drive', \(\) => pollCd\(\)/)
  })
})
