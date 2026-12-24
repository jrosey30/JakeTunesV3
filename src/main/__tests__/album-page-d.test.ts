// The album page — source locks.
// Brief 275 (2026-12-24, Jake on the drawing: "yes build it"): a dark page in the cover's own
// colour, the jewel case and the title holding still on the left, the songs and everything
// under them passing on the right. These pin the behaviours the rebuild had to keep and the
// rules it had to meet, so a later restyle can't quietly drop one. What the page SAYS is
// decided by common/album-page-plan.ts (album-page-plan.test.ts).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..', 'renderer')
const view = readFileSync(join(root, 'views', 'AlbumDetailView.tsx'), 'utf-8')
const css = readFileSync(join(root, 'styles', 'album-page.css'), 'utf-8')
const stageCss = readFileSync(join(root, 'styles', 'stage.css'), 'utf-8')
const pageCss = readFileSync(join(root, 'styles', 'album-stage.css'), 'utf-8')
const table = readFileSync(join(root, 'components', 'SongTable.tsx'), 'utf-8')
const block = (sheet: string, sel: string): string => {
  const at = sheet.indexOf(sel)
  assert.ok(at >= 0, `${sel} is in the stylesheet`)
  return sheet.slice(at, sheet.indexOf('}', at))
}

describe('album page — kept behaviours', () => {
  // V7 (2026-11-24): the songs are the one song table (components/SongTable.tsx),
  // inside the page's own scroll. Double-click, the song menu, dragging, the
  // star, ⌘I and the arrow keys are the table's (song-table.test.ts).
  it('the songs are the one song table, in the page\'s own scroll', () => {
    assert.match(view, /<SongTable\b/)
    assert.match(view, /scroll="page"/)
    assert.match(table, /onDoubleClick=\{\(\) => p\.onDoubleClick\(idx\)\}/)
    assert.match(table, /onContextMenu=\{\(e\) => p\.onContextMenu\(e, idx\)\}/)
    assert.match(table, /application\/jaketunes-tracks|TRACK_DRAG_TYPE/)
  })
  it('sorting by a column is the table\'s, kept per album', () => {
    assert.match(view, /useListSort\(`album:\$\{albumKey\}`\)/)
    assert.match(view, /sort=\{sort\}\s+onSort=\{setSort\}/)
  })
  it('the star after the name is the same star write as every list', () => {
    assert.match(table, /<TitleStar track=\{track\}/)
  })
  it('missing-audio badge, now-playing speaker in the # column and Cmd+I survive', () => {
    assert.match(table, /songs-cell-missing-badge/)
    assert.match(view, /playing \? <SpeakerPlayingIcon \/> : \(track\.trackNumber \|\| idx \+ 1\)/)
    assert.match(table, /'jaketunes-get-info'/)
  })
  it('keyboard: ↑/↓ move the selection, Return plays (the shared list keys)', () => {
    assert.match(table, /useTrackListKeys\(\{/)
    assert.doesNotMatch(view, /window\.addEventListener\('keydown', onKey, true\)/, 'no second copy of the keys')
  })
  it('its own short columns: #, Name, Artist only on multi-artist albums, Plays, Time', () => {
    assert.match(view, /const multiArtist = new Set\(tracks\.map/)
    assert.match(view, /columns=\{multiArtist \? ALBUM_COLUMNS_MULTI : ALBUM_COLUMNS\}/)
    assert.match(view, /const ALBUM_COLUMNS = \['title', 'playCount', 'time'\] as const/)
    assert.match(view, /const ALBUM_COLUMNS_MULTI = \['title', 'artist', 'playCount', 'time'\] as const/)
  })
  it("the page shows no Music Man's take: he gives one when asked (2026-11-13)", () => {
    assert.doesNotMatch(view, /getAlbumTake|Music Man’s take|Music Man's take\b.*<h4|apd-take-text/)
    assert.doesNotMatch(view, /handleToggleTake/)
  })
  it('the story is never clamped: its first sentence, then the rest behind "Read the whole story"', () => {
    assert.match(view, /albumStory\(info\?\.blurb\)/)
    assert.match(view, /Read the whole story ›/)
    for (const sel of ['.ad-story-first {', '.ad-story-next {']) assert.doesNotMatch(block(stageCss, sel), /line-clamp|ellipsis/, sel)
  })
  it('the disc handoff still finds the cover box, inside the photographed jewel case', () => {
    assert.match(view, /className="album-page-cover apd-cover"/)
    assert.match(view, /className="apd-case-lid"/)
    assert.match(view, /jewelCasePhotoVars\('--apd-f-'\)/)
    assert.match(block(css, '.apd-sleeve {'), /--apd-cover: 300px/)
  })
  it('pager reads "1 of N" beside "More by <Artist>"', () => {
    assert.match(view, /More by \{albumArtist\}/)
    assert.match(view, /\{curIdx \+ 1\} of \{siblingAlbums\.length\}/)
  })
  it('a declared set still plays and can be removed here; declaring is in the "•••"', () => {
    assert.match(view, /album-page-liveset-play" onClick=\{startShow\}>Play Full Set</)
    assert.match(view, /album-page-liveset-undeclare/)
    assert.match(view, /<RemoveConcertDialog/)
    assert.match(view, /className="concert-sheet album-page-sheet"/)
    assert.match(view, /e\.label === 'Declare Full Set' \? \{ \.\.\.e, disabled: mergeBusy, onClick: handleDeclare \}/)
  })
})

describe('album page — Brief 275', () => {
  it('is a dark page in the cover\'s own colour (the shared kit, not a second copy)', () => {
    assert.match(view, /className="album-page album-page--d jt-stage" style=\{pageStyle\}/)
    assert.match(view, /'--ad-page': pageColourHex\(tint\)/)
    assert.match(view, /knownCoverColour\(artHash\)/)
    assert.doesNotMatch(pageCss, /@font-face|@property/, 'the font and the page colour are stage.css\'s')
  })
  it('what it says is the plan\'s (the phone\'s rules)', () => {
    for (const fn of ['albumEyebrow', 'albumTitle', 'albumNumbers', 'albumStory', 'albumBand', 'albumCredits', 'allCreditsCount', 'allCredits', 'moreByRecords', 'kindUnderTitle']) {
      assert.match(view, new RegExp(`\\b${fn}\\(`), fn)
    }
    // mayShowInfo is asked where an answer lands (albumPageInfo.ts albumAnswers)
    assert.match(readFileSync(join(root, 'albumPageInfo.ts'), 'utf-8'), /\bmayShowInfo\(/)
  })
  it('the left column holds still: case, small line, title, Play / Shuffle / •••', () => {
    assert.match(block(pageCss, '.apg-left {'), /position: sticky/)
    assert.match(block(pageCss, '.apg-grid {'), /--apg-left: 452px/)
    const left = view.slice(view.indexOf('<aside className="apg-left"'), view.indexOf('</aside>'))
    const at = (s: string): number => { const i = left.indexOf(s); assert.ok(i >= 0, s); return i }
    assert.ok(at('apd-sleeve') < at('apg-eyebrow') && at('apg-eyebrow') < at('apg-title') && at('apg-title') < at('ad-btn--play'))
    assert.ok(at('ad-btn--play') < at('>{ICON_SHUFFLE}Shuffle<') && at('>{ICON_SHUFFLE}Shuffle<') < at('ad-btn--more'))
  })
  it('the title is never cut: sized from the font\'s own widths, and it wraps', () => {
    assert.match(view, /pixFit\(title\.main, titleRoom, ALBUM_TITLE_STEPS\)/)
    assert.match(block(pageCss, '.apg-title {'), /overflow-wrap: anywhere/)
    assert.doesNotMatch(pageCss, /text-overflow:\s*ellipsis|line-clamp/)
  })
  it('the right column, top to bottom: pager, songs, numbers, story, band and credits, More by', () => {
    const right = view.slice(view.indexOf('<div className="apg-right">'))
    const order = ['className="apg-pager"', '<SongTable', 'ad-nums apg-nums', 'ref={infoStartRef}', 'ad-story apg-story', 'className="apg-people"', 'className="apg-moreby"']
    let last = -1
    for (const s of order) { const i = right.indexOf(s); assert.ok(i > last, s); last = i }
  })
  it('the band heading sits above the row of tiles and credits: credits beside the band start level with the tiles, credits that wrap under need no spacer', () => {
    const people = view.slice(view.indexOf('className="apg-people"'), view.indexOf('className="apg-allcredits"'))
    const head = people.indexOf('<h2 className="ad-sec">The band</h2>')
    const row = people.indexOf('className="apg-people-row"')
    assert.ok(head > 0 && row > head, 'heading, then the row')
    assert.ok(people.indexOf('className="apg-band"') > row && people.indexOf('className="apg-credits"') > row, 'tiles and credits inside the row')
    assert.match(pageCss, /\.apg-people-row\s*\{[^}]*flex-wrap:\s*wrap/)
    assert.doesNotMatch(view + pageCss, /apg-credits--beside/)
  })
  it('a declared concert\'s one long file ("… (Live Set)") is not a record: no tile in "More by", no place in the pager', () => {
    assert.match(view, /const mergedSetIds = useMemo\(\(\) => new Set\(Object\.values\(liveSnap\.sets\)\.map\(\(e\) => e\.mergedTrackId\)\), \[liveSnap\]\)/)
    const pager = view.slice(view.indexOf('const siblingAlbums = useMemo'), view.indexOf('const curIdx'))
    const more = view.slice(view.indexOf('const moreBy = useMemo'), view.indexOf('return moreByRecords('))
    for (const [name, body] of [['pager', pager], ['more by', more]] as const) {
      assert.match(body, /if \(mergedSetIds\.has\(t\.id\)\) continue/, name)
    }
    assert.ok(view.indexOf('const mergedSetIds') < view.indexOf('const siblingAlbums = useMemo'), 'known before the pager is worked out')
  })
  it('each song has the orange play line with "N plays", in rows 40 px tall', () => {
    assert.match(view, /rowHeight=\{40\}/)
    assert.match(view, /playLine=\{narrowSongs \? 56 : 150\}/)
    assert.match(table, /className="songs-playline" style=\{\{ width: Math\.max\(2, Math\.round\(\(p\.playLine \?\? 0\) \* share\)\) \}\}/)
    assert.match(table, /\{plays\} \{plays === 1 \? 'play' : 'plays'\}/)
    assert.match(table, /playShare\(plays, p\.playMost\)/)
  })
  it('gone: the brushed-metal header, the facts line, the status line, every line that filled space', () => {
    assert.doesNotMatch(view, /apd-head|apd-facts|apd-statusbar|apd-body|apd-cred|apd-people/)
    assert.doesNotMatch(view, /Loading album history|Album history unavailable|No album history|Looking up/)
    assert.doesNotMatch(pageCss, /repeating-linear-gradient/)
  })
  it('a section with nothing to say is left out, heading and all', () => {
    assert.match(view, /\{numbers\.length > 0 && \(/)
    assert.match(view, /\{story && \(/)
    assert.match(view, /\{\(band\.length > 0 \|\| credits\.length > 0\) && \(/)
    assert.match(view, /\{settled && moreBy\.length > 0 && \(/)
  })
  it('the lower sections are whole at once from the kept copy, and a late answer never moves the page', () => {
    assert.match(view, /useState<AlbumPageInfo \| null>\(\(\) => keptAlbumInfo\(albumKey\)\)/)
    // what an answer does when it lands is albumAnswers (albumPageInfo.ts), driven by
    // album-page-info.test.ts: kept always, shown only where nothing moves
    assert.match(view, /const offer = albumAnswers\(albumKey, \{/)
    assert.doesNotMatch(view, /setTimeout\([^)]*280\)/, 'the asks no longer wait behind the first paint')
  })
  it('the same three asks as before; the album page never asks homemini for an artist page', () => {
    for (const ask of ['getAlbumPersonnel', 'getAlbumInfo', 'getAlbumBlurb']) assert.match(view, new RegExp(`api\\.${ask}\\?\\.\\(`), ask)
    assert.match(view, /artistProfileStore\.peek\(albumArtist\)/)
    assert.doesNotMatch(view, /artistProfileStore\.open|useArtistProfile|artistProfileGet|artistProfileRefresh/)
  })
  it('the Top 1000 count is read once, at open', () => {
    assert.match(view, /const \[topRanks\] = useState\(\(\) => peekTop1000Ranks\(\)\)/)
    assert.doesNotMatch(view, /useTop1000/)
  })
})

describe('album page — standing rules', () => {
  it('names never ellipsize in the album styles', () => {
    assert.doesNotMatch(pageCss, /text-overflow:\s*ellipsis/)
    assert.doesNotMatch(css.slice(css.indexOf('The album page (AlbumDetailView) is a dark page')), /text-overflow:\s*ellipsis/)
  })
  it('small orange text: the light orange on the dark page, the text-safe token on a light one', () => {
    const vars = readFileSync(join(root, 'styles', 'variables.css'), 'utf-8')
    assert.match(vars, /--accent-text:\s*#C14201;/)
    assert.match(block(css, '.apd-artist {'), /color: var\(--accent-text\)/)
    assert.match(stageCss, /--ad-link: #FF8B4A;/)
    assert.match(block(stageCss, '.ad-link {'), /color: var\(--ad-link\)/)
    assert.match(block(stageCss, '.ad-eyebrow {'), /color: var\(--ad-peach\)/)
  })
  it('the logo orange is never the colour of words on the album page: only of the two glyphs named here', () => {
    // Every rule of the page's sheet, whatever order its declarations are in. The logo orange on
    // this dark page is for fills and glyphs; words take the light orange (--ad-link, --ad-peach).
    const GLYPHS = ['.apg-songs .songs-row--playing .songs-cell--lead', '.apg-songs .title-row-star--filled']
    const orange = /^(var\(--ad-orange\)|var\(--accent\)|#fd5601)$/i
    const textOrange: string[] = []
    for (const m of pageCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = m[1].trim().replace(/\s+/g, ' ')
      for (const decl of m[2].split(';')) {
        const at = decl.indexOf(':')
        if (at < 0) continue
        if (decl.slice(0, at).trim() === 'color' && orange.test(decl.slice(at + 1).trim())) textOrange.push(selector)
      }
    }
    assert.deepEqual(textOrange.sort(), [...GLYPHS].sort())
  })
  it('no emoji glyphs in the view', () => {
    assert.doesNotMatch(view, /[\u{1F300}-\u{1FAFF}]/u)
  })
})
