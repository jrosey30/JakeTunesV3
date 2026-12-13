// The iPod menu (2026-12-13). Jake: "move ipod section under radio. just call it
// iPod. and from there it is an interactive menu that brings you to each ipod
// playlist as we know them today. sub playlists need a new way of appearing on
// the ipod page subtly but easy to find", then "the top 1000....however. should
// be the exception to the rule".
//
// The pure rules are common/ipod-menu.ts; the wiring is read from the source.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  IPOD_MENU_VIEW, ipodMenuRows, ipodDeviceOf, ipodWords, ipodMenuKey, backToMenuKey, cameFromMenu,
  ipodSubPlaylists, menuHighlight, IPOD_PHOTO, IPOD_PHOTO_LCD, lcdBox, keepInView,
} from '../../common/ipod-menu.ts'
import { ipodSidebarRows, TOP_1000_PLAYLIST_ID } from '../../common/sidebar-ipods.ts'
import { ipodListPlaylistId } from '../../common/ipod-list-doc.ts'

const read = (p: string): string => readFileSync(join(import.meta.dirname, '..', '..', p), 'utf-8')
const all = (): boolean => true

const ORIGINAL = { id: 'orig-1111', name: 'Original', color: '#c0c0c0', primary: true }
const PUNK = { id: 'punk-2222', name: 'punkPod', color: 'red', primary: false }
const LISTS = [
  { id: 'punk-2222', name: 'punkPod', color: 'red', ids: [1, 2], registered: true },
  { id: 'band-3333', name: 'iBandcamp', color: null, ids: [3] },
  { id: 'cls-4444', name: 'Classic', color: null, ids: [4] },
]

describe('the menu: every iPod but the Top 1000, in the old section\'s order', () => {
  it('the Top 1000 is the exception: never a menu row', () => {
    const rows = ipodSidebarRows({ role: 'hub', devices: [ORIGINAL, PUNK], lists: LISTS, top1000Ids: [1], inLibrary: all })
    const menu = ipodMenuRows(rows)
    assert.ok(!menu.some((r) => r.playlistId === TOP_1000_PLAYLIST_ID))
    assert.deepEqual(menu.map((r) => r.name), ['Classic', 'iBandcamp', 'punkPod'])
  })
  it('a pinned list keeps the place the section gave it', () => {
    const rows = ipodSidebarRows({ role: 'replica', devices: [], lists: LISTS, top1000Ids: null, inLibrary: all, pinned: [ipodListPlaylistId('punk-2222')] })
    assert.deepEqual(ipodMenuRows(rows).map((r) => r.name), ['punkPod', 'Classic', 'iBandcamp'])
  })
  it('no lists: an empty menu', () => {
    assert.deepEqual(ipodMenuRows(ipodSidebarRows({ devices: [], lists: [], top1000Ids: null, inLibrary: all })), [])
  })
})

describe('which iPod a row is, in words', () => {
  const hub = ipodSidebarRows({ role: 'hub', devices: [ORIGINAL, PUNK], lists: LISTS, top1000Ids: [1], inLibrary: all })
  it('device keys: "top1000" for the Original, the list id otherwise', () => {
    assert.equal(ipodDeviceOf(hub[0]), 'top1000')
    assert.equal(ipodDeviceOf(hub.find((r) => r.name === 'punkPod')!), 'punk-2222')
  })
  it('the Original: its own name with the Top 1000 beside it, written as "Top 1000"', () => {
    assert.deepEqual(ipodWords(hub[0], null), { device: 'top1000', ipodName: 'Original', setName: 'Top 1000' })
    const replica = ipodSidebarRows({ role: 'replica', devices: [], lists: [], top1000Ids: null, inLibrary: all })
    assert.deepEqual(ipodWords(replica[0], null), { device: 'top1000', ipodName: 'The Original', setName: 'Top 1000' })
  })
  it('any other iPod: the list\'s name, written under the iPod\'s own name when the registry has one', () => {
    const punk = hub.find((r) => r.name === 'punkPod')!
    assert.deepEqual(ipodWords(punk, 'punkPod 2'), { device: 'punk-2222', ipodName: 'punkPod', setName: 'punkPod 2' })
    assert.deepEqual(ipodWords(punk, '  '), { device: 'punk-2222', ipodName: 'punkPod', setName: 'punkPod' })
  })
})

