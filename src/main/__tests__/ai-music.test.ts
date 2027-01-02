// Preferences › AI › AI Music: what homemini's list becomes, its words, and what Keep sends.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { aiMusicKeptLine, aiMusicStatus, aiMusicWhyLine, parseAiMusicList } from '../../common/ai-music.ts'
import { createAiMusicClient } from '../ai-music-client.ts'

const ANSWER = { ok: true, flagged: [{ id: 7, why: 'sure' }, { id: 9, why: 'trace' }], kept: [3], checked: 5676, toCheck: 12, lastAt: 1 }
const reply = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body, text: async () => JSON.stringify(body) })

describe('the list', () => {
  it('keeps its order; a row this build doesn’t know is left out', () => {
    assert.deepEqual(parseAiMusicList({ ...ANSWER, flagged: [...ANSWER.flagged, { id: 11, why: 'hum' }, { id: '12', why: 'sure' }, null] }),
      { flagged: [{ id: 7, why: 'sure' }, { id: 9, why: 'trace' }], kept: [3], checked: 5676, toCheck: 12 })
  })
  it('carries what is known of the artist, and nothing that isn’t one', () => {
    const rows = [{ id: 1, why: 'confirmed' }, { id: 2, why: 'sure', since: 2009, live: true }, { id: 3, why: 'sure', since: 'then', live: 'yes' }]
    assert.deepEqual(parseAiMusicList({ ...ANSWER, flagged: rows })?.flagged, [{ id: 1, why: 'confirmed' }, { id: 2, why: 'sure', since: 2009, live: true }, { id: 3, why: 'sure' }])
  })
  it('each answer in plain words', () => {
    assert.equal(aiMusicWhyLine({ why: 'confirmed' }), 'AI-made. It has the pattern, and a public list of AI acts has the name.')
    assert.equal(aiMusicWhyLine({ why: 'sure' }), 'Clear AI pattern')
    assert.equal(aiMusicWhyLine({ why: 'sure', since: 2009, live: true }), 'Clear AI pattern, but the artist has music from 2009.')
    assert.equal(aiMusicWhyLine({ why: 'sure', live: true }), 'Clear AI pattern, but the artist plays live.')
    assert.equal(aiMusicWhyLine({ why: 'trace' }), 'Faint AI pattern')
    assert.equal(aiMusicWhyLine({ why: 'listed' }), 'Faint AI pattern, and a public list of AI acts has the name.')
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
