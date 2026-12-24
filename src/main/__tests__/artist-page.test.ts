// The artist page's arithmetic and wording (src/common/artist-page.ts): the
// top-songs ranking (nothing under a minute ranks), the most-played record,
// dates and lengths read the way the rest of the app reads them, poster
// captions, and a long name stepping down instead of clipping.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  topSongs, allSongs, clock, lengthLabel,
  posterDate, posterYear, liveCaption, posterShowLine, posterVenue, headerPhotoChoice, heroPhotoFit,
} from '../../common/artist-page.ts'

const t = (id: number, plays: number, extra: Record<string, unknown> = {}) => ({ id, title: `Song ${id}`, duration: 200_000, playCount: plays, dateAdded: '2026-08-09T17:00:00.000Z', ...extra })
const playsOf = (x: { playCount: number }) => x.playCount

describe('Your <Artist>: top songs', () => {
  it('most played first, five at most, bars relative to the top song', () => {
    const r = topSongs([t(1, 3), t(2, 13), t(3, 10), t(4, 8), t(5, 6), t(6, 5), t(7, 1)], playsOf)
    assert.deepEqual(r.map((x) => x.track.id), [2, 3, 4, 5, 6])
    assert.equal(r[0].bar, 1)
    assert.equal(r[1].bar, 10 / 13)
  })
  it('a song under a minute never ranks (its plays still count elsewhere); unplayed songs never rank', () => {
    const r = topSongs([t(1, 40, { duration: 37_000 }), t(2, 4), t(3, 0)], playsOf)
    assert.deepEqual(r.map((x) => x.track.id), [2])
  })
  it('ties keep a stable order: earlier added, then title', () => {
    const r = topSongs([t(2, 5, { title: 'B', dateAdded: '2026-09-01' }), t(1, 5, { title: 'A', dateAdded: '2026-09-01' }), t(3, 5, { title: 'C', dateAdded: '2026-08-01' })], playsOf)
    assert.deepEqual(r.map((x) => x.track.title), ['C', 'A', 'B'])
  })
})

// Brief 275: "All N" opens every song of the artist under the top five.
describe('every song', () => {
  it('most played first with the same bars; the unplayed after them, in the order given', () => {
    const r = allSongs([t(1, 0, { title: 'Z' }), t(2, 4), t(3, 0, { title: 'A' }), t(4, 8)], playsOf)
    assert.deepEqual(r.map((x) => x.track.id), [4, 2, 1, 3])
    assert.deepEqual(r.map((x) => x.bar), [1, 0.5, 0, 0])
  })
  it('a song under a minute is a song: it is here, it only never takes a top place', () => {
    const tracks = [t(1, 40, { duration: 37_000 }), t(2, 4)]
    assert.deepEqual(allSongs(tracks, playsOf).map((x) => x.track.id), [1, 2])
    assert.deepEqual(topSongs(tracks, playsOf).map((x) => x.track.id), [2])
  })
  it('nothing played: every bar is 0, never a division by nothing', () => {
    assert.deepEqual(allSongs([t(1, 0), t(2, 0)], playsOf).map((x) => x.bar), [0, 0])
    assert.deepEqual(allSongs([], playsOf), [])
  })
})

describe('dates and lengths', () => {
  it('song time floors seconds like SongsView; record length uses the album page formula', () => {
    assert.equal(clock(210_946), '3:30')
    assert.equal(clock(3_725_000), '1:02:05')
    assert.equal(lengthLabel(2_745_000), '46 min')
    assert.equal(lengthLabel(4_860_000), '1 hr 21 min')
  })
})

