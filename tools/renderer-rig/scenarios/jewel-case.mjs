// JEWEL CASE — the Island Albums disc handoff, open and close, recorded (motion, not just frames).
//
//   Made for You → click the front cover: the case opens, the disc lifts, and the disc grows into
//   the album page (discHandoff.ts 'open'). Back: the album page shrinks into the disc, the disc
//   drops and the lid shuts ('close').
//
// What it records, for comparing two builds:
//   - every View Transition (kind disc-open / disc-close, the morph's duration, curve, and its
//     first and last keyframe) — run.json steps[].motion.transitions
//   - every other animation on the page during the step (the case's lid, tray, disc, shadows) —
//     steps[].motion.animations
//   - a filmstrip of each (results/<label>/film/case-open, film/case-close)
// The island picks are three fixture albums (the real ones come from homemini).
//
// Run: npm run rig -- --library 15k --scenario tools/renderer-rig/scenarios/jewel-case.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function setup(backend) {
  const picks = backend.picks.albums.slice(0, 3).map((a) => ({ artist: a.artist, album: a.album }))
  const state = (kind, values) => ({ kind, values, updatedAt: '2026-12-01T00:00:00.000Z', updatedBy: 'phone', pending: false, reachable: true, syncedAt: Date.now(), tailKnown: true })
  const reply = (kind) => kind === 'island-albums'
    ? { ok: true, state: state(kind, [...picks, ...Array.from({ length: 17 }, () => null)]) }
    : { ok: true, state: state(kind, Array.from({ length: 10 }, () => null)) }
  backend.override('syncedPicksGet', reply)
  backend.override('syncedPicksRefresh', reply)
}

export default async function jewelCase(h) {
  const back = () => h.key('[', ['meta'])
  await h.move(720, 450)
  await h.settle(400, 3000)
  await h.step('made for you', () => h.clickText('Made for You', { within: '.sidebar', exact: true }), { expect: 'made-for-you' })
  await h.waitFor(`!!document.querySelector('.tn-flow-cover--front')`, { timeout: 8000, what: 'the island covers' })
  await h.settle(500, 4000)
  await h.screenshot('01-shelf')
  await h.page(`__jtH.watchAnimations(true)`)

  const open = await h.step('open the case', async () => (await h.film('case-open', () => h.click({ selector: '.tn-flow-cover--front' }), { forMs: 2600 })).result, { expect: 'album:', navWaitMs: 4000, shot: '02-album' })
  await sleep(400)
  const close = await h.step('back into the case', async () => (await h.film('case-close', back, { forMs: 2600 })).result, { expect: 'made-for-you', navWaitMs: 4000, shot: '03-shelf-again' })
  await h.page(`__jtH.watchAnimations(false)`)

  const summary = (rec) => ({
    nav: (rec.nav || [])[0] ? `${rec.nav[0].from} → ${rec.nav[0].to} (${rec.nav[0].kind})` : null,
    transitions: (rec.motion?.transitions || []).map((t) => ({ kind: t.kind, morph: t.morph, skipped: t.skipped, anims: t.anims.map((a) => `${a.pseudo} ${a.durationMs}ms ${a.first?.easing || a.easing}`) })),
    animations: (rec.motion?.animations || []).map((a) => `${a.target}${a.pseudo || ''} ${a.name || a.type} ${a.durationMs}ms +${a.delayMs}`),
  })
  const s = { open: summary(open), close: summary(close) }
  h.note('jewelCase', s)
  const ok = s.open.transitions.some((t) => t.kind === 'disc-open' && !t.skipped) && s.close.transitions.some((t) => t.kind === 'disc-close' && !t.skipped)
  console.log(`JEWEL CASE: ${ok ? 'OPEN AND CLOSE RAN' : 'MISSING A HANDOFF'} ${JSON.stringify({ open: s.open.transitions.map((t) => t.kind), close: s.close.transitions.map((t) => t.kind), caseAnimations: [s.open.animations.length, s.close.animations.length] })}`)
}
