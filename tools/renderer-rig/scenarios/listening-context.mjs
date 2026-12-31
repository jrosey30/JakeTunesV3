// What keeping why songs start costs while a song plays (Brief 278): the queue is the whole library, two
// songs are picked, one plays for 15 seconds, and two pages are opened while it does. RIG_LISTENING=on
// says what main says when this Mac's switch is on; without it the app is as it ships. The notes say
// what was written. A page with a song playing is never quiet, so the steps are capped, not settled:
// read the long tasks and the frames, not "settled". Pages with nothing playing: baseline.mjs.
//
// Run at 15k, 30k and 50k, on the build before and the build after, then compare.mjs. The songs are silent.
const ON = process.env.RIG_LISTENING === 'on'
const kept = []

export function setup(backend) {
  backend.playSilence = true
  backend.override('listeningContext', (events) => { kept.push(...events) })
}

export default async function listeningContext(h) {
  if (ON) h.emit('onListeningContext')
  await h.move(720, 450)
  await h.settle(400, 3000)
  const side = (text) => () => h.clickText(text, { within: '.sidebar' })
  await h.step('open songs', side('Songs'), { expect: 'songs' })
  const play = (row) => async () => {
    await h.page(`document.querySelector('.songs-row[data-row-idx="${row}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
    await h.waitFor(`document.querySelector('.songs-row[data-row-idx="${row}"]')?.classList.contains('songs-row--playing')`, { timeout: 5000, what: 'the playing row' })
  }
  const capped = { preSettle: false, capMs: 1500 }
  await h.step('play a song', play(2), capped)
  await h.step('play another', play(4), capped)
  await h.step('15 s of playing', () => h.sleep(15_000), capped)
  await h.step('albums while playing', side('Albums'), { ...capped, expect: 'albums' })
  await h.step('songs while playing', side('Songs'), { ...capped, expect: 'songs' })
  await h.step('play a third', play(6), capped)
  await h.sleep(2500)
  h.note('listening', { on: ON, sent: kept.length, first: kept[0]?.detail ?? null, last: kept.at(-1)?.detail ?? null })
  const causes = kept.map((e) => e.detail?.cause)
  const pass = ON ? causes.length === 2 && causes.every((c) => c === 'tap') : kept.length === 0
  h.note('listeningPass', pass)
  console.log(`listening: ${pass ? 'PASS' : 'FAIL'} ${ON ? 'on' : 'off'}, ${kept.length} sent (${causes.join(', ')})`)
}
