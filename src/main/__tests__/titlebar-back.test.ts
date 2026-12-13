// Jake, 2026-12-13, pointing at the "‹ Full Sets" pill at the top left of a
// page: "i dont like where this is it should be on top bar. make it logical up
// there". Going back lives in the title bar only: a "‹" that goes back in
// history, then the crumb saying where you are ("Albums › Unplugged"), each
// part a way up to that level. No page draws a back pill of its own any more.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { backChevron, concertTitle, crumbParts } from '../../renderer/titlebarNav.ts'
import { backLabelForLocation, pageNameOf } from '../../renderer/utils/albumBackLabel.ts'

const RENDERER = join(import.meta.dirname, '..', '..', 'renderer')
const src = (...p: string[]): string => readFileSync(join(RENDERER, ...p), 'utf-8')
const allViews = (): string[] => {
  const m = src('types.ts').match(/export type ViewName = ([^\n]+)/)
  assert.ok(m, 'ViewName union found in types.ts')
  return [...m[1].matchAll(/'([a-z0-9-]+)'/g)].map((x) => x[1])
}
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? walk(p) : [p]
})
const rule = (css: string, sel: string): string => {
  const i = css.indexOf(`${sel} {`)
  assert.ok(i >= 0, `${sel} rule exists`)
  return css.slice(i, css.indexOf('}', i))
}

describe('crumbParts — where you are, each level a way up', () => {
  it('an album opened from Albums: Albums › the album', () => {
    assert.deepEqual(crumbParts({ view: 'album-detail', album: { title: 'Unplugged', artist: 'Nirvana', fromArtist: false } }), [
      { label: 'Albums', to: { kind: 'view', view: 'albums' } },
      { label: 'Unplugged', to: null },
    ])
  })
  it('an album opened from its artist: Artists › the artist › the album', () => {
    assert.deepEqual(crumbParts({ view: 'album-detail', album: { title: 'Unplugged', artist: 'Nirvana', fromArtist: true } }), [
      { label: 'Artists', to: { kind: 'view', view: 'artists' } },
      { label: 'Nirvana', to: { kind: 'artist', name: 'Nirvana' } },
      { label: 'Unplugged', to: null },
    ])
  })
  it('an album not resolved yet says Album, never a blank', () => {
    assert.deepEqual(crumbParts({ view: 'album-detail', album: null }).map((p) => p.label), ['Albums', 'Album'])
  })
  it('an artist page: Artists › the artist', () => {
    assert.deepEqual(crumbParts({ view: 'artist-detail', artist: 'Geese' }), [
      { label: 'Artists', to: { kind: 'view', view: 'artists' } },
      { label: 'Geese', to: null },
    ])
    assert.deepEqual(crumbParts({ view: 'artist-detail' }).map((p) => p.label), ['Artists', 'Artist'])
  })
  it('a show: Full Sets › the show (the page the old "‹ Full Sets" pill went up to)', () => {
    assert.deepEqual(crumbParts({ view: 'concert-detail', concert: 'Live at the Majestic Theatre' }), [
      { label: 'Full Sets', to: { kind: 'view', view: 'concerts' } },
      { label: 'Live at the Majestic Theatre', to: null },
    ])
    assert.deepEqual(crumbParts({ view: 'concert-detail' }).map((p) => p.label), ['Full Sets', 'Concert'])
    assert.equal(concertTitle('Live at Reading (Live Set)'), 'Live at Reading')
    assert.equal(concertTitle(null), null)
  })
  it('a mix: the page it opened from › the mix', () => {
    assert.deepEqual(crumbParts({ view: 'mix-detail', mix: { title: 'Late Night', from: 'made-for-you' } }), [
      { label: 'Made for You', to: { kind: 'view', view: 'made-for-you' } },
      { label: 'Late Night', to: null },
    ])
  })
  it('an iPod playlist: the iPod › iPod Playlist (the old "‹ punkPod")', () => {
    assert.deepEqual(crumbParts({ view: 'ipod-playlist', ipod: { name: 'punkPod', listId: 'ipod-list-punk' } }), [
      { label: 'punkPod', to: { kind: 'smart-playlist', id: 'ipod-list-punk' } },
      { label: 'iPod Playlist', to: null },
    ])
    assert.deepEqual(crumbParts({ view: 'ipod-playlist' }).map((p) => p.label), ['iPod Playlist'])
  })
  it('a playlist by its name; without one, Playlist', () => {
    assert.deepEqual(crumbParts({ view: 'playlist', playlist: 'Road Trip' }), [{ label: 'Road Trip', to: null }])
    assert.deepEqual(crumbParts({ view: 'smart-playlist', playlist: 'Recently Added' }), [{ label: 'Recently Added', to: null }])
    assert.deepEqual(crumbParts({ view: 'smart-playlist' }), [{ label: 'Playlist', to: null }])
  })
  it('every page has a name, the one the back labels use — never "JakeTunes"', () => {
    for (const v of allViews()) {
      const parts = crumbParts({ view: v as never })
      assert.ok(parts.length >= 1, v)
      const last = parts[parts.length - 1]
      assert.ok(last.label && last.label !== 'JakeTunes', `${v} → ${last.label}`)
      assert.equal(last.to, null, `${v}: where you are is not a link`)
      for (const p of parts.slice(0, -1)) assert.ok(p.to, `${v}: ${p.label} goes up a level`)
    }
    for (const v of allViews()) assert.equal(`← ${pageNameOf(v)}`, backLabelForLocation({ view: v }), v)
    assert.equal(crumbParts({ view: 'concerts' })[0].label, 'Full Sets')
  })
})

