// Preferences › AI › AI Music: what homemini's list becomes, its words, and what Keep sends.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { aiMusicKeptLine, aiMusicStatus, aiMusicReasons, parseAiMusicList } from '../../common/ai-music.ts'
import { createAiMusicClient } from '../ai-music-client.ts'

const ANSWER = { ok: true, flagged: [{ id: 7, why: 'confirmed', says: 'Suno' }, { id: 9, why: 'probable', isrc: 'QT8CK2600001', year: 2026 }], kept: [3], checked: 5676, toCheck: 12, lastAt: 1 }
const reply = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body, text: async () => JSON.stringify(body) })

describe('the list', () => {
  it('keeps its order; a row this build doesn’t know is left out', () => {
    assert.deepEqual(parseAiMusicList({ ...ANSWER, flagged: [...ANSWER.flagged, { id: 11, why: 'hum' }, { id: '12', why: 'probable' }, null] }),
      { flagged: ANSWER.flagged, kept: [3], checked: 5676, toCheck: 12 })
  })
  it('carries what is known of the recording, and nothing that isn’t one', () => {
    const rows = [{ id: 2, why: 'probable', isrc: 'QT8CK2600001', year: 2026, deezer: 77, since: 2016, listed: true }, { id: 3, why: 'probable', isrc: '<b>', year: 'then', listed: 'yes', says: '  ' }]
    assert.deepEqual(parseAiMusicList({ ...ANSWER, flagged: rows })?.flagged, [rows[0], { id: 3, why: 'probable' }])
  })
  it('every reason in plain words, with where it comes from, and what speaks against it', () => {
    const all = aiMusicReasons({ id: 1, why: 'probable', year: 2026, deezer: 77, since: 2016, listed: true })
    assert.deepEqual(all.map((r) => r.text), [
      'Every part of the song has the pattern AI music generators leave.',
      'A real recording that was restored or remastered with AI tools can have it too.', 'This recording was registered in 2026.',
      'The name is also on a public list of AI acts. That alone is never enough to flag a song.', 'The artist’s page goes back to 2016, so this could be a real musician using AI, or someone else with the same name.',
    ])
    assert.equal(all[2].url, 'https://www.deezer.com/track/77')
    assert.ok(all.every((r) => !r.url || r.url.startsWith('https://')))
    assert.deepEqual(aiMusicReasons({ id: 1, why: 'confirmed', says: 'made with suno' }), [{ text: 'The file’s own notes say “made with suno”.' }])
    assert.equal(aiMusicReasons({ id: 1, why: 'probable', year: 2026, since: 2026 }).length, 3)   // being new is no reason
  })
  it('anything else is no list, never an empty one', () => {
    for (const bad of [null, [], {}, { ok: false }, { ok: true, flagged: [] }, '<html>']) assert.equal(parseAiMusicList(bad), null)
  })
  it('says how it stands in one line', () => {
    assert.equal(aiMusicStatus(0, { checked: 5676, toCheck: 0 }), 'Nothing suspicious in 5,676 songs.')
    assert.equal(aiMusicStatus(0, { checked: 5676, toCheck: 2 }, 1), '5,676 songs checked. 2 left to check.')
    assert.equal(aiMusicStatus(1, { checked: 10, toCheck: 0 }), '1 song to review.')
    assert.equal(aiMusicStatus(13, { checked: 10, toCheck: 1412 }), '13 songs to review. 1,412 left to check.')
    assert.equal(aiMusicStatus(0, { checked: 0, toCheck: 5676 }), 'The first check hasn’t finished yet.')
    assert.equal(aiMusicKeptLine(1), '1 song you kept')
    assert.equal(aiMusicKeptLine(4), '4 songs you kept')
  })
})

describe('homemini', () => {
  it('reads the list; an error, a page or no answer is "not now"', async () => {
    const client = (f: () => Promise<unknown>) => createAiMusicClient({ baseUrl: 'http://mini:3000/', fetchImpl: f as never, warn: () => {} })
    assert.deepEqual(await client(async () => reply(200, ANSWER)).list(), { ok: true, list: parseAiMusicList(ANSWER) })
    assert.deepEqual(await client(async () => reply(404, {})).list(), { ok: false })
    assert.deepEqual(await client(async () => { throw new Error('away') }).list(), { ok: false })
  })
  it('Keep sends the song and the choice, and only a 200 is a yes', async () => {
    const sent: Array<[string, unknown]> = []
    let status = 200
    const c = createAiMusicClient({ baseUrl: 'http://mini:3000', warn: () => {}, fetchImpl: (async (url: string, init: { body: string }) => { sent.push([url, JSON.parse(init.body)]); return reply(status, {}) }) as never })
    assert.deepEqual(await c.keep(7, true), { ok: true })
    assert.deepEqual(sent, [['http://mini:3000/api/ai-music/keep', { id: 7, keep: true }]])
    status = 503
    assert.deepEqual(await c.keep(7, false), { ok: false })
    assert.deepEqual(await c.keep('7', true), { ok: false })
    assert.equal(sent.length, 2)
  })
})
