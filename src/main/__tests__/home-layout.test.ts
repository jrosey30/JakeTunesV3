/**
 * The desktop Home (common/home-layout.ts). Since 2026-12-21 it and Made for You
 * are one page (Jake, 2026-12-13: "home and made for you need to be remarried and
 * watered down slightly", then "i agree" to this cut): hero, mixtapes, On Repeat,
 * New Music by month, Recently Added, Shows, one news line; Year in Review in
 * December only.
 *
 * Mutation-checked: each rule below was broken on purpose and its test failed
 * (see the PR for the list).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  homeSections, yearInReviewOnHome, nyMonth, heroShowLine, heroByline, shortDay, MOVED_OFF_HOME, HIDDEN_WITH_FOR_YOU, HIDDEN_WITH_MADE_FOR_YOU, CUT_FROM_HOME,
  heroChoice, topOnRepeatAlbum, HERO_HOLD_MS,
} from '../../common/home-layout.ts'

const R = join(import.meta.dirname, '..', '..', 'renderer')
const src = (...p: string[]): string => readFileSync(join(R, ...p), 'utf8')

// Noon in New York on the given day (no daylight-time edge to trip on).
const ny = (ymd: string): Date => new Date(`${ymd}T12:00:00-05:00`)

describe('which sections the Home draws', () => {
  it('a normal day: the hero, the mixtapes, the shelves, the shows — in that order, nothing else', () => {
    assert.deepEqual(homeSections({ now: ny('2026-11-24'), libraryEmpty: false, shows: 3, news: 0 }), ['hero', 'mixtapes', 'shelves', 'shows'])
  })
  it('news: one line after Shows, only when there are headlines', () => {
    assert.deepEqual(homeSections({ now: ny('2026-11-24'), libraryEmpty: false, shows: 3, news: 4 }), ['hero', 'mixtapes', 'shelves', 'shows', 'news'])
    assert.deepEqual(homeSections({ now: ny('2026-11-24'), libraryEmpty: false, shows: 0, news: 4 }), ['hero', 'mixtapes', 'shelves', 'news'])
    assert.deepEqual(homeSections({ now: ny('2026-11-24'), libraryEmpty: true, shows: 0, news: 4 }), ['welcome'])
  })
  it('no shows: no Shows band', () => {
    assert.deepEqual(homeSections({ now: ny('2026-11-24'), libraryEmpty: false, shows: 0, news: 0 }), ['hero', 'mixtapes', 'shelves'])
  })
  it('an empty library: only the welcome', () => {
    assert.deepEqual(homeSections({ now: ny('2026-12-10'), libraryEmpty: true, shows: 5, news: 0 }), ['welcome'])
  })
  it('December: Year in Review joins, right under the hero', () => {
    assert.deepEqual(homeSections({ now: ny('2026-12-01'), libraryEmpty: false, shows: 2, news: 0 }), ['hero', 'year-in-review', 'mixtapes', 'shelves', 'shows'])
    assert.deepEqual(homeSections({ now: ny('2026-12-31'), libraryEmpty: false, shows: 0, news: 0 }), ['hero', 'year-in-review', 'mixtapes', 'shelves'])
  })
  it('every other month: no Year in Review on the Home', () => {
    for (let m = 1; m <= 11; m++) {
      const d = ny(`2026-${String(m).padStart(2, '0')}-15`)
      assert.equal(yearInReviewOnHome(d), false, `month ${m}`)
      assert.ok(!homeSections({ now: d, libraryEmpty: false, shows: 1, news: 0 }).includes('year-in-review'), `month ${m}`)
    }
    assert.equal(yearInReviewOnHome(ny('2026-12-15')), true)
  })
  it('December is New York\'s December, not the machine\'s or UTC\'s', () => {
    // 2026-12-01 03:00 UTC is still Nov 30 in New York.
    assert.equal(nyMonth(new Date('2026-12-01T03:00:00Z')), 11)
    assert.equal(yearInReviewOnHome(new Date('2026-12-01T03:00:00Z')), false)
    // 2027-01-01 03:00 UTC is still Dec 31 in New York.
    assert.equal(yearInReviewOnHome(new Date('2027-01-01T03:00:00Z')), true)
  })
})

describe('which album the hero draws (no flash on launch)', () => {
  it('the album you are living in wins, answered or not', () => {
    assert.deepEqual(heroChoice({ answered: false, living: true, onRepeat: null, waitedMs: 0 }), { kind: 'living' })
    assert.deepEqual(heroChoice({ answered: true, living: true, onRepeat: ['a'], waitedMs: 0 }), { kind: 'living' })
  })
  it('before the answer, it holds its space — it never shows On Repeat first and swaps', () => {
    assert.deepEqual(heroChoice({ answered: false, living: false, onRepeat: ['a', 'a'], waitedMs: 0 }), { kind: 'hold' })
    assert.deepEqual(heroChoice({ answered: true, living: false, onRepeat: null, waitedMs: 0 }), { kind: 'hold' })
  })
  it('answered with no album you are living in: On Repeat\'s top album', () => {
    assert.deepEqual(heroChoice({ answered: true, living: false, onRepeat: ['b', 'a', 'a'], waitedMs: 0 }), { kind: 'on-repeat', albumKey: 'a' })
    assert.deepEqual(heroChoice({ answered: true, living: false, onRepeat: [], waitedMs: 0 }), { kind: 'none' })
  })
  it('the hold is bounded: after HERO_HOLD_MS it draws what it has', () => {
    assert.deepEqual(heroChoice({ answered: false, living: false, onRepeat: ['a'], waitedMs: HERO_HOLD_MS }), { kind: 'on-repeat', albumKey: 'a' })
    assert.deepEqual(heroChoice({ answered: false, living: false, onRepeat: null, waitedMs: HERO_HOLD_MS }), { kind: 'none' })
  })
  it('On Repeat\'s top album: most songs on the list, ties to the earlier', () => {
    assert.equal(topOnRepeatAlbum(['x', 'y', 'y', 'x', 'z']), 'x')
    assert.equal(topOnRepeatAlbum(['x', 'y', 'y']), 'y')
    assert.equal(topOnRepeatAlbum([]), null)
    assert.equal(topOnRepeatAlbum(['', '']), null)
  })
})

describe('the hero', () => {
  const shows = [
    { date: '2026-12-20', venue: 'Webster Hall', artists: ['Geese'] },
    { date: '2026-12-05', venue: 'Brooklyn Paramount', artists: ['Geese', 'Opener'] },
    { date: '2026-11-01', venue: 'Past Room', artists: ['Geese'] },
    { date: '2026-12-01', venue: 'Elsewhere', artists: ['Someone Else'] },
  ]
  it('ties the album to the soonest upcoming show by its artist', () => {
    assert.equal(heroShowLine('Geese', shows, '2026-11-24'), 'Live at Brooklyn Paramount, Dec 5')
  })
  it('a show today still counts; a past one never does', () => {
    assert.equal(heroShowLine('Geese', shows, '2026-12-05'), 'Live at Brooklyn Paramount, Dec 5')
    assert.equal(heroShowLine('Geese', shows, '2026-12-06'), 'Live at Webster Hall, Dec 20')
    assert.equal(heroShowLine('Geese', shows, '2026-12-21'), null)
  })
  it('names compare folded (case, accents), and a headliner counts', () => {
    assert.equal(heroShowLine('GEESE', shows, '2026-11-24'), 'Live at Brooklyn Paramount, Dec 5')
    assert.equal(heroShowLine('Beyoncé', [{ date: '2026-12-02', venue: 'MSG', artists: [], headliners: ['Beyonce'] }], '2026-11-24'), 'Live at MSG, Dec 2')
  })
  it('no show by the artist: no line (nothing invented)', () => {
    assert.equal(heroShowLine('Pavement', shows, '2026-11-24'), null)
    assert.equal(heroShowLine('', shows, '2026-11-24'), null)
  })
  it('the byline: artist · year, or the artist alone', () => {
    assert.equal(heroByline('Geese', '2025'), 'Geese · 2025')
    assert.equal(heroByline('Geese', 2025), 'Geese · 2025')
    assert.equal(heroByline('Geese', ''), 'Geese')
    assert.equal(heroByline('Geese', 0), 'Geese')
    assert.equal(heroByline('Geese', 'unknown'), 'Geese')
  })
  it('a calendar day is never read as UTC (Dec 5 stays Dec 5)', () => {
    assert.equal(shortDay('2026-12-05'), 'Dec 5')
    assert.equal(shortDay('2027-01-01'), 'Jan 1')
  })
})

describe('the Home draws only what homeSections allows', () => {
  const home = src('views', 'HomeView.tsx')
  it('asks homeSections, and gates every band on it', () => {
    assert.match(home, /const sections = homeSections\(\{/)
    for (const s of ['welcome', 'hero', 'year-in-review', 'mixtapes', 'shelves', 'shows', 'news']) {
      assert.match(home, new RegExp(`sections\\.includes\\('${s}'\\)`), s)
    }
  })
  it('the Year in Review card is mounted only behind its December gate', () => {
    assert.match(home, /\{sections\.includes\('year-in-review'\) && <YirHomeCard \/>\}/)
    assert.equal(home.match(/<YirHomeCard/g)?.length, 1)
  })
  it('none of what was cut or moved is drawn on the Home', () => {
    for (const gone of ['<TonightOnJakeTunes', 'getRediscovery', 'getListeningMemory', 'getMusicNews',
      'getNotableReleases', 'getUpcomingReleasesPersonal', 'New This Week', 'On the Horizon', 'Today\'s pick', 'Rediscover']) {
      assert.ok(!home.includes(gone), `HomeView still has ${gone}`)
    }
  })
  it('the rows, in order: On Repeat, the months, Recently Added; Listen More is gone', () => {
    const shelves = src('components', 'HomeShelves.tsx')
    const at = (t: string): number => { const i = shelves.indexOf(t); assert.ok(i > 0, t); return i }
    assert.ok(at("title={HOME_ROW_TITLE['on-repeat']}") < at('{between}'))
    assert.ok(at('{between}') < at("title={HOME_ROW_TITLE['recently-added']}"))
    assert.match(home, /between=\{<HomeMonthRow /)
    assert.doesNotMatch(shelves, /listenMore|listen-more/)
    const rules = src('..', 'common', 'card-rules.ts')
    for (const t of ['On Repeat', 'Recently Added']) assert.match(rules, new RegExp(`: '${t}',`))
  })
  it('Music News is one line with See All to the news page', () => {
    assert.match(home, /\{sections\.includes\('news'\) && headline && \(/)
    assert.match(home, /dispatch\(\{ type: 'SET_VIEW', view: 'music-news' \}\)\}>See All</)
  })
  it('the hero has ▶ Play and Shuffle, and the Music Man line only for the album he wrote it about', () => {
    const hero = src('components', 'HomeHero.tsx')
    assert.match(hero, /TONIGHT ON JAKETUNES/)
    assert.match(hero, /<PlayButton className="home-hero-btn home-hero-btn--play"/)  // the one Play button (V7 #490)
    assert.match(hero, />Shuffle<\/button>/)
    assert.doesNotMatch(hero, /todaysPick|Today.s pick/)
    assert.match(hero, /heroChoice\(\{ answered: homeSpotlightAnswered\(\)/)
    assert.match(hero, /if \(choice\.kind === 'hold'\)/)
    assert.match(hero, /const mmLine = isLiving \? spot\.doc\?\.musicMan\?\.line \?\? null : null/)
    assert.match(hero, /heroShowLine\(album\.artist, shows, nyDate\(Date\.now\(\)\)\)/)
  })
})

describe('Home and Made for You are one page (2026-12-21)', () => {
  const sidebar = src('components', 'sidebar', 'Sidebar.tsx')
  const main = src('components', 'MainContent.tsx')
  const news = src('views', 'NewsView.tsx')
  const home = src('views', 'HomeView.tsx')
  it('Made for You has no row, no page and no view name; the mixtapes are on the Home', () => {
    for (const f of [sidebar, main, src('types.ts'), src('views', 'MixtapeView.tsx'), src('utils', 'albumBackLabel.ts')]) {
      assert.doesNotMatch(f, /made-for-you'/)
    }
    assert.equal(existsSync(join(R, 'views', 'MadeForYouView.tsx')), false)
    assert.match(home, /\{sections\.includes\('mixtapes'\) && <MadeForYou \/>\}/)
  })
  it('the months are a row on the Home, not sections in the sidebar', () => {
    assert.doesNotMatch(sidebar, /monthPlaylistId|yearsOf|useReleaseMonths/)
  })
  it('a tape thrown out while it is open lands on the Home', () => {
    assert.match(src('views', 'MixtapeView.tsx'), /libDispatch\(\{ type: 'SET_VIEW', view: 'home' \}\)/)
    assert.match(sidebar, /if \(wasOpen\) dispatch\(\{ type: 'SET_VIEW', view: 'home' \}\)/)
  })
  it('closing the Year in Review with nothing behind it lands on the Home', () => {
    assert.match(src('views', 'YearInReviewView.tsx'), /if \(canGoBack\) goBack\(\); else dispatch\(\{ type: 'SET_VIEW', view: 'home' \}\)/)
  })
  it('the news page has a view of its own', () => {
    assert.deepEqual(Object.keys(MOVED_OFF_HOME), ['music-news'])
    assert.match(main, /case 'music-news': viewElement = <NewsView \/>/)
    assert.match(news, /useMusicNews\(/)
  })
  it('New This Week and On the Horizon stay drawn on the For You page, which has no door since 2026-12-13', () => {
    assert.deepEqual(Object.keys(HIDDEN_WITH_FOR_YOU), ['new-this-week', 'on-the-horizon'])
    const forYou = src('views', 'NewForYouView.tsx')
    const first = forYou.indexOf('<ShopNewReleases />')
    assert.ok(first > 0 && first < forYou.indexOf('SHOP_PAGE_SECTIONS.map('), 'at the top, above the shop\'s own bands')
    const words: Record<string, string> = { 'new-this-week': '>New This Week<', 'on-the-horizon': '>On the Horizon<' }
    for (const [feature, where] of Object.entries(HIDDEN_WITH_FOR_YOU)) assert.ok(src(...where.drawnIn.split('/')).includes(words[feature]!), feature)
    assert.doesNotMatch(main, /NewForYouView/, 'no route to it')
  })
  it('Island Albums and Now Digging are drawn on no page', () => {
    assert.deepEqual(Object.keys(HIDDEN_WITH_MADE_FOR_YOU), ['island-albums', 'now-digging'])
    for (const f of [home, main]) assert.doesNotMatch(f, /TonightOnJakeTunes/)
    // The island ten themselves still have their shelf on Albums.
    assert.match(src('views', 'AlbumsView.tsx'), /<IslandAlbumsShelf/)
  })
  it('what was cut is drawn nowhere: Today\'s pick, Rediscover, the listening quote, Listen More', () => {
    assert.deepEqual([...CUT_FROM_HOME], ['todays-pick', 'rediscover', 'listening-quote', 'listen-more'])
    for (const page of [home, src('components', 'HomeHero.tsx')]) {
      assert.doesNotMatch(page, /todaysPick|getRediscovery|>Rediscover<|memory\?\.quote/)
    }
  })
})