describe('backChevron — one back, dimmed when there is nowhere to go', () => {
  it('enabled with history, named after where it lands', () => {
    assert.deepEqual(backChevron(true, '← Full Sets'), { enabled: true, label: 'Back to Full Sets' })
    assert.deepEqual(backChevron(true, '← Search'), { enabled: true, label: 'Back to Search' })
  })
  it('disabled at the start of history', () => {
    assert.deepEqual(backChevron(false, null), { enabled: false, label: 'Back' })
    assert.equal(backChevron(false, '← Albums').enabled, false)
  })
})

describe('wiring — back lives in the title bar only', () => {
  it('no page draws a back pill: the component, its stylesheet and its rules are gone', () => {
    assert.equal(existsSync(join(RENDERER, 'components', 'chrome', 'BackButton.tsx')), false)
    assert.equal(existsSync(join(RENDERER, 'styles', 'back-pill.css')), false)
    assert.equal(existsSync(join(RENDERER, 'backPill.ts')), false)
    for (const f of walk(RENDERER).filter((p) => /\.(tsx?|css)$/.test(p))) {
      const s = readFileSync(f, 'utf-8')
      assert.doesNotMatch(s, /<BackButton\b|chrome\/BackButton|back-pill|view-back-strip|reservesBackStrip/, f)
      assert.doesNotMatch(s, /className="album-page-back"|\.home-back\b|\.artist-detail-back\b|\.concert-back\b/, f)
    }
  })
  it('the shell has no strip above the page', () => {
    const s = src('components', 'MainContent.tsx')
    assert.doesNotMatch(s, /useBackLabel|showsSharedBack/)
  })
  it('the title bar: a ‹ wired to history back, disabled with nowhere to go, before the crumbs', () => {
    const s = src('components', 'chrome', 'Breadcrumb.tsx')
    assert.match(s, /const \{ canGoBack, goBack \} = useNavigation\(\)/)
    assert.match(s, /const back = backChevron\(canGoBack, useBackLabel\(\)\)/)
    assert.match(s, /<button\s+type="button"\s+className="titlebar-back"\s+onClick=\{goBack\}\s+disabled=\{!back\.enabled\}\s+aria-label=\{back\.label\}\s+title=\{back\.label\}/)
    assert.ok(s.indexOf('className="titlebar-back"') < s.indexOf('crumbs.map('), 'the chevron comes first')
    assert.match(s, /crumbParts\(/)
    assert.match(src('App.tsx'), /<div className="titlebar">\s*<Breadcrumb \/>/)
  })
  it('the bar stays draggable except over the buttons; keyboard focus shows; disabled is dimmed', () => {
    const css = src('styles', 'app.css')
    assert.doesNotMatch(rule(css, '.titlebar-crumbs'), /app-region/)
    assert.match(rule(css, '.titlebar-back'), /-webkit-app-region: no-drag;/)
    assert.match(rule(css, '.titlebar-crumb-link'), /-webkit-app-region: no-drag;/)
    assert.match(rule(css, '.titlebar-back:disabled'), /opacity: 0\.35;/)
    assert.match(rule(css, '.titlebar-back:disabled'), /cursor: default;/)
    assert.match(css, /\.titlebar-back:focus-visible,\s*\.titlebar-crumb-link:focus-visible \{[^}]*var\(--ring-focus\)/)
    // small and quiet: a 9×10 chevron in a 22×18 button, no pill
    assert.match(rule(css, '.titlebar-back'), /width: 22px;[^}]*height: 18px;/)
    assert.match(src('components', 'chrome', 'Breadcrumb.tsx'), /<svg width="9" height="10" viewBox="0 0 9 10"/)
  })
})
