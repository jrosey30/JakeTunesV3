/**
 * A declare's merged file always imports, and when the import queue doesn't take it the
 * declare says so at once (2026-12-13).
 *
 * The merge wrote every run to the same `<show> — Full Set.m4a`, and the import queue
 * remembers each path it handled for the whole session (sessionHandledPaths). A second
 * declare of a show in one session (after a failed one, say) could never import its file,
 * and the declare only learned that from its 5-minute wait for a track by that title.
 * The merge now names each run's file on its own (live-set-merge.ts fullSetFileName), and
 * the declare waits for its own queue item: done is the track, anything else is one line.
 *
 * Synthetic everything: a fake electronAPI, made-up paths.
 */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./live-set-declare-test-hooks.mjs', import.meta.url)

type ImportAnswer = { ok: boolean; track?: Record<string, unknown>; dupe?: { matchedTitle: string; matchedArtist: string }; error?: string }
let mergedPaths: string[] = []
let importAnswer: (srcPath: string, id: number) => ImportAnswer
const saved: Array<{ key: string; entry: { mergedTrackId: number } }> = []
const cleaned: string[] = []

;(globalThis as unknown as { window: unknown }).window = {
  // unref'd: a declare still waiting on its 5-minute backstop mustn't hold the run open.
  setTimeout: (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref(); return t },
  clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  electronAPI: {
    liveSetMerge: async () => ({ ok: true, mergedPath: mergedPaths.shift(), cues: [{ trackId: 1, startMs: 0, durationMs: 1000 }, { trackId: 2, startMs: 1000, durationMs: 1000 }], totalDurationMs: 2000 }),
    importResolvePaths: async (paths: string[]) => ({ ok: true, paths }),
    importTrack: async (srcPath: string, id: number) => importAnswer(srcPath, id),
    deleteInboxSource: async () => ({ ok: true }),
    saveLiveSet: async (key: string, entry: { mergedTrackId: number }) => { saved.push({ key, entry }); return { ok: true } },
    ensureConcertPoster: async () => ({ ok: false, error: 'not in this test' }),
    liveSetCleanup: async (p: string) => { cleaned.push(p); return { ok: true } },
  },
}

const { declareLiveSet } = await import('../../renderer/liveSetDeclare.ts')
const { enqueueFiles, getQueueState } = await import('../../renderer/importQueue.ts')

const SHOW = { albumKey: 'test band|||test show', name: 'Test Show', artist: 'Test Band' }
const songs = [1, 2].map((n) => ({ id: n, title: `Song ${n}`, artist: 'Test Band', album: 'Test Show', trackNumber: n, trackCount: 2, duration: 1000, path: `:iPod_Control:Music:F00:S${n}.m4a` }))
let nextId = 5000
const landed = (srcPath: string): ImportAnswer => ({ ok: true, track: { id: nextId++, title: 'Test Show — Full Set', album: 'Test Show (Live Set)', artist: 'Test Band', path: srcPath } })

async function idle(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const s = getQueueState()
    if (!s.workerRunning && !s.items.some((it) => it.status === 'pending' || it.status === 'running')) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('queue never went idle')
}

beforeEach(() => {
  importAnswer = landed
  saved.length = 0
  cleaned.length = 0
})

test('a second declare of a show in one session lands, on the track its own queue item imported', { timeout: 5000 }, async () => {
  mergedPaths = ['/scratch/Test Show — Full Set a1.m4a', '/scratch/Test Show — Full Set b2.m4a']
  const first = await declareLiveSet({ ...SHOW, tracks: songs as never })
  const second = await declareLiveSet({ ...SHOW, tracks: songs as never })
  assert.notEqual(first.mergedTrackId, second.mergedTrackId)
  assert.deepEqual(saved.map((s) => s.entry.mergedTrackId), [first.mergedTrackId, second.mergedTrackId])
})

test('the queue has already handled the merged file\'s path this session: the declare fails at once, in one line', { timeout: 5000 }, async () => {
  const path = '/scratch/Test Show — Full Set same.m4a'
  await enqueueFiles([path], 'alac', { quiet: true })   // an earlier declare's file, handled this session
  await idle()
  mergedPaths = [path]
  await assert.rejects(declareLiveSet({ ...SHOW, tracks: songs as never }), /Full Set/)
  assert.equal(saved.length, 0)
})

test('the queue skips the file as already in the library: the declare fails at once, in one line', { timeout: 5000 }, async () => {
  mergedPaths = ['/scratch/Test Show — Full Set c3.m4a']
  importAnswer = () => ({ ok: true, dupe: { matchedTitle: 'Test Show — Full Set', matchedArtist: 'Test Band' } })
  await assert.rejects(declareLiveSet({ ...SHOW, tracks: songs as never }), (err: Error) => {
    assert.match(err.message, /already in the library/)
    assert.doesNotMatch(err.message, /in time/)
    return true
  })
  assert.equal(saved.length, 0)
})

test('the import fails: the declare fails at once with the reason, and leaves no Retry behind', { timeout: 5000 }, async () => {
  mergedPaths = ['/scratch/Test Show — Full Set d4.m4a']
  importAnswer = () => ({ ok: false, error: 'disk full' })
  await assert.rejects(declareLiveSet({ ...SHOW, tracks: songs as never }), /disk full/)
  await idle()
  assert.equal(getQueueState().items.some((i) => i.srcPath === '/scratch/Test Show — Full Set d4.m4a'), false, 'the failed item left the queue')
  assert.deepEqual(cleaned, ['/scratch/Test Show — Full Set d4.m4a'], 'the scratch file is cleaned up')
})