describe('album tiles', () => {
  it('a tile says its year and its name, never a play count (Jake 10/20) and never its kind (the group\'s heading says it)', () => {
    const view = readFileSync(join(import.meta.dirname, '../../renderer/views/ArtistDetailView.tsx'), 'utf-8')
    const tile = view.slice(view.indexOf('const tile = ('), view.indexOf('const liveGroup ='))
    assert.match(tile, /<span className="ad-year">\{year\}<\/span>\s+<span className="ad-cover-title">\{g\.name\}<\/span>/)
    assert.doesNotMatch(tile, /playsOf\(|plural\(|RELEASE_KIND/, 'an album tile line counts plays or names its kind again')
  })
})

describe('the header photo (twin of the phone, Mobile #501)', () => {
  it('a credited hero, then heroNeedsPhoto → the record cover, else the artist image', () => {
    assert.equal(headerPhotoChoice({ hero: { source: 'commons' } }), 'hero')
    assert.equal(headerPhotoChoice({ hero: { source: 'commons' }, heroNeedsPhoto: true }), 'hero')
    assert.equal(headerPhotoChoice({ heroNeedsPhoto: true }), 'cover', 'Sublime: the app image is the wrong line-up')
    assert.equal(headerPhotoChoice({ hero: { source: 'library' }, heroNeedsPhoto: true }), 'hero', 'a framed app image is a header photo')
    assert.equal(headerPhotoChoice({ hero: { source: 'library' } }), 'hero', 'the app image re-framed for this wide header (Fat Dog: faces under the fade as it stands)')
    assert.equal(headerPhotoChoice({}), 'artistImage')
    assert.equal(headerPhotoChoice(null), 'artistImage')
  })
  it('the page never draws the artist image when the choice is the cover', () => {
    const view = readFileSync(join(import.meta.dirname, '../../renderer/views/ArtistDetailView.tsx'), 'utf-8')
    // The choice is made in one pure place since 2026-11-10 (artistPageModel.ts headerPick);
    // since 2026-12-04 the picture already shown is held for the visit (holdHeader), which
    // lets a shown artist image go the moment the profile says heroNeedsPhoto.
    assert.match(view, /const wanted = headerPick\(\{/)
    assert.match(view, /const pick = holdHeader\(shownHero\?\.pick \?\? null, wanted, \{ failed: failedHero, needsCover: !!profile\?\.heroNeedsPhoto,/)
    const model = readFileSync(join(import.meta.dirname, '../../renderer/artistPageModel.ts'), 'utf-8')
    assert.match(model, /const choice = headerPhotoChoice\(i\.profile\)/)
    assert.match(model, /if \(choice === 'cover'\) return cover/)
  })
})

describe('the header photo window (twin of the phone, Mobile ArtistHeroFraming)', () => {
  const twoToOne = { width: 1800, height: 900 }
  it('a group photo is shown whole once the window is narrower than the photo', () => {
    // The narrowest desktop window (900): the photo's window is 72% of the page, 541 × 440.
    assert.equal(heroPhotoFit('group', { width: 541, height: 440 }, twoToOne), 'width')
    assert.equal(heroPhotoFit('group', { width: 610, height: 440 }, twoToOne), 'width', '1000-wide page: 61% of it')
    assert.equal(heroPhotoFit('group', { width: 793, height: 440 }, twoToOne), 'width', '1300-wide page: still 10% of the photo cropped')
  })
  it('keeps the full-height cover the builder framed for, and the wider windows', () => {
    // 1440-wide window: 878 × 440, the builder\'s own model. Wider: the crop is only vertical.
    assert.equal(heroPhotoFit('group', { width: 878, height: 440 }, twoToOne), 'cover')
    assert.equal(heroPhotoFit('group', { width: 1037, height: 440 }, twoToOne), 'cover')
    // Three percent off the photo\'s own proportions is rounding, not cropping.
    assert.equal(heroPhotoFit('group', { width: 860, height: 440 }, twoToOne), 'cover')
  })
  it('a person always fills the window; so does anything it cannot measure', () => {
    assert.equal(heroPhotoFit('person', { width: 541, height: 440 }, twoToOne), 'cover')
    assert.equal(heroPhotoFit(' Person ', { width: 300, height: 440 }, twoToOne), 'cover')
    assert.equal(heroPhotoFit('person', { width: 878, height: 440 }, { width: 600, height: 520 }), 'cover')
    assert.equal(heroPhotoFit('group', { width: 0, height: 440 }, twoToOne), 'cover')
    assert.equal(heroPhotoFit('group', { width: 541, height: 440 }, { width: 0, height: 0 }), 'cover')
  })
  it('anything that is not a person is a group; a profile without a kind too', () => {
    assert.equal(heroPhotoFit('other', { width: 541, height: 440 }, twoToOne), 'width')
    assert.equal(heroPhotoFit(undefined, { width: 541, height: 440 }, twoToOne), 'width')
  })
  it('a tall group portrait is shown whole by its height, not sliced through its rows of faces (Camper Van Beethoven, served 600 × 520)', () => {
    const camper = { width: 600, height: 520 }
    assert.equal(heroPhotoFit('group', { width: 878, height: 440 }, camper), 'height', 'the builder\'s 878 × 440 model: cover keeps 58% of the height')
    assert.equal(heroPhotoFit('group', { width: 788, height: 440 }, camper), 'height', 'a 1440-wide window (the 148px sidebar takes its share)')
    assert.equal(heroPhotoFit('group', { width: 1037, height: 440 }, camper), 'height')
    // A narrower window than the photo\'s own proportions: the sides first.
    assert.equal(heroPhotoFit('group', { width: 400, height: 440 }, camper), 'width')
    // A near-2:1 photo is not tall: cover keeps 90%.
    assert.equal(heroPhotoFit('group', { width: 878, height: 440 }, { width: 1800, height: 1012 }), 'cover')
  })
  it('the app\'s own artist image keeps its cover however tall it is (not a header photo)', () => {
    assert.equal(heroPhotoFit(undefined, { width: 878, height: 440 }, { width: 1000, height: 1000 }, false), 'cover')
    assert.equal(heroPhotoFit('group', { width: 878, height: 440 }, { width: 1000, height: 1000 }, true), 'height')
  })
  it('the page measures its window and the photo, and the stylesheet draws the whole one', () => {
    // The header's picture is its own component since 2026-11-10 (the cross-fade in a reserved box).
    const view = readFileSync(join(import.meta.dirname, '../../renderer/components/artist/HeroPhoto.tsx'), 'utf-8')
    assert.match(view, /heroPhotoFit\(kind, heroBox, heroNatural, !!m\?\.framed\)/)
    assert.match(readFileSync(join(import.meta.dirname, '../../renderer/views/ArtistDetailView.tsx'), 'utf-8'), /kind=\{profile\?\.kind\}\s+framed=\{pick\.kind === 'hero'\}/)
    assert.match(view, /ad-hero-photo--whole/)
    assert.match(view, /ad-hero-photo--tall/)
    const css = readFileSync(join(import.meta.dirname, '../../renderer/styles/artist-detail.css'), 'utf-8')
    assert.match(css, /\.ad-hero-photo--whole img\s*\{[^}]*height:\s*auto/)
    assert.match(css, /\.ad-hero-photo--tall img\s*\{[^}]*width:\s*auto/)
    // V7: the header photo no longer drifts; a whole or tall photo is drawn unzoomed.
    assert.doesNotMatch(css, /animation(-name)?:\s*ad-drift/)
    assert.match(css, /\.ad-hero-photo--whole img\s*\{[^}]*transform:\s*none/)
    assert.match(css, /\.ad-hero-photo--tall img\s*\{[^}]*transform:\s*none/)
  })
})

describe('the header', () => {
  it('the line above the name and the name\'s size come from the plan and the font\'s own widths (Brief 275)', () => {
    const view = readFileSync(join(import.meta.dirname, '../../renderer/views/ArtistDetailView.tsx'), 'utf-8')
    assert.match(view, /const eyebrow = artistEyebrow\(profile\?\.origin, artistAllTracks\)/)
    assert.match(view, /\{eyebrow && <div className="ad-eyebrow">\{eyebrow\}<\/div>\}/, 'no line at all when nothing is known')
    assert.match(view, /const nameFit = pixFit\(artist, nameRoom, ARTIST_NAME_STEPS\)/)
    assert.match(view, /<h1 className="ad-name" style=\{\{ fontSize: nameFit\.size, maxWidth: nameRoom \}\}>\{artist\}<\/h1>\s+<div className="ad-hero-row">/, 'nothing between the name and the buttons')
  })
})

describe('live posters', () => {
  it('dates read the way a poster prints them', () => {
    assert.equal(posterDate('October 3, 2026'), 'Oct 3, 2026')
    assert.equal(posterDate('2023 (exact date not published)'), '2023')
    assert.equal(posterYear('2023 (exact date not published)'), '2023')
    assert.equal(posterYear('Dec 14–16, 1983'), '1983')
  })
  it('captions: venue, then city · date · set — only what is grounded', () => {
    assert.deepEqual(liveCaption({ title: 'Getting Killed Again (Live at Forest Hills…)', venue: 'Forest Hills Stadium', city: 'Queens, NY', date: 'October 3, 2026', songs: 16, fullSet: true }),
      { head: 'Forest Hills Stadium', meta: 'Queens, NY · Oct 3, 2026 · full set, 16 songs' })
    assert.deepEqual(liveCaption({ title: 'Alive & In Person', venue: 'The Diamond Mine Recording Studio', city: 'Queens, NY', date: '2023 (exact date not published)', songs: 7, fullSet: true, studio: true }),
      { head: 'The Diamond Mine', meta: 'Queens, NY · 2023 · studio live set, 7 songs' })
    assert.deepEqual(liveCaption({ title: 'Live at the BBC', songs: 1 }), { head: 'Live at the BBC', meta: '1 song' })
  })
  it('a made poster prints the venue name, city and year', () => {
    assert.equal(posterShowLine({ venue: posterVenue('The Diamond Mine Recording Studio'), city: 'Queens, NY', date: '2023 (exact date not published)' }), 'The Diamond Mine · Queens, NY · 2023')
    assert.equal(posterShowLine({ year: 1991 }), '1991')
    assert.equal(posterVenue('Abbey Road Studios'), 'Abbey Road Studios')
    assert.equal(posterVenue('Sony Music Studios'), 'Sony Music Studios', 'Unplugged was taped at Sony Music Studios, not at a label')
    assert.equal(posterVenue('Forest Hills Stadium'), 'Forest Hills Stadium')
  })
})