describe('the keys, as an iPod\'s own menu', () => {
  it('Up and Down move one row and stop at the ends', () => {
    assert.deepEqual(ipodMenuKey('Down', 0, 3), { kind: 'move', at: 1 })
    assert.deepEqual(ipodMenuKey('Down', 2, 3), { kind: 'move', at: 2 })
    assert.deepEqual(ipodMenuKey('Up', 1, 3), { kind: 'move', at: 0 })
    assert.deepEqual(ipodMenuKey('Up', 0, 3), { kind: 'move', at: 0 })
  })
  it('Return and Right open the highlighted row', () => {
    assert.deepEqual(ipodMenuKey('Return', 1, 3), { kind: 'open', at: 1 })
    assert.deepEqual(ipodMenuKey('Right', 2, 3), { kind: 'open', at: 2 })
  })
  it('an out-of-range highlight is brought back before it moves or opens', () => {
    assert.deepEqual(ipodMenuKey('Return', 9, 3), { kind: 'open', at: 2 })
    assert.deepEqual(ipodMenuKey('Down', -4, 3), { kind: 'move', at: 1 })
  })
  it('an empty menu and every other key: nothing', () => {
    assert.deepEqual(ipodMenuKey('Down', 0, 0), { kind: 'none' })
    assert.deepEqual(ipodMenuKey('Return', 0, 0), { kind: 'none' })
    for (const k of ['Left', 'Space', 'A', 'Escape', 'Backspace']) assert.deepEqual(ipodMenuKey(k, 0, 3), { kind: 'none' }, k)
  })
  it('back to the menu: Left and Delete (Escape is the keyboard host\'s, through useEscape)', () => {
    for (const k of ['Left', 'Backspace', 'Delete']) assert.equal(backToMenuKey(k), true, k)
    for (const k of ['Right', 'Up', 'Down', 'Return', 'Space', 'Escape', 'A']) assert.equal(backToMenuKey(k), false, k)
  })
  it('only when Back lands on the menu', () => {
    assert.equal(cameFromMenu({ view: IPOD_MENU_VIEW }), true)
    assert.equal(cameFromMenu({ view: 'songs' }), false)
    assert.equal(cameFromMenu(null), false)
  })
  it('coming back, the highlight is on the iPod you left; a gone iPod puts it on the first row', () => {
    const rows = [{ device: 'a' }, { device: 'b' }, { device: 'c' }]
    assert.equal(menuHighlight(rows, 'b'), 1)
    assert.equal(menuHighlight(rows, 'zz'), 0)
    assert.equal(menuHighlight(rows, null), 0)
    assert.equal(menuHighlight([], 'a'), 0)
  })
})

