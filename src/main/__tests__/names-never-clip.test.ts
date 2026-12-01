/**
 * Names never clip (Jake's rule, 2026-11-30): a song, album, artist,
 * playlist or mixtape name, or a notice in the toolbar pill, is never cut
 * off with "…". A name with room to grow wraps; a single-line name with a
 * fixed place to sit (sidebar rows, the title bar, the windowed album grid,
 * the pill) ticks past like the phone's iPod-mini ticker
 * (components/playback/lcdTicker.ts, styles/name-ticker.css).
 *
 * This is a ratchet over every stylesheet under src/renderer: a rule that
 * ends text in "…" (text-overflow: ellipsis) or cuts it at N lines
 * (-webkit-line-clamp: N) must be on the list below, with the reason it is
 * not a name. A new one fails until it either wraps, ticks, or is added
 * here on purpose.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const R = join(import.meta.dirname, '..', '..', 'renderer')
const src = (...p: string[]): string => readFileSync(join(R, ...p), 'utf8')

/** `file selector` → why it may end in "…" or stop at N lines. */
const ALLOWED: Record<string, string> = {
  // Prose with its own "Read more" toggle, not a name.
  'styles/album-page.css .album-page-blurb': 'album history, expands on Read more',
  'styles/album-page.css .apd-take-text': 'a written take, expands on tap',
  'styles/home.css .home-news-title': 'a news headline, not a library name',
  'styles/home.css .home-news-line-title': 'a news headline, not a library name',
  'styles/listen-to-the-list.css .ltl-tri-error': 'an error line',
  'styles/import-queue.css .iq-item-error': 'an error line',
  // Status and update text, not a name.
  'styles/app.css .statusbar--update .statusbar-info': 'status bar text',
  'styles/app.css .update-choices-label, .update-choices-status': 'update status',
  'styles/app.css .update-choices-note-text': 'update notes, the full list opens on click',
  'styles/device.css .device-sync-live-text': 'sync progress step',
  'styles/musicman.css .musicman-chat-history-title': 'a chat\'s first words',
  'styles/musicman.css .musicman-metadata-track-tag': 'a metadata tag chip',
  'styles/musicman.css .musicman-org-bar-label': 'a chart axis label, bars must align',
  'styles/cynthia.css .cynthia-role': 'a role word',
  'styles/home.css .home-shelf-count': 'a count',
  'styles/home.css .home-release-meta': 'genre and age',
  'styles/discover-feed.css .store-shelf-note': 'a shelf note',
  'styles/search-panel.css .search-scope-btn': 'a button label',
  'views/BandcampStore/store-header.css .store-library-header': 'a flex header; its children carry the words',
  'views/DownloadStore/download-store.css .download-result-desc': 'a description line',
  'views/DownloadStore/download-store.css .dl-rel-facts': 'year and track count',
  'views/DownloadStore/download-store.css .download-retry--failed': 'a button status',
  'views/DownloadStore/download-store.css .dl-rel-foot .download-retry': 'a button status',
  'views/DownloadStore/edition-menu.css .edition-menu-select': 'a native <select>: it can neither wrap nor tick',
  'views/DownloadStore/shop-search.css .dl-song-title .shop-mark--inline': 'a badge beside the name; the name itself wraps',
  // Song-table columns: resizable, out of scope by Jake's brief.
  'styles/songs.css .songs-cell': 'Songs table column (resizable)',
  'styles/songs.css .title-row-text': 'Songs table column (resizable)',
  'styles/genres.css .genres-track-title, .genres-track-artist, .genres-track-album': 'track table column',
  'styles/coverflow.css .coverflow-track-title, .coverflow-track-artist': 'track table column',
  // The broadcast caption types itself out word by word; a ticker would restart on every letter.
  'styles/toolbar.css .np-broadcast-line': 'a spoken caption, typed out live',
  // Reduce Motion: a ticker line holds still, shrunk; only then "…" (the pill's rule since V3 #228).
  'styles/toolbar.css .now-playing-info--stacked [data-lcd="still"]': 'Reduce Motion, after shrinking',
  'styles/toolbar.css .now-playing-info--activity[data-lcd="still"]': 'Reduce Motion, after shrinking',
  'styles/albums.css .album-card-title[data-lcd="still"], .album-card-artist[data-lcd="still"]': 'Reduce Motion, after shrinking',
  'styles/app.css .titlebar-crumb-link[data-lcd="still"], .titlebar-crumb-current[data-lcd="still"]': 'Reduce Motion, after shrinking',
}

