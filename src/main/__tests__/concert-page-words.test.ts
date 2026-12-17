/**
 * The Full Set page and the Full Sets list, reworked 2026-12-13 (Jake: "we need
 * to rework the full set page its very AI sloppy and not neat"; on the old page:
 * "it just looks cheap"). The album page is the model: one sleeve-style header,
 * the title's parentheses on a quiet line, one facts line, one primary button,
 * then a plain numbered list.
 *
 * Pinned here:
 *   - the pure rules (title split, facts, title size);
 *   - ConcertWords is the one place for both pages' words;
 *   - what came out does not come back;
 *   - every action is still reachable.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConcertWords, showTitleParts, showFacts, showTitleSize } from '../../common/concert-words.ts'

const R = join(import.meta.dirname, '..', '..', 'renderer')
const read = (...p: string[]): string => readFileSync(join(R, ...p), 'utf8')
const page = (): string => read('views', 'ConcertDetailView.tsx')
const list = (): string => read('views', 'ConcertsView.tsx')

describe('showTitleParts: the parentheses go on a quiet line', () => {
  it('Unplugged', () => {
    assert.deepEqual(showTitleParts('Unplugged (Live at the Majestic Theatre, Brooklyn, NY - April 1996)'),
      { title: 'Unplugged', quiet: 'Live at the Majestic Theatre, Brooklyn, NY - April 1996' })
  })
  it('a square-bracket tag that only says Live is dropped, not shown', () => {
    assert.deepEqual(showTitleParts("All the World's a Stage [Live]"), { title: "All the World's a Stage", quiet: '' })
    assert.deepEqual(showTitleParts("Amsterdam '91 - Come As You Are [Live]"), { title: "Amsterdam '91 - Come As You Are", quiet: '' })
  })
  it('a plain title stays whole', () => {
    assert.deepEqual(showTitleParts('Alive 2007'), { title: 'Alive 2007', quiet: '' })
    assert.deepEqual(showTitleParts('Go to Nassau: May 15 & 16, 1980'), { title: 'Go to Nassau: May 15 & 16, 1980', quiet: '' })
  })
  it('a merged row\'s "(Live Set)" never shows', () => {
    assert.deepEqual(showTitleParts('Stop Making Sense (Live Set)'), { title: 'Stop Making Sense', quiet: '' })
  })
  it('a title that is all brackets keeps its words', () => {
    assert.deepEqual(showTitleParts('(Live)'), { title: '(Live)', quiet: '' })
  })
})

describe('showFacts: once each', () => {
  it('the venue and year when the title does not already say them, then songs and length', () => {
    assert.deepEqual(showFacts({ title: 'Alive 2007', quiet: '', venue: 'Palais Omnisports de Paris-Bercy', date: 'June 14, 2007', songs: 13, totalMs: 5_040_000 }),
      ['Palais Omnisports de Paris-Bercy', '13 songs', '1:24:00'])
  })
  it('the year is left out when the title or quiet line has it', () => {
    assert.deepEqual(showFacts({ title: 'Unplugged', quiet: 'Live at the Majestic Theatre, Brooklyn, NY - April 1996', songs: 13, totalMs: 4_282_133 }),
      ['13 songs', '1:11:22'])
  })
  it('a venue the title names is not said twice', () => {
    assert.deepEqual(showFacts({ title: 'Live at Carnegie Hall', quiet: '', venue: 'Carnegie Hall', city: 'New York, NY', date: 'December 11, 2025', songs: 12, totalMs: 4_014_000 }),
      ['2025', '12 songs', '1:06:54'])
  })
  it('one song, under an hour', () => {
    assert.deepEqual(showFacts({ title: 'X', quiet: '', songs: 1, totalMs: 1_866_000 }), ['1 song', '31:06'])
  })
})

describe('showTitleSize: the title never towers over the poster', () => {
  it('short titles are large, long ones step down', () => {
    assert.equal(showTitleSize('Unplugged'), 'large')
    assert.equal(showTitleSize('Getting Killed Again'), 'large')
    assert.equal(showTitleSize("Amsterdam '91 - Come As You Are"), 'medium')
    assert.equal(showTitleSize('Good Evening New York City and a lot more words in it'), 'small')
  })
})

describe('ConcertWords is the one place for these pages\' words', () => {
  const textNodes = (src: string): string[] => [...src.matchAll(/>\s*([A-Za-z][^<>{}]*?)\s*</g)].map((m) => m[1]).filter((t) => !/[=();]/.test(t))  // a generic (useRef<HTMLDivElement>(...)) is code, not words
  it('no words written into the page or the list', () => {
    for (const [name, src] of [['page', page()], ['list', list()]] as const) {
      assert.deepEqual(textNodes(src), [], `${name}: JSX text belongs in ConcertWords`)
      assert.doesNotMatch(src, /\b(?:label|title|placeholder|aria-label)=["'][A-Za-z]/, `${name}: an attribute with words`)
      assert.doesNotMatch(src, /\blabel: ['"`][A-Za-z]/, `${name}: a menu label with words`)
      assert.doesNotMatch(src, /setNotice\(['"`]/, `${name}: a notice with words`)
    }
  })
  it('the remove label is ConcertWords\'s, everywhere it is used', () => {
    assert.match(read('components', 'RemoveConcertDialog.tsx'), /export const REMOVE_CONCERT_LABEL = ConcertWords\.remove/)
    assert.equal(ConcertWords.remove, 'Remove Full Set')
  })
  it('the words themselves are short and plain', () => {
    for (const [k, v] of Object.entries(ConcertWords)) {
      if (typeof v !== 'string') continue
      assert.ok(v.length <= 60, `${k} is one short line`)
      assert.doesNotMatch(v, /[A-Z]{4,}/, `${k} shouts`)
    }
  })
})

describe('what came out stays out', () => {
  const gone = [
    /start to finish/i, /Songs in This Show/i, /Your Notes/i, /Were you there/i, /The Night/, /Set poster/i, /Drop poster/i,
    /Drop a concert poster/i, /At a glance/i, /Merch table/i, /Released on/i, /NOW PLAYING/,
    /cd-stub/, /cd-bar/, /cd-seg/, /cd-ticks/, /cd-strip/, /cj-lane/, /cj-at/, /cs-cols/, /cd-hero-wash/, /cd-poster-hint/, /cd-card/,
    /concerts-count/, /concert-row-blurb/, /concert-row-stat/, /concert-row-where/,
  ]
  it('none of it is on the page, the list, or in their words', () => {
    const words = JSON.stringify(ConcertWords)
    for (const re of gone) {
      assert.doesNotMatch(page(), re, `page: ${re}`)
      assert.doesNotMatch(list(), re, `list: ${re}`)
      assert.doesNotMatch(words, re, `words: ${re}`)
    }
  })
  it('no back pill of its own: the title bar\'s ‹ is the one back (2026-12-13)', () => {
    assert.doesNotMatch(page(), /BackButton|concert-back|album-page-topbar|useBackLabel|navBack/)
    assert.doesNotMatch(JSON.stringify(ConcertWords), /←/)
  })
  it('the poster carries nothing on top of it', () => {
    const at = page().indexOf('className="cd-poster')
    const block = page().slice(at, page().indexOf('</div>', page().indexOf('cd-poster-img', at)) + 6)
    assert.doesNotMatch(block, /<span|<div className="cd-poster-[a-z]+">/, 'no label over the art')
  })
  it('the notes are kept, not shown as a panel: reachable from the menu only when there are some', () => {
    assert.match(page(), /savedNotes \? \[\{ label: ConcertWords\.notes/)
    assert.match(page(), /updateConcertMeta\(albumKey, \{ notes: notesDraft \}\)/)
    assert.doesNotMatch(page(), /placeholder=/)
  })
})

describe('every action is still reachable', () => {
  it('the page', () => {
    const s = page()
    for (const re of [
      /onClick=\{toggleShow\}/,                            // Play Full Set / Pause
      /onClick=\{startFromTop\}/,                          // Start from the beginning
      /onDrop=\{onPosterDrop\}/,                           // drop a poster
      /label: ConcertWords\.choosePoster, onClick: choosePoster/,
      /label: ConcertWords\.remove, onClick: \(\) => setConfirmRemove\(true\)/,
      /<RemoveConcertDialog/,
      /label: ConcertWords\.goToAlbum/,
      /label: ConcertWords\.goToArtist/,
      /promoteTrackToLibrary\(albumKey, /,                 // a song into the library
      /keepEverySongInLibrary\(albumKey\)/,
      /onContextMenu=/,
    ]) assert.match(s, re, String(re))
  })
  it('the list', () => {
    const s = list()
    assert.match(s, /onOpen=\{\(\) => openConcert\(c\.albumKey\)\}/)
    assert.match(s, /onPlay=\{merged \?/)
    assert.match(s, /concertMenuEntries\(/)
  })
})