describe('the playlists on an iPod\'s page: defaults, On-The-Go, then the rest as homemini serves them', () => {
  const d = (id: string, name: string, kind: 'set' | 'default' = 'default') => ({ id, name, kind })
  const s = (id: string, name: string, source: 'jake' | 'on-the-go' | 'cast' | 'brain', extra: { waiting?: boolean; hold?: unknown } = {}) =>
    ({ id, name, source, waiting: extra.waiting ?? false, hold: (extra.hold ?? null) as never })
  it('the order, and the iPod\'s own list is never one of them', () => {
    const got = ipodSubPlaylists(
      [d('workout-sync', 'punkPod', 'set'), d('default-top-25', 'Top 25 Most Played'), d('default-starred', 'Starred')],
      [s('g', 'Gym', 'jake'), s('o1', 'On-The-Go 1', 'on-the-go'), s('a', 'Approved', 'brain'), s('o2', 'On-The-Go 2', 'on-the-go')],
    )
    assert.deepEqual(got.map((p) => p.name), ['Top 25 Most Played', 'Starred', 'On-The-Go 1', 'On-The-Go 2', 'Gym', 'Approved'])
    assert.deepEqual(got.map((p) => p.kind), ['default', 'default', 'on-the-go', 'on-the-go', 'own', 'other'])
  })
  it('Jake\'s own say whether they are waiting or held', () => {
    const got = ipodSubPlaylists([], [s('g', 'Gym', 'jake', { waiting: true }), s('h', 'Held', 'jake', { hold: { kind: 'name-taken', name: 'x' } })])
    assert.deepEqual(got.map((p) => [p.waiting, p.held]), [[true, false], [false, true]])
  })
  it('none: nothing', () => {
    assert.deepEqual(ipodSubPlaylists([d('workout-sync', 'punkPod', 'set')], []), [])
  })
})