function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...cssFiles(p))
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

/** Every rule that ends text in "…" or cuts it at N lines, as `file selector`. */
function clippingRules(): string[] {
  const found: string[] = []
  for (const file of cssFiles(R)) {
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      if (!/text-overflow:\s*ellipsis|-webkit-line-clamp:\s*\d/.test(m[2])) continue
      found.push(`${relative(R, file)} ${m[1].split(/\s+/).join(' ').trim()}`)
    }
  }
  return found
}

describe('names never clip', () => {
  it('no "…" or line limit on any rule but the reviewed ones', () => {
    const unexpected = clippingRules().filter((r) => !(r in ALLOWED))
    assert.deepEqual(unexpected, [], 'wrap the name (overflow-wrap: anywhere), or give it the ticker (useNameTicker)')
  })

  it('the reviewed list holds nothing stale', () => {
    const found = new Set(clippingRules())
    assert.deepEqual(Object.keys(ALLOWED).filter((k) => !found.has(k)), [])
  })

  it('the ticker reads lines whose text sits in a child element (a bare text line cannot move)', () => {
    assert.match(src('components', 'sidebar', 'SidebarItem.tsx'), /<span className="sidebar-item-label"><span className="sidebar-item-name">/)
    const sidebar = src('components', 'sidebar', 'Sidebar.tsx')
    assert.doesNotMatch(sidebar, /<span className="sidebar-item-label">\{/, 'device rows wrap their name in a span too')
    assert.match(src('components', 'AlbumGrid.tsx'), /<div className="album-card-title"><span>\{album\.name\}<\/span><\/div>/)
    assert.match(src('components', 'AlbumGrid.tsx'), /<div className="album-card-artist"><span>\{album\.artist\}<\/span><\/div>/)
    const crumbs = src('components', 'chrome', 'Breadcrumb.tsx')
    assert.match(crumbs, /className="titlebar-crumb-link"[^>]*><span>\{c\.label\}<\/span>/)
    assert.match(crumbs, /className="titlebar-crumb-current"[^>]*><span>\{c\.label\}<\/span>/)
  })

  it('each bounded line has the ticker attached to its own root', () => {
    const sidebar = src('components', 'sidebar', 'Sidebar.tsx')
    assert.match(sidebar, /useNameTicker\(sidebarRef, SIDEBAR_NAME_LINES, SIDEBAR_TICKER\)/)
    assert.match(sidebar, /<div className="sidebar" ref=\{sidebarRef\}>/)
    assert.match(sidebar, /SIDEBAR_NAME_LINES = '\.sidebar-item:not\(\.sidebar-item--wrap\) > \.sidebar-item-label'/)
    const grid = src('components', 'AlbumGrid.tsx')
    assert.match(grid, /useNameTicker\(wrapRef, ALBUM_CARD_LINES\)/)
    assert.match(grid, /ALBUM_CARD_LINES = '\.album-card-title, \.album-card-artist'/)
    const crumbs = src('components', 'chrome', 'Breadcrumb.tsx')
    assert.match(crumbs, /useNameTicker\(navRef, CRUMB_LINES\)/)
    assert.match(crumbs, /ref=\{navRef\}/)
  })

  it('the pill ticks its notices (NowPlaying renders them; the hook reads them)', () => {
    const nowPlaying = src('components', 'playback', 'NowPlaying.tsx')
    const hook = src('components', 'playback', 'lcdTicker.ts')
    assert.match(nowPlaying, /now-playing-info now-playing-info--activity now-playing-info--notice-\$\{notice\.kind\}/)
    assert.match(hook, /'\.now-playing-info--activity:not\(\.now-playing-info--broadcast\)'/)
  })

  it('the shared ticker CSS is loaded once, at app start', () => {
    assert.match(src('App.tsx'), /import '\.\/styles\/name-ticker\.css'/)
    const css = src('styles', 'name-ticker.css')
    assert.match(css, /\[data-lcd="ticker"\] \{[^}]*mask-image/)
    assert.match(css, /\[data-lcd="ticker"\] > \* \{[^}]*display: inline-block/)
  })
})
