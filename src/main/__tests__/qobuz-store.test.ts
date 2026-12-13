/**
 * The Qobuz window (Jake, 2026-12-13): "turn record store search into qobuz
 * window like we have bandcamp … qobuz when on qobuz, 'add by link' is always
 * present. we change it to download by link … it automatically gets the url
 * from whichever album im on on qobuz and it downloads it then and there".
 *
 * The sidebar's STORE is Qobuz, Bandcamp and Downloads. Qobuz and Bandcamp are
 * the real sites in the same embedded window. Qobuz's header has a Download
 * button that reads the page the window is on and queues it.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { qobuzDownloadTarget, qobuzSearchUrl, qobuzPageName, QOBUZ_HOME } from '../../common/qobuz-page.ts'
import { isAllowedQobuzNavUrl } from '../url-safety.ts'

const SRC = join(import.meta.dirname, '..', '..')
const src = (p: string): string => readFileSync(join(SRC, p), 'utf-8')
const code = (p: string): string => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('which Qobuz pages can be downloaded', () => {
  it('an album, a track or a playlist in the web player', () => {
    assert.deepEqual(qobuzDownloadTarget('https://play.qobuz.com/album/0634904086831'), { mediaType: 'album', id: '0634904086831' })
    assert.deepEqual(qobuzDownloadTarget('https://play.qobuz.com/album/xpzaqd1ugyx9b'), { mediaType: 'album', id: 'xpzaqd1ugyx9b' })
    assert.deepEqual(qobuzDownloadTarget('https://play.qobuz.com/track/12345678'), { mediaType: 'track', id: '12345678' })
    assert.deepEqual(qobuzDownloadTarget('https://play.qobuz.com/playlist/2051234'), { mediaType: 'playlist', id: '2051234' })
    assert.deepEqual(qobuzDownloadTarget('https://play.qobuz.com/album/0634904086831?tab=x#y'), { mediaType: 'album', id: '0634904086831' })
    assert.deepEqual(qobuzDownloadTarget('https://play.qobuz.com/album/0634904086831/'), { mediaType: 'album', id: '0634904086831' })
  })
  it('an album on the store, with its locale and slug, and an open.qobuz.com link', () => {
    assert.deepEqual(qobuzDownloadTarget('https://www.qobuz.com/us-en/album/ok-computer-oknotok-1997-2017-radiohead/0634904086831'), { mediaType: 'album', id: '0634904086831' })
    assert.deepEqual(qobuzDownloadTarget('https://www.qobuz.com/gb-en/album/some-record-band/xpzaqd1ugyx9b'), { mediaType: 'album', id: 'xpzaqd1ugyx9b' })
    assert.deepEqual(qobuzDownloadTarget('https://open.qobuz.com/album/0634904086831'), { mediaType: 'album', id: '0634904086831' })
    assert.deepEqual(qobuzDownloadTarget('https://open.qobuz.com/track/12345678'), { mediaType: 'track', id: '12345678' })
  })
  it('nothing else: home, search, an artist, a label, a sub-page of an album, another site', () => {
    for (const u of [
      QOBUZ_HOME,
      'https://play.qobuz.com/discover',
      'https://play.qobuz.com/search/all',
      'https://play.qobuz.com/artist/36819',
      'https://play.qobuz.com/label/1234',
      'https://play.qobuz.com/album/similar/0634904086831',
      'https://play.qobuz.com/album/0634904086831/stories/',
      'https://play.qobuz.com/album/',
      'https://www.qobuz.com/us-en/search?q=radiohead',
      'https://www.qobuz.com/us-en/interpreter/radiohead/download-streaming-albums',
      'https://www.qobuz.com/us-en/album/0634904086831',
      'https://evil.example/album/0634904086831',
      'https://play.qobuz.com.evil.example/album/0634904086831',
      'http://play.qobuz.com/album/0634904086831',
      'https://play.qobuz.com/album/abc$def',
      'not a url',
      '',
    ]) assert.equal(qobuzDownloadTarget(u), null, u)
  })
})

describe('a search on Qobuz', () => {
  it('the store’s own search address (www.qobuz.com/us-en/search?q=…, checked on the site 2026-12-13)', () => {
    assert.equal(qobuzSearchUrl('Radiohead OK Computer'), 'https://www.qobuz.com/us-en/search?q=Radiohead%20OK%20Computer')
    assert.equal(qobuzSearchUrl('  AC/DC & Friends  '), 'https://www.qobuz.com/us-en/search?q=AC%2FDC%20%26%20Friends')
  })
  it('no words: the start page', () => {
    assert.equal(qobuzSearchUrl('   '), QOBUZ_HOME)
    assert.equal(QOBUZ_HOME, 'https://play.qobuz.com/')
  })
})

describe('what a Qobuz download is called in Downloads', () => {
  it('the page’s title, without the site’s own words', () => {
    assert.equal(qobuzPageName('OK Computer - Radiohead | Qobuz', 'album'), 'OK Computer - Radiohead')
    assert.equal(qobuzPageName('OK Computer, Radiohead - Qobuz', 'album'), 'OK Computer, Radiohead')
    assert.equal(qobuzPageName('OK Computer by Radiohead - Download and listen to the album', 'album'), 'OK Computer by Radiohead')
  })
  it('a title that says nothing: what it is', () => {
    assert.equal(qobuzPageName('Qobuz', 'album'), 'Qobuz album')
    assert.equal(qobuzPageName('', 'track'), 'Qobuz song')
    assert.equal(qobuzPageName(undefined, 'playlist'), 'Qobuz playlist')
  })
})

describe('the Qobuz window may go only to Qobuz', () => {
  it('Qobuz and its sub-sites, https only', () => {
    for (const u of [QOBUZ_HOME, 'https://www.qobuz.com/us-en/search?q=x', 'https://open.qobuz.com/album/1', 'https://qobuz.com/']) assert.equal(isAllowedQobuzNavUrl(u), true, u)
    for (const u of ['http://play.qobuz.com/', 'https://evil.example/', 'https://qobuz.com.evil.example/', 'https://notqobuz.com/', 'file:///etc/passwd', 'javascript:alert(1)']) assert.equal(isAllowedQobuzNavUrl(u), false, u)
  })
})

describe('one embedded window, two stores', () => {
  const shared = code('main/store-window.ts')
  it('Bandcamp and Qobuz both use the shared window, each on its own cookie jar', () => {
    assert.match(code('main/bandcamp-integration/index.ts'), /registerStoreWindow\(/)
    const q = code('main/qobuz-store/index.ts')
    assert.match(q, /registerStoreWindow\(/)
    assert.match(q, /partition: QOBUZ_PARTITION/)
    assert.match(q, /home: QOBUZ_HOME/)
    assert.match(q, /allowNav: isAllowedQobuzNavUrl/)
    assert.match(src('main/qobuz-store/partition.ts'), /export const QOBUZ_PARTITION = 'persist:qobuz'/)
    assert.match(src('main/bandcamp-integration/partition.ts'), /export const BANDCAMP_PARTITION = 'persist:bandcamp'/, 'Bandcamp’s login is kept')
  })
  it('the shared window has every secure default on and no preload', () => {
    assert.match(shared, /sandbox: true/)
    assert.match(shared, /contextIsolation: true/)
    assert.match(shared, /nodeIntegration: false/)
    assert.doesNotMatch(shared, /preload:/)
    assert.match(shared, /setWindowOpenHandler\(/)
    assert.match(shared, /'will-navigate'/)
  })
  it('a page asked for from elsewhere (a search) must be one the store allows', () => {
    assert.match(shared, /ipc\.handle\(`\$\{name\}:open-url`[\s\S]{0,200}?if \(!opts\.allowNav\(u\)\) return \{ ok: false as const \}/)
  })
  it('the window tells the app which page it is on, and its title', () => {
    assert.match(shared, /'did-navigate-in-page'/)
    assert.match(shared, /'page-title-updated'/)
    assert.match(shared, /url: wc\.getURL\(\), title: wc\.getTitle\(\)/)
  })
  it('main registers Qobuz and flushes its cookies at quit', () => {
    const main = code('main/index.ts')
    assert.match(main, /registerQobuzStore\(\{/)
    assert.match(main, /session\.fromPartition\(QOBUZ_PARTITION\)/)
  })
  it('the store’s privileged calls refuse anything but the app’s own window', () => {
    const shared = code('main/store-window.ts')
    for (const ch of ['mount', 'resize', 'set-visible', 'unmount', 'go-back', 'go-forward', 'open-url']) {
      assert.match(shared, new RegExp(`ipc\\.handle\\(\`\\$\\{name\\}:${ch}\`[\\s\\S]*?\\{ refuse: REFUSED_SENDER \\}`), ch)
    }
  })
})

describe('signing in to Qobuz with Google, Apple or Facebook (Jake, 2026-12-13)', () => {
  const shared = code('main/store-window.ts')
  it('Qobuz gives the window its sign-in hosts; Bandcamp gives none', () => {
    assert.match(code('main/qobuz-store/index.ts'), /signInHosts: QOBUZ_SIGN_IN_HOSTS/)
    assert.doesNotMatch(code('main/bandcamp-integration/index.ts'), /signInHosts|SIGN_IN/)
    assert.match(shared, /const signInHosts = opts\.signInHosts \?\? \[\]/)
  })
  it('a sign-in popup is a real window on the store’s own cookie jar, every secure default on', () => {
    assert.match(shared, /storePopup\(url, opts\.allowNav, signInHosts\)/)
    const open = shared.slice(shared.indexOf("'sign-in-window'"), shared.indexOf("'sign-in-window'") + 900)
    assert.match(open, /action: 'allow'/)
    assert.match(open, /overrideBrowserWindowOptions:/)
    assert.match(open, /partition: opts\.partition/)
    assert.match(open, /sandbox: true/)
    assert.match(open, /contextIsolation: true/)
    assert.match(open, /nodeIntegration: false/)
    assert.match(open, /webSecurity: true/)
  })
  it('the sign-in window looks like Chrome (Google refuses Electron) and has its own guards', () => {
    assert.match(shared, /wc\.on\('did-create-window', \(child\) =>/)
    assert.match(shared, /const cwc = child\.webContents\s+cwc\.setUserAgent\(REAL_BROWSER_UA\)/)
    assert.match(shared, /signInWindowNavigation\(url, opts\.allowNav, signInHosts\)/)
    assert.match(shared, /cwc\.setWindowOpenHandler\(/)
  })
  it('back on the store, the store window shows it; closed, the store refreshes unless the page moved on its own', () => {
    // Finished on a store page (its cookies are in the jar): the sign-in window closes.
    assert.match(shared, /cwc\.on\('did-navigate', \(_e, url\) =>[\s\S]{0,200}?=== 'back-to-store'\)[\s\S]{0,40}?child\.close\(\)/)
    // Closed: the store refreshes, unless its page moved by itself (the popup answered it).
    assert.match(shared, /child\.on\('closed', \(\) => refreshStoreSoon\(\)\)/)
    assert.match(shared, /const refreshStoreSoon = [\s\S]{0,400}?if \(!v \|\| storeMoves !== mark \|\| v\.webContents\.isLoading\(\)\) return[\s\S]{0,80}?v\.webContents\.reload\(\)/)
    assert.match(shared, /wc\.on\('did-start-navigation', \(details\) => \{ if \(details\.isMainFrame\) storeMoves\+\+ \}\)/)
  })
  it('the store window itself may follow a sign-in redirect', () => {
    assert.match(shared, /storeNavigation\(url, opts\.allowNav, signInHosts\)/)
  })
})

describe('the Download button', () => {
  const view = code('renderer/views/QobuzStore/QobuzView.tsx')
  it('is always in the header, reads the page Qobuz is on now, and queues it like any download', () => {
    assert.match(view, />\{label\}<\/button>/)
    assert.match(view, /const now = await window\.electronAPI\.qobuzNavState\?\.\(\)/)
    assert.match(view, /qobuzDownloadTarget\(now\?\.url \?\? ''\)/)
    assert.match(view, /enqueue\(\{ kind: 'id', source: 'qobuz', mediaType: target\.mediaType, id: target\.id, desc: qobuzPageName\(now\?\.title, target\.mediaType\) \}\)/)
  })
  it('is off on any page that is not an album, a song or a playlist, with nothing to read', () => {
    assert.match(view, /disabled=\{!target \|\| busy \|\| done\}/)
  })
  it('a Qobuz with no account says so in one line, with the one button that fixes it', () => {
    assert.match(view, /streamripGetQobuz\?\.\(\)/)
    assert.match(view, /'Qobuz isn’t connected\.'/)
    assert.match(view, /openPreferences\('Music Sources'\)/)
  })
  it('the old paste box is gone', () => {
    assert.doesNotMatch(view, /Add by link/)
    for (const p of ['renderer/views/QobuzStore/QobuzView.tsx', 'renderer/views/BandcampStore/StoreView.tsx', 'renderer/components/sidebar/Sidebar.tsx']) assert.doesNotMatch(src(p), /Add by link/, p)
  })
  it('the button and the line say what the job says, briefly', () => {
    assert.match(view, /'Download'/)
    assert.match(view, /'Downloading…'/)
    assert.match(view, /'In your library'/)
  })
})

describe('the pages', () => {
  const main = code('renderer/components/MainContent.tsx')
  it('Qobuz and Bandcamp are pages; the Listening List is its own page', () => {
    assert.match(main, /case 'qobuz': viewElement = <QobuzView \/>/)
    assert.match(main, /case 'bandcamp': viewElement = <StoreView \/>/)
    assert.match(main, /case 'listen-to-the-list': viewElement = <ListenToTheListView \/>/)
  })
  it('the Record Shop page and For You are gone from the app', () => {
    assert.doesNotMatch(main, /DiscoveryView|NewForYouView|'discovery'|'new-for-you'/)
    const types = src('renderer/types.ts')
    const viewName = types.slice(types.indexOf('export type ViewName'), types.indexOf('\n', types.indexOf('export type ViewName')))
    assert.doesNotMatch(viewName, /'discovery'|'new-for-you'/)
    assert.match(viewName, /'qobuz'/)
    assert.match(viewName, /'bandcamp'/)
  })
  it('anything that sent Jake to the shop’s Search opens Qobuz on a search instead', () => {
    for (const p of ['renderer/views/ListenToTheListView.tsx', 'renderer/components/DownloadsPanel.tsx', 'renderer/components/playback/SearchPanel.tsx']) {
      const c = code(p)
      assert.match(c, /openQobuzSearch\(/, p)
      assert.doesNotMatch(c, /requestDiscoveryTab|jaketunes-download-prefill|openBrowse/, p)
    }
    const open = code('renderer/views/QobuzStore/qobuzOpen.ts')
    assert.match(open, /window\.electronAPI\.qobuzOpenUrl\?\.\(qobuzSearchUrl\(words\)\)/)
    assert.match(open, /dispatch\(\{ type: 'SET_VIEW', view: 'qobuz' \}\)/)
  })
})
