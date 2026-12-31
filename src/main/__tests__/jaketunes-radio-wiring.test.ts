// JakeTunes Radio on the desktop (2026-12-13; Jake: "jaketunes radio enters
// jaketunes under full sets in side bar"): the sidebar row, the page, the way
// to homemini, and the rule that a radio song is never a play.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GO_PAGES } from '../../renderer/goAnywhere.ts'
import { backLabelForLocation, pageNameOf } from '../../renderer/utils/albumBackLabel.ts'

const SRC = join(import.meta.dirname, '..', '..')
const read = (p: string): string => readFileSync(join(SRC, p), 'utf-8')
/** Comments out, so a rule is about code, not about the words explaining it. */
const code = (p: string): string => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')

describe('JakeTunes Radio: where it lives', () => {
  it('the sidebar row sits directly under Full Sets and opens the radio page', () => {
    const sb = read('renderer/components/sidebar/Sidebar.tsx')
    // Radio is the next LIBRARY row after Full Sets. The iPod page sits
    // beside it, before Genres (locked in ipod-menu.test.ts): the merge that
    // put the two pages together is "Radio beside the new iPod page".
    assert.match(sb, /\{ label: 'Full Sets', view: 'concerts' \},\n(\s*\/\/.*\n)*\s*\{ label: 'Radio', view: 'radio' \},\n(\s*\/\/.*\n)*\s*\{ label: 'iPod', view: 'ipod-menu' \},/)
    assert.match(sb, /\n\s*radio: \(\n\s*<svg width="14" height="14"/, 'the row has its icon')
  })
  it('a view of its own, drawn by MainContent, with a name for Back and for Go Anywhere', () => {
    assert.match(read('renderer/types.ts'), /export type ViewName = [^\n]*\| 'radio'/)
    const mc = read('renderer/components/MainContent.tsx')
    assert.match(mc, /case 'radio': viewElement = <RadioView \/>/)
    assert.ok(GO_PAGES.some((p) => p.view === 'radio' && p.title === 'Radio'))
    assert.equal(backLabelForLocation({ view: 'radio', playlistId: null, smartPlaylistId: null, artist: null, albumKey: null }), '← Radio')
  })
  it('the bridge is mounted once in the shell, so the radio plays on every page', () => {
    const mc = code('renderer/components/MainContent.tsx')
    assert.equal(mc.match(/<JakeTunesRadioBridge \/>/g)?.length, 1)
  })
})

describe('JakeTunes Radio: homemini through main', () => {
  it('main registers both channels without growing index.ts, and preload exposes them', () => {
    assert.match(code('main/ipc/mobile-reads-ipc.ts'), /registerJakeTunesRadioIpc\(ipc\)/)
    assert.doesNotMatch(read('main/index.ts'), /jt-radio/)
    const ipc = code('main/ipc/jaketunes-radio-ipc.ts')
    assert.match(ipc, /ipc\.handle\('jt-radio:stations'/)
    assert.match(ipc, /ipc\.handle\('jt-radio:station'/)
    const pre = code('preload/index.ts')
    assert.match(pre, /jtRadioStations: \(\): Promise<unknown> => ipcRenderer\.invoke\('jt-radio:stations'\)/)
    assert.match(pre, /jtRadioStation: \(id: string\): Promise<unknown> => ipcRenderer\.invoke\('jt-radio:station', id\)/)
    assert.match(ipc, /ipc\.handle\('jt-radio:voice'/)
    assert.match(pre, /jtRadioVoice: \(key: string\): Promise<Uint8Array \| null> => ipcRenderer\.invoke\('jt-radio:voice', key\)/)
    assert.match(code('renderer/jtRadio.ts'), /if \(row\.voice\) return breakUrl\(row\.voice\)/)
  })
  it('a break names the station once: no song beside the logo, no second line in the pill', () => {
    assert.match(code('renderer/views/RadioView.tsx'), /onAir && radio\.track && !radio\.track\.voice && /)
    assert.match(code('renderer/components/playback/RadioNowPlaying.tsx'), /track\?\.voice \? ' ' : station\?\.name \?\? ' '/)
  })
  it('the client sends the companion header the shared way and logs nothing it was sent', () => {
    const c = code('main/jaketunes-radio-client.ts')
    assert.match(c, /withCompanionInit\(/)
    assert.doesNotMatch(c, /MOBILE_API_TOKEN|X-JakeTunes-Companion|console\.log/)
    assert.doesNotMatch(c, /method:\s*'(POST|PUT|PATCH|DELETE)'/, 'read-only toward homemini')
  })
})

describe('JakeTunes Radio: a radio song is never a play (Jake, 2026-12-11)', () => {
  const RADIO_FILES = [
    'renderer/jtRadioEngine.ts',
    'renderer/jtRadio.ts',
    'renderer/views/RadioView.tsx',
    'renderer/components/JakeTunesRadioBridge.tsx',
    'renderer/components/playback/RadioNowPlaying.tsx',
    'renderer/components/RadioStationLogo.tsx',
    'renderer/radioLogos.ts',
  ]
  // Every way a song becomes a play on this Mac or homemini: useAudio's
  // natural end (playCount + lastPlayedAt overrides, record-play), its skip
  // (record-skip), the library's player itself (playTrack / PLAY_TRACK, whose
  // end counts), the play log and the "someone is listening" flag.
  const PLAY_PATHS = [
    /recordPlay/, /recordSkip/, /record-play/, /record-skip/,
    /saveMetadataOverride/, /playCount/, /lastPlayedAt/,
    /\bplayTrack\b/, /PLAY_TRACK/, /NEXT_TRACK/, /ADD_TO_QUEUE/, /PLAY_NEXT/,
    /setPlaybackActive/, /usageLog/, /logAudioEvent/, /getPlayEventsPath/,
    /listeningContext/, /useListeningContext/, /noteStart/, /from ['"].*\/listening['"]/,
  ]
  for (const f of RADIO_FILES) {
    it(`${f} reaches none of them`, () => {
      const body = code(f)
      for (const p of PLAY_PATHS) assert.doesNotMatch(body, p, `${f}: ${p}`)
    })
  }
  it('the radio has its own <audio>: it never goes through the library\'s player', () => {
    const engine = code('renderer/jtRadioEngine.ts')
    assert.doesNotMatch(engine, /from ['"].*useAudio/)
    assert.doesNotMatch(engine, /Howl/)
    assert.match(code('renderer/jtRadio.ts'), /makeAudio: \(\) => new Audio\(\)/)
    // The page only PAUSES the library before it tunes in.
    const view = code('renderer/views/RadioView.tsx')
    assert.match(view, /if \(pb\.isPlaying\) togglePlayPause\(\)\n\s*void jtRadio\.tune\(id\)/)
    assert.equal(view.match(/togglePlayPause\(\)/g)?.length, 1)
  })
  it('no skip, no seek, no queue on the radio: tune, turn off, and the volume', () => {
    const api = code('renderer/jtRadioEngine.ts').split('return {\n    snapshot:')[1] ?? ''
    const methods = [...api.matchAll(/^ {4}(?:async )?([a-zA-Z]+)\(/gm)].map((m) => m[1]).sort()
    assert.deepEqual(methods, ['clock', 'setVolume', 'stop', 'subscribe', 'tune'])
  })
})

describe('Radio: the song once, in the pill (Jake: "station should appear in the now playing pill. with cant be redundant")', () => {
  it('while the radio is on the toolbar pill is the radio\'s; the library\'s stays mounted under it', () => {
    const tb = code('renderer/components/playback/Toolbar.tsx')
    assert.match(tb, /\{radioOn && <RadioNowPlaying \/>\}/)
    assert.match(tb, /display: radioOn \? 'none' : 'contents' \}\}><NowPlayingActions><NowPlaying \/><\/NowPlayingActions>/)
  })
  it('the pill shows the song, the artist, the station\'s logo and the clock', () => {
    const pill = code('renderer/components/playback/RadioNowPlaying.tsx')
    // A real station (2026-12-21) has no song: its call letters and what it is stand there instead.
    assert.match(pill, /now-playing-title">\{live \? live\.call : track\?\.title/)
    assert.match(pill, /now-playing-artist">\{live \? live\.name : track\?\.artist/)
    assert.match(pill, /<RadioStationLogo station=\{station\} size="mark" \/>/)
    assert.match(pill, /formatScrubberClock\(/)
  })
  it('the logo is the bundled one, homemini\'s only an override, the name when there is neither (Jake: "put the logos in")', () => {
    const maps = code('renderer/radioLogos.ts')
    assert.match(maps, /export function radioLogoSrc\(station: Pick<RadioStationInfo, 'id' \| 'logo'>\): string \| null \{\n {2}return station\.logo \?\? bundledRadioLogo\(station\.id\)\n\}/)
    const logo = code('renderer/components/RadioStationLogo.tsx')
    assert.match(logo, /const src = radioLogoSrc\(station\)/)
    assert.match(logo, /src\n?\s*\? <img[^>]*src=\{src\}/)
    assert.match(logo, /: <span className=\{cls\}>\{station\.name\}<\/span>/)
    // No other file matches a station to a picture.
    for (const f of ['renderer/views/RadioView.tsx', 'renderer/components/playback/RadioNowPlaying.tsx', 'renderer/jtRadio.ts']) {
      assert.doesNotMatch(code(f), /assets\/radio-logos|\.logo\b/, f)
    }
  })
  it('the pill wears the station\'s mark at its left, as tall as the pill allows (Jake: "make the logos bigger"), and names the station once in words under the song', () => {
    const pill = code('renderer/components/playback/RadioNowPlaying.tsx')
    assert.match(pill, /const marked = station !== null && radioLogoSrc\(station\) !== null/)
    assert.match(pill, /\{marked && station \? <span className="jt-radio-pill-mark"><RadioStationLogo station=\{station\} size="mark" \/><\/span> : null\}/)
    assert.match(pill, /jt-radio-pill-station">\{live \? `\$\{live\.number\} \$\{live\.band\}` : track\?\.voice \? ' ' : station\?\.name \?\? ' '\}<\/span>/)
    const css = code('renderer/styles/jt-radio-logo.css')
    // The receiver's display: the logo stands taller than the channel digits.
    assert.match(css, /\.jt-station-logo--display\.jt-station-logo--image \{ height: clamp\(96px, 10vw, 136px\);/)
    // 56 px in the 68 px pill (66 inside its bezel): 5 px of air above and below.
    assert.match(css, /\.jt-station-logo--mark\.jt-station-logo--image \{[^}]*width: 56px;[^}]*height: 56px;/)
    assert.match(css, /\.jt-radio-pill-mark \{[^}]*left: 6px;[^}]*top: 50%;[^}]*transform: translateY\(-50%\);/)
    // The song keeps equal room on both sides (centred); only the time bar's
    // left end moves, to start clear of the mark (6 + 56 = 62 px; it starts at 68).
    assert.match(css, /\.jt-radio-pill--marked \.now-playing-info \{ padding: 0 48px; \}/)
    assert.match(css, /\.jt-radio-pill--marked \.scrubber-row \{ margin-left: 46px; \}/)
  })
  it('the Radio page\'s display shows the station\'s logo and, beside it, the song on air (Jake: "song artist info etc should appear in that dead space")', () => {
    const view = code('renderer/views/RadioView.tsx')
    assert.match(view, /<RadioStationLogo station=\{shownStation\} size="display" \/>/)
    assert.match(view, /const onAirSong = onAir && radio\.track && !radio\.track\.voice && shownStation\?\.id === radio\.stationId \? radio\.track : null/,
      'only the song of the station the needle is on, never while turning past another')
    const song = view.slice(view.indexOf('className="jt-rx-song"'), view.indexOf('<div className="jt-rx-rule" />'))
    assert.match(song, /onAirSong\.title/)
    assert.match(song, /onAirSong\.artist/)
    assert.match(song, /onAirSong\.album/)
    assert.doesNotMatch(view, /AlbumArtImage/, 'the station\'s logo is the display\'s picture; no cover beside it')
    const css = read('renderer/styles/jt-radio.css')
    assert.match(css, /\.jt-rx-song \{[^}]*flex: 1 1 auto;[^}]*min-width: 0;/, 'the song takes the room right of the logo')
  })
  it('the pill\'s buttons, Space, ⌘← ⌘→ and the media keys ask the radio first', () => {
    const tc = code('renderer/components/playback/TransportControls.tsx')
    assert.match(tc, /if \(!radioTransportNow\('previous'\)\) prevTrack\(\)/)
    assert.match(tc, /if \(!radioTransportNow\('play-pause'\)\) togglePlayPause\(\)/)
    assert.match(tc, /if \(!radioTransportNow\('next'\)\) nextTrack\(\)/)
    const app = code('renderer/App.tsx')
    for (const a of ["'play-pause': () => { if (!radioTransportNow('play-pause')) togglePlayPause() }",
      "'previous': () => { if (!radioTransportNow('previous')) prevTrack() }",
      "'next': () => { if (!radioTransportNow('next')) nextTrack() }",
      "case 'play-pause': if (!radioTransportNow('play-pause')) togglePlayPause(); break",
      "case 'next-track': if (!radioTransportNow('next')) nextTrack(); break",
      "case 'prev-track': if (!radioTransportNow('previous')) prevTrack(); break"]) {
      assert.ok(app.includes(a), a)
    }
  })
  it('it is called Radio everywhere (Jake: "\'jaketunes radio\' should just say \'Radio\'")', () => {
    for (const f of ['renderer/components/sidebar/Sidebar.tsx', 'renderer/goAnywhere.ts', 'renderer/utils/albumBackLabel.ts',
      'renderer/components/chrome/Breadcrumb.tsx', 'renderer/views/RadioView.tsx', 'renderer/components/playback/RadioNowPlaying.tsx',
      'renderer/components/playback/TransportControls.tsx']) {
      assert.doesNotMatch(code(f), /JakeTunes Radio/, f)
    }
    assert.equal(pageNameOf('radio'), 'Radio', 'the title bar names the page Radio')
  })
})

describe('Radio: turning the knob never moves the page (Jake: "turning it causes the page to jiggle heavily")', () => {
  it('the logo\'s place in the display is the logo\'s height with or without a logo, so passing a station never resizes the faceplate', () => {
    const css = read('renderer/styles/jt-radio.css')
    const logoCss = read('renderer/styles/jt-radio-logo.css')
    const imageHeight = logoCss.match(/\.jt-station-logo--display\.jt-station-logo--image \{[^}]*height: (clamp\([^)]*\))/)?.[1]
    assert.ok(imageHeight, 'the display logo has a height')
    const slot = css.match(/\.jt-rx-station-logo \{([^}]*)\}/)?.[1] ?? ''
    assert.match(slot, new RegExp(`(^|[;\\s])height: ${imageHeight.replace(/[()]/g, '\\$&')}`), 'the slot is exactly as tall as the logo')
    assert.match(slot, /overflow: hidden/, 'a name in type never makes it taller')
  })
  it('a scroll on the knob tunes the dial and never scrolls the page', () => {
    const v = code('renderer/views/RadioView.tsx')
    assert.match(v, /addEventListener\('wheel', [^,]+, \{ passive: false \}\)/)
    assert.match(v, /preventDefault\(\)/)
    assert.doesNotMatch(v, /onWheel=/, 'React\'s wheel handler is passive and can\'t stop the page')
  })
})

describe('Radio: a receiver on the page, not the page (Jake: "make the radio a little smaller. its like too big")', () => {
  it('the faceplate is at most 940 px wide and as tall as what is on it, never stretched to the window', () => {
    const css = read('renderer/styles/jt-radio.css')
    const face = css.match(/\.jt-rx \{([^}]*)\}/)?.[1] ?? ''
    assert.match(face, /width: min\(100%, 940px\);/)
    assert.doesNotMatch(face, /min-height/)
  })
})