describe('the wiring', () => {
  const sidebar = read('renderer/components/sidebar/Sidebar.tsx')
  const library = sidebar.slice(sidebar.indexOf('const libraryItems'), sidebar.indexOf('\n]', sidebar.indexOf('const libraryItems')))
  it('LIBRARY has an "iPod" row right after Full Sets, on its own line', () => {
    assert.match(library, /\{ label: 'Full Sets', view: 'concerts' \},\n(?:.*\n)*? {2}\{ label: 'iPod', view: 'ipod-menu' \},\n/)
    assert.ok(library.indexOf("view: 'ipod-menu'") > library.indexOf("view: 'concerts'"))
    assert.ok(library.indexOf("view: 'ipod-menu'") < library.indexOf("view: 'genres'"))
  })
  it('no iPODS section; the Top 1000 keeps its own row, drawn right after the iPod row', () => {
    assert.doesNotMatch(sidebar, /title="iPODS"/)
    assert.doesNotMatch(sidebar, /\['ipods', \(/)
    assert.match(sidebar, /item\.view === 'ipod-menu' && top1000Row/)
    assert.doesNotMatch(sidebar, /IpodPlaylistsTree|IpodDisclosure/)
  })
  it('the sidebar still says which iPods there are, for the menu, the pages and "Add to iPod Playlist"', () => {
    assert.match(sidebar, /publishIpods\(/)
    assert.match(sidebar, /rememberIpod\(/)
    assert.match(sidebar, /<IpodWatch /)
  })
  it('the menu page is a view, routed, named for Back, and found by Go Anywhere', () => {
    assert.match(read('renderer/types.ts'), /'ipod-menu'/)
    assert.match(read('renderer/components/MainContent.tsx'), /case 'ipod-menu': viewElement = <IpodMenuView \/>/)
    assert.match(read('renderer/utils/albumBackLabel.ts'), /'ipod-menu': '← iPod'/)
    assert.match(read('renderer/goAnywhere.ts'), /\{ title: 'iPod', view: 'ipod-menu'/)
  })
  it('the menu page: titled iPod, keys through the keyboard host, highlight follows the mouse, opens the iPod\'s page', () => {
    const v = read('renderer/views/IpodMenuView.tsx')
    assert.match(v, />iPod</)
    assert.match(v, /useKeyLayer\('ipod-menu'/)
    assert.match(v, /ipodMenuKey\(eventKeyName\(e\)/)
    assert.match(v, /onMouseEnter=/)
    assert.match(v, /VIEW_SMART_PLAYLIST', id: row\.playlistId/)
    assert.doesNotMatch(v, /addEventListener\('key/)
  })
  it('an iPod\'s page: back to the menu through history, and its playlists in one quiet line', () => {
    const v = read('renderer/views/SmartPlaylistView.tsx')
    assert.match(v, /useIpodMenuBack\(/)
    assert.match(v, /<IpodPlaylistLine /)
    const back = read('renderer/hooks/useIpodMenuBack.ts')
    assert.match(back, /cameFromMenu\(backTo\)/)
    assert.match(back, /useEscape\('ipod-menu-back'/)
    assert.match(back, /goBack\(\)/)
    const line = read('renderer/components/IpodPlaylistLine.tsx')
    assert.match(line, /ipodSubPlaylists\(/)
    assert.match(line, /if \(!items\.length\) return null/)
    assert.match(line, /setOpenIpodPlaylist\(/)
  })
})

describe('the menu on Jake\'s iPod photo (2026-12-13: "put the screen on this image and really blend it in")', () => {
  it('the photo is 1864 × 2000; its lit LCD is x 548–1269, y 101–684', () => {
    assert.deepEqual(IPOD_PHOTO, { width: 1864, height: 2000 })
    assert.deepEqual([IPOD_PHOTO_LCD.x, IPOD_PHOTO_LCD.y, IPOD_PHOTO_LCD.right, IPOD_PHOTO_LCD.bottom], [548, 101, 1269, 684])
  })
  it('the screen is placed by percentages of the photo, so it scales with it', () => {
    const b = lcdBox()
    const pct = (v: string): number => Number(v.replace('%', ''))
    assert.ok(Math.abs(pct(b.left) - 29.40) < 0.01, b.left)
    assert.ok(Math.abs(pct(b.top) - 5.05) < 0.01, b.top)
    assert.ok(Math.abs(pct(b.width) - 38.68) < 0.01, b.width)
    assert.ok(Math.abs(pct(b.height) - 29.15) < 0.01, b.height)
    assert.ok(pct(b.left) + pct(b.width) <= 100 && pct(b.top) + pct(b.height) <= 100, 'inside the photo')
    // Corners ~14px at full size, as a share of the photo's width (cqw of the photo).
    assert.ok(Math.abs(b.radiusCqw - (14 / 1864) * 100) < 1e-9)
  })
  it('the highlighted row stays in view inside the screen', () => {
    // a row below the window: scroll so its bottom is the window's bottom
    assert.equal(keepInView({ rowTop: 300, rowHeight: 50, scrollTop: 0, viewHeight: 250 }), 100)
    // above: its top is the window's top
    assert.equal(keepInView({ rowTop: 50, rowHeight: 50, scrollTop: 120, viewHeight: 250 }), 50)
    // already in view: nothing moves
    assert.equal(keepInView({ rowTop: 100, rowHeight: 50, scrollTop: 50, viewHeight: 250 }), 50)
  })
  it('the page loads the photo from this Mac at run time (never from the repo) and keeps today\'s screen without it', () => {
    const v = read('renderer/views/IpodMenuView.tsx')
    assert.match(v, /useIpodMenuPhoto\(\)/)
    assert.match(v, /photo \? /)
    assert.doesNotMatch(v, /assets\/.*ipod-menu-photo/)
    assert.match(read('renderer/ipodMenuPhoto.ts'), /ipodMenuPhoto\?\.\(\)/)
    assert.match(read('preload/index.ts'), /ipcRenderer\.invoke\('ipod-menu-photo:get'\)/)
    assert.match(read('main/index.ts'), /registerIpodMenuPhotoIpc\(ipc, app\.getPath\('userData'\)\)/)
  })
})

describe('the Top 1000 row', () => {
  it('has no count (2026-12-13, Jake: "no shit this has 1000 songs")', () => {
    const src = read('renderer/components/sidebar/Sidebar.tsx')
    const at = src.indexOf('const top1000Row =')
    assert.ok(at > 0)
    const row = src.slice(at, src.indexOf('\n  ))', at))
    assert.match(row, /<SidebarItem/)
    assert.doesNotMatch(row, /\bbadge=/)
  })
})
