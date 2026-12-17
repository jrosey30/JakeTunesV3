// The sidebar's bottom-left cover follows the radio (2026-12-16; Jake: "can we also get the
// bottom left to actually be the song playing if on radio?"). A library song is played, a
// station is tuned, and the radio turned off: the cover is the library song's, then the
// radio song's, then the library song's again. With --shots, a screenshot of the radio on.
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/radio-cover.mjs --shots
let row = null

export function setup(backend) {
  backend.playSilence = true
  const { artist, album, trackIds, cues } = backend.picks.liveAlbum
  row = { id: trackIds[0], title: cues[0].title, artist, album, duration: 180000, path: ':iPod_Control:Music:F01:radio.m4a' }
  const station = { id: 'random', channel: 12, name: 'Random Radio' }
  backend.override('jtRadioStations', () => ({ ok: true, stations: [station] }))
  backend.override('jtRadioStation', () => ({ ok: true, doc: {
    station, serverNow: Date.now(), crate: { day: '2026-12-16', ids: [row.id] },
    slots: [{ id: row.id, start: Date.now() - 100, dur: 600000 }], tracks: [row],
  } }))
}

const square = `(() => { const i = document.querySelector('.album-art-square img'); return i ? { src: i.getAttribute('src'), album: i.alt } : { src: null, album: null } })()`

export default async function radioCover(h) {
  await h.clickText('Songs', { within: '.sidebar' })
  await h.waitFor(`!!document.querySelector('.songs-row[data-row-idx="3"]')`)
  await h.settle()
  await h.page(`document.querySelector('.songs-row[data-row-idx="3"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
  await h.waitFor(`!!document.querySelector('.songs-row--playing')`, { timeout: 5000, what: 'the library song' })
  await h.settle()
  const library = await h.page(square)
  await h.clickText('Radio', { within: '.sidebar' })
  await h.settle()
  await h.clickText('Random Radio')
  await h.waitFor(`document.querySelector('.jt-radio-pill .now-playing-title')?.textContent.trim().length > 0`, { timeout: 8000, what: 'the radio song in the pill' })
  await h.settle()
  const radio = await h.page(square)
  await h.screenshot('radio-on')
  await h.clickText('POWER')
  await h.waitFor(`!document.querySelector('.jt-radio-pill')`, { timeout: 5000, what: 'the radio off' })
  await h.settle()
  const after = await h.page(square)
  const pass = radio.album === row.album && library.album !== row.album && after.album === library.album
  h.note('radioCover', { pass, library, radio, after, onAir: row.album })
  console.log(`radio cover: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify({ library, radio, after, onAir: row.album })}`)
}
