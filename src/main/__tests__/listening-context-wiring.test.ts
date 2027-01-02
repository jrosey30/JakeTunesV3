/**
 * Which music Jake chooses (Brief 278): the switch, the way into the usage log, and the window's half
 * run for real (renderer/listening.ts) with a pretend preload. Songs are made up.
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listeningContextOn, registerListeningContext, tellListeningContext, LISTENING_EVENTS, LISTENING_ON, LISTENING_SWITCH_FILE } from '../listening-context.ts'
import { createUsageStore, CURRENT_FILE } from '../usage-log-store.ts'
import { scrubEvent } from '../../common/usage-log.ts'
import { actEvent, listenEvent, type ListenEvent } from '../../common/listening-context.ts'

const SRC = join(import.meta.dirname, '../..')
const read = (p: string): string => readFileSync(join(SRC, p), 'utf8')
const tmp: string[] = []
const dir = (): string => { const d = mkdtempSync(join(tmpdir(), 'jt-listening-')); tmp.push(d); return d }
afterEach(() => { for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true }) })

const NOW = Date.parse('2030-01-01T12:10:00Z')
const id = (n: number): string => `0a1b2c3d-0000-4000-8000-${String(n).padStart(12, '0')}`
const EVENT = listenEvent({
  startedAt: Date.parse('2030-01-01T12:00:00Z'), occ: id(1), id: 5, sel: 'playlist', selId: `ipod-list-${id(9)}`, from: 'ipod', cause: 'tap', pick: id(2),
  hand: true, end: 'finished', dur: 200, heard: 199, pos: 200, seek: true, shuf: true, rep: 'all', prev: 4, run: id(3), rec: `rs-${id(8)}`, ev: id(7),
})

describe('this Mac\'s switch', () => {
  test('only a file that says on, and never in a dev-review run', () => {
    const d = dir()
    const f = join(d, 'listening-context')
    assert.equal(listeningContextOn(f, {}), false, 'no file')
    for (const [text, want] of [['on', true], ['on\n', true], ['off', false], ['', false], ['ON', false], ['on please', false], [`on${' '.repeat(100)}`, false]] as const) {
      writeFileSync(f, text)
      assert.equal(listeningContextOn(f, {}), want, JSON.stringify(text))
    }
    writeFileSync(f, 'on')
    assert.equal(listeningContextOn(f, { JT_DEV_REVIEW: '1' }), false, 'dev review')
    chmodSync(f, 0)
    assert.equal(listeningContextOn(f, {}), false, 'unreadable')
    mkdirSync(join(d, 'folder'))
    assert.equal(listeningContextOn(join(d, 'folder'), {}), false)
    assert.match(LISTENING_SWITCH_FILE, /\.config\/jaketunes\/listening-context$/)
  })
  test('the window is told only when it is on', () => {
    const sent: string[] = []
    tellListeningContext((c) => sent.push(c), () => false)
    assert.deepEqual(sent, [])
    tellListeningContext((c) => sent.push(c), () => true)
    assert.deepEqual(sent, [LISTENING_ON])
  })
})

describe('the way into the usage log', () => {
  const rig = (): { send: (batch: unknown, sender?: string) => void; lines: unknown[]; sw: { on: boolean } } => {
    const lines: unknown[] = []
    const sw = { on: true }
    let handler: ((e: { sender: string }, batch: unknown) => void) | null = null
    registerListeningContext<string>({
      on: (channel, h) => { assert.equal(channel, LISTENING_EVENTS); handler = h },
      ours: (s) => s === 'app', write: (e) => lines.push(e), enabled: () => sw.on,
    })
    return { send: (batch, sender = 'app') => handler!({ sender }, batch), lines, sw }
  }
  test('on: kept. Off, another page, not a list, too long: nothing. The switch is read each time', () => {
    const r = rig()
    r.send([EVENT])
    assert.deepEqual(r.lines, [EVENT])
    r.send([EVENT], 'someone-else'); r.send(EVENT); r.send(null); r.send(Array(201).fill(EVENT))
    r.sw.on = false
    r.send([EVENT])
    assert.equal(r.lines.length, 1)
    r.sw.on = true
    r.send([EVENT])
    assert.equal(r.lines.length, 2)
  })
  test('a bad one is dropped, its neighbours stay; only this kind of event comes in', () => {
    const r = rig()
    r.send([null, { ...EVENT, kind: 'play' }, { ...EVENT, detail: { ...EVENT.detail, title: 'Made Up' } }, actEvent('star', 5, NOW)])
    assert.deepEqual(r.lines, [EVENT, actEvent('star', 5, NOW)])
  })
})

describe('the usage log keeps it whole', () => {
  test('on disk: the time the song started, and every key as it was', async () => {
    const d = dir()
    const store = createUsageStore({ dir: d, device: 'test', build: 'test', now: () => NOW, post: async () => ({ status: 200 }) } as Parameters<typeof createUsageStore>[0])
    store.log(EVENT)
    store.log(actEvent('remove', 8, NOW, { from: 'playlist', undo: true }))
    await store.flush()
    assert.ok(readdirSync(d).includes(CURRENT_FILE))
    const lines = readFileSync(join(d, CURRENT_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as ListenEvent)
    assert.deepEqual(lines, [EVENT, actEvent('remove', 8, NOW, { from: 'playlist', undo: true })])
    assert.equal(lines[0]!.t, '2030-01-01T12:00:00.000Z')
  })
  test('the ids are let through only here: another kind, another key or anything longer is still hidden', () => {
    const hidden = (kind: string, detail: Record<string, unknown>): unknown => Object.values(scrubEvent({ kind, name: 'x', detail }, NOW)!.detail ?? {})[0]
    assert.equal(hidden('listen', { occ: id(1) }), id(1))
    assert.equal(hidden('play', { occ: id(1) }), '[secret]')
    assert.equal(hidden('listen', { note: id(1) }), '[secret]')
    assert.equal(hidden('listen', { occ: `${id(1)}abcdef` }), '[secret]')
    assert.equal(hidden('listen', { selId: 'Zq9_'.repeat(10) }), '[secret]')
    assert.equal(hidden('listen', { token: id(1) }), undefined)
  })
})

describe('the window\'s half', () => {
  test('off: no message, whatever happens. On: one message with everything, and the last song at the end', async (t) => {
    const sent: unknown[][] = []
    let say: (() => void) | null = null
    const g = globalThis as unknown as { window?: unknown }
    g.window = { electronAPI: { listeningContext: (b: unknown[]) => sent.push(b), onListeningContext: (cb: () => void) => { say = cb } } }
    t.after(() => { delete g.window })
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW })
    const w = await import('../../renderer/listening.ts')
    const base = { dur: 200, queue: [{ id: 1 }, { id: 2 }], shuffle: false, repeat: 'off' as const }
    const play = (): void => {
      w.lookAtPlayer({ ...base, id: null, playing: false, pos: 0, index: -1, queue: [], plays: [] })
      w.noteStart({ id: 1 }, { sel: 'song', from: 'songs' })
      w.lookAtPlayer({ ...base, id: 1, playing: true, pos: 0, index: 0, plays: [1] })
      w.noteStart({ id: 2 }, { sel: 'song', from: 'songs' })
      w.lookAtPlayer({ ...base, id: 2, playing: true, pos: 0, index: 1, plays: [2, 1] })
      w.noteAct('star', [1, 2])
      w.noteAct('add', Array.from({ length: 101 }, (_, i) => i + 1))
      w.noteQueued([{ id: 1 }], 'next'); w.noteControl('next'); w.noteEnding('tape'); w.noteAutoPause()
      t.mock.timers.tick(5000)
    }
    assert.equal(w.listeningOn(), false)
    play()
    w.finishListening()
    assert.deepEqual(sent, [])

    // Main speaks when the page has loaded, after the watcher's first look: it looks again at once, or the
    // first song he taps has nothing before it and its reason is lost (found in the rig, 2026-12-30).
    const looks: boolean[] = []
    const off = w.whenListeningStarts(() => { looks.push(w.listeningOn()) })
    const gone = w.whenListeningStarts(() => { looks.push(false) })
    gone()
    assert.deepEqual(looks, [])
    say!()
    say!()
    assert.deepEqual(looks, [true])
    off()
    assert.equal(w.listeningOn(), true)
    play()
    assert.equal(sent.length, 1)
    assert.deepEqual((sent[0] as ListenEvent[]).map((e) => [e.name, e.detail['id'], e.detail['cause'] ?? e.detail['act']]),
      [['listen.context', 1, 'tap'], ['listen.act', 1, 'star'], ['listen.act', 2, 'star']])
    w.finishListening()
    assert.deepEqual((sent[1] as ListenEvent[]).map((e) => [e.detail['id'], e.detail['end']]), [[2, 'interrupted']])
  })
})

describe('where it hangs', () => {
  const PROTECTED = [
    'renderer/context/PlaybackContext.tsx', 'renderer/context/LibraryContext.tsx', 'renderer/hooks/useAudio.ts', 'renderer/hooks/useVirtualScroll.ts',
    'renderer/components/playback/NowPlaying.tsx', 'renderer/views/GenresView.tsx', 'renderer/views/CDImportView.tsx', 'renderer/views/DeviceView.tsx',
  ]
  test('no protected file knows about it', () => {
    for (const f of PROTECTED) assert.doesNotMatch(read(f), /listening-context|useListeningContext|noteStart|noteAct|noteQueued|\/listening'/, f)
  })
  test('the watcher asks one question first, sets no state, and is mounted once', () => {
    const hook = read('renderer/useListeningContext.ts')
    assert.match(hook, /useEffect\(\(\) => \{\s*if \(!listeningOn\(\)\) return/)
    assert.match(hook, /whenListeningStarts\(\(\) => look\(seen\.current\)\)/)
    assert.doesNotMatch(hook, /useState|useReducer|dispatch|forceUpdate/)
    assert.equal(read('renderer/App.tsx').match(/useListeningContext\(/g)?.length, 1)
  })
  test('nothing waits for it: one-way in the preload, optional in the window', () => {
    assert.match(read('preload/index.ts'), /listeningContext: \(events: unknown\[\]\): void => \{ ipcRenderer\.send\('listening-context:events', events\) \}/)
    assert.match(read('renderer/listening.ts'), /window\.electronAPI\.listeningContext\?\.\(batch\)/)
  })
  /** Every start in a file has its note on the lines just above it. */
  const STARTS = [
    'utils/libraryMenus.ts', 'components/SongTable.tsx', 'components/TrackGridView.tsx', 'components/HomeHero.tsx', 'components/HomeShelves.tsx', 'components/HomeMonthRow.tsx',
    'components/HomeShows.tsx', 'components/MadeForYou.tsx', 'components/MusicManChat.tsx', 'components/GoAnywhere.tsx', 'components/IpodProposalsPanel.tsx', 'components/AiMusicSection.tsx', 'components/BandcampImportToast.tsx',
    'components/yir/YirStory.tsx', 'components/yir/YirPage.tsx', 'components/playback/QueuePanel.tsx', 'components/playback/SearchPanel.tsx', 'components/playback/Toolbar.tsx',
    'components/playback/NowPlayingActions.tsx', 'components/sidebar/AlbumArtPanel.tsx', 'components/sidebar/Sidebar.tsx',
    'views/AlbumDetailView.tsx', 'views/AlbumsView.tsx', 'views/ArtistDetailView.tsx', 'views/ArtistsView.tsx', 'views/ConcertsView.tsx', 'views/ConcertDetailView.tsx', 'views/MixDetailView.tsx',
    'views/MixtapeView.tsx', 'views/NewForYouView.tsx', 'views/PlaylistView.tsx', 'views/SmartPlaylistView.tsx', 'views/RockDnaView.tsx', 'views/IpodPlaylistView.tsx',
  ]
  test('every place a song is started from leaves a note first', () => {
    const calls = /\b(?:playTrack|pt)\([^)]/
    for (const f of STARTS) {
      const lines = read(`renderer/${f}`).split('\n')
      lines.forEach((l, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(l) || !calls.test(l)) return
        // SongTable leaves the note for a page's own playFrom.
        if (f === 'views/IpodPlaylistView.tsx' && l.includes('playFrom=')) return
        assert.match(lines.slice(Math.max(0, i - 4), i + 1).join('\n'), /noteStart\(/, `${f}:${i + 1}`)
      })
    }
  })
  test('there is no other place', () => {
    const found = new Set<string>()
    const walk = (d: string): void => {
      for (const e of readdirSync(join(SRC, 'renderer', d), { withFileTypes: true })) {
        const p = d ? `${d}/${e.name}` : e.name
        if (e.isDirectory()) walk(p)
        else if (/\.tsx?$/.test(e.name) && read(`renderer/${p}`).split('\n').some((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && /\b(?:playTrack|pt)\((?!\))/.test(l) && !/track: Track|:\s*\(/.test(l))) found.add(p)
      }
    }
    walk('')
    const known = new Set([...STARTS, 'hooks/useAudio.ts', 'components/playback/NowPlaying.tsx'])
    assert.deepEqual([...found].filter((f) => !known.has(f)), [])
  })
  test('what starts by itself is never called a tap', () => {
    assert.match(read('renderer/components/yir/YirStory.tsx'), /cause: force \? 'tap' : 'auto'/)
    const tb = read('renderer/components/playback/Toolbar.tsx')
    for (const l of tb.split('\n').filter((x) => x.includes('noteStart('))) assert.match(l, /cause: 'auto'/)
  })
})
