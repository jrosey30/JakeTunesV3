// Brief 275: what an album's page shows, as rules. The record, its people and every count are made up.
// ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/AlbumPagePlan.swift (the phone's rules; its tests carry the same cases).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  albumEyebrow, albumKindWord, albumTitle, albumNumbers, mostPlays, playShare, albumStory, albumBand, tileRoles,
  albumCredits, roleText, splitRef, allCreditsCount, allCredits, mayShowInfo, moreByRecords, kindUnderTitle,
  type AlbumSong, type CreditLineIn,
} from '../../common/album-page-plan.ts'

const TITLES = ['Ferry Lights', 'Come Down Slow', 'Salt in the Radio', 'Copper Wires', 'Good Morning, Static', 'Lighthouse Year',
  'Window Seat', 'Sparrow Song', 'Northern Line', 'Quiet Orchard', 'Signal Fire', 'Something Under the Pier']
const PLAYS = [5, 4, 10, 6, 9, 4, 1, 4, 7, 5, 2, 1]
const record: AlbumSong[] = TITLES.map((title, i) => ({ title, trackNumber: i + 1, discNumber: 1, plays: PLAYS[i]!, duration: 295_000 }))

const line = (name: string, group: CreditLineIn['group'], roles: string[], allRoles = roles): CreditLineIn => ({ name, group, roles, allRoles })
const LINES: CreditLineIn[] = [
  line('Thomas Reyes', 'band', ['vocals', 'bass']),
  line('Wendell Okafor', 'band', ['drums', 'vocals']),
  line('Ada Marsh', 'band', ['guitar', 'lead vocals']),
  line('Ines Calder', 'guest', ['cello (12)']),
  line('Hal Brandt', 'production', ['producer', 'engineer']),
  line('The Paper Lanterns', 'production', ['producer', 'engineer']),
  line('Rosa Whitlock', 'production', ['mixing']),
  line('Jo Tanaka', 'production', ['engineer']),
  line('Cal Duarte', 'production', ['mixing (12)']),
]
const LINE_UP = [
  { name: 'Ada Marsh', photo: { url: '/api/artist-photo/ada.jpg' } },
  { name: 'Tom Reyes', photo: { url: '/api/artist-photo/tom.jpg' } },
  { name: 'Wen Okafor', photo: { url: '/api/artist-photo/wen.jpg' }, libraryArtist: 'Harbor Glass' },
]
const sameAs = (credit: string, member: string): boolean =>
  credit === member || (credit === 'Thomas Reyes' && member === 'Tom Reyes') || (credit === 'Wendell Okafor' && member === 'Wen Okafor')

describe('the small line above the title', () => {
  it('an album says the artist and the year', () => {
    assert.equal(albumEyebrow({ artist: 'The Paper Lanterns', kind: 'album', year: 1991 }), 'THE PAPER LANTERNS · 1991')
  })
  it('what is not an album says what it is, between the two', () => {
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'single', year: 2024 }), 'FLAT HOUR · SINGLE · 2024')
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'ep', year: 2023 }), 'FLAT HOUR · EP · 2023')
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'compilation', year: 1992 }), 'FLAT HOUR · COMPILATION · 1992')
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'live', year: 1994 }), 'FLAT HOUR · LIVE · 1994')
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'album', live: true, year: 1994 }), 'FLAT HOUR · LIVE · 1994')
    assert.equal(albumKindWord('album'), null)
  })
  it('no year leaves no dot', () => {
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'album' }), 'FLAT HOUR')
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'ep', year: 0 }), 'FLAT HOUR · EP')
    assert.equal(albumEyebrow({ artist: 'Flat Hour', kind: 'album', year: '1991' }), 'FLAT HOUR · 1991')
  })
})

describe('the title', () => {
  it('the kind is not said twice: a trailing "- EP" or "- Single" is dropped', () => {
    assert.deepEqual(albumTitle('Kite Season - EP'), { main: 'Kite Season', sub: null })
    assert.deepEqual(albumTitle('Shotgun - Single'), { main: 'Shotgun', sub: null })
    assert.deepEqual(albumTitle(' - EP'), { main: '- EP', sub: null }, 'a name is always left')
  })
  it('what is in brackets at the end goes on the quiet line', () => {
    assert.deepEqual(albumTitle('Low Tide Radio (Remastered)'), { main: 'Low Tide Radio', sub: 'Remastered' })
    assert.deepEqual(albumTitle('Room (LP3) (Deluxe) - EP'), { main: 'Room', sub: 'LP3 · Deluxe' })
    assert.deepEqual(albumTitle('Black [Explicit]'), { main: 'Black', sub: 'Explicit' })
    assert.deepEqual(albumTitle('(What’s the Story)'), { main: '(What’s the Story)', sub: null }, 'a title that is all brackets stays')
    assert.deepEqual(albumTitle('Tin Roof (Summer) Songs'), { main: 'Tin Roof (Summer) Songs', sub: null })
  })
})

describe('his numbers', () => {
  it('plays, songs, min, in the Top 1000', () => {
    assert.deepEqual(albumNumbers(record, 5), [
      { value: 58, label: 'plays' }, { value: 12, label: 'songs' }, { value: 59, label: 'min' }, { value: 5, label: 'in the Top 1000' },
    ])
  })
  it('zero and unknown are left out', () => {
    const unplayed = record.map((s) => ({ ...s, plays: 0 }))
    assert.deepEqual(albumNumbers(unplayed, null).map((n) => n.label), ['songs', 'min'])
    assert.deepEqual(albumNumbers(unplayed, 0).map((n) => n.label), ['songs', 'min'])
  })
  it('one play is a play', () => {
    assert.equal(albumNumbers([{ ...record[0]!, plays: 1 }, { ...record[1]!, plays: 0 }], null)[0]!.label, 'play')
  })
  it('one song says nothing its row does not, and one number alone is not a row', () => {
    const one = { title: 'Shotgun', trackNumber: 1, plays: 0, duration: 192_000 }
    assert.deepEqual(albumNumbers([one], null), [])
    assert.deepEqual(albumNumbers([{ ...one, plays: 7 }], null), [])
    assert.deepEqual(albumNumbers([{ ...one, plays: 7 }], 1).map((n) => n.label), ['plays', 'in the Top 1000'])
    assert.deepEqual(albumNumbers([], 3), [])
  })
})

describe('the line under a song', () => {
  it("is the song's share of the record's most played song", () => {
    assert.equal(mostPlays(record), 10)
    assert.equal(playShare(10, 10), 1)
    assert.equal(playShare(5, 10), 0.5)
    assert.equal(playShare(0, 10), null)
    assert.equal(playShare(undefined, 10), null)
    assert.equal(playShare(3, 0), null)
    assert.equal(playShare(30, 10), 1, 'never longer than its room')
  })
})

describe('the story', () => {
  it('is its first sentence, with the rest behind the link', () => {
    assert.deepEqual(albumStory('Released in 1991, it was their second album. Hal Brandt produced it in a boathouse.'),
      { sentence: 'Released in 1991, it was their second album.', rest: 'Hal Brandt produced it in a boathouse.' })
  })
  it('a one-sentence story has nothing more to read', () => {
    assert.deepEqual(albumStory('A single recorded in one afternoon.'), { sentence: 'A single recorded in one afternoon.', rest: '' })
  })
  it('no history is no section', () => {
    assert.equal(albumStory(''), null)
    assert.equal(albumStory(null), null)
    assert.equal(albumStory('  \n '), null)
  })
})

describe('the band', () => {
  it('is named as the band names them, in the line-up’s order, with what each played on this record', () => {
    const band = albumBand(LINES, LINE_UP, sameAs)
    assert.deepEqual(band.map((m) => m.name), ['Ada Marsh', 'Tom Reyes', 'Wen Okafor'])
    assert.deepEqual(band.map((m) => m.member?.photo?.url), ['/api/artist-photo/ada.jpg', '/api/artist-photo/tom.jpg', '/api/artist-photo/wen.jpg'])
    assert.deepEqual(band.map((m) => m.roles), ['Guitar, lead vocals', 'Vocals, bass', 'Drums, vocals'])
  })
  it('with no line-up the band is still named, as the sleeve has it', () => {
    const band = albumBand(LINES, [], sameAs)
    assert.deepEqual(band.map((m) => m.name), ['Thomas Reyes', 'Wendell Okafor', 'Ada Marsh'])
    assert.ok(band.every((m) => m.member === null))
  })
  it('whoever the line-up does not list comes after, in the sleeve’s order', () => {
    const band = albumBand([line('Zed Extra', 'band', ['keys']), ...LINES], LINE_UP.slice(0, 1), sameAs)
    assert.deepEqual(band.map((m) => m.name), ['Ada Marsh', 'Zed Extra', 'Thomas Reyes', 'Wendell Okafor'])
  })
  it('a solo artist on his own record is not a band', () => {
    assert.deepEqual(albumBand([line('Sam Solo', 'band', ['vocals', 'guitar']), line('Hal Brandt', 'production', ['producer'])], [], sameAs), [])
  })
  it('nobody is listed twice', () => {
    const band = albumBand([line('Ada Marsh', 'band', ['guitar']), line('Ada Marsh', 'band', ['vocals'])], LINE_UP, sameAs)
    assert.deepEqual(band.map((m) => m.name), ['Ada Marsh'])
  })
  it('track numbers are not on a tile', () => {
    assert.equal(tileRoles(['lead vocals (3, 4, 8–10, 13–17)', 'guitars (16, 17)', 'bass', 'keyboards (3–5, 9, 14–16)']), 'Lead vocals, guitars, bass, keyboards')
    assert.equal(tileRoles(['drums', 'drums (2)']), 'Drums')
    assert.equal(tileRoles([]), '')
  })
})

describe('the credits', () => {
  it('four plain lines: the guest, who produced it, who mixed it, the label', () => {
    assert.deepEqual(albumCredits({ lines: LINES, producer: 'Hal Brandt, The Paper Lanterns', label: 'Boathouse Records', songs: record }), [
      { label: 'GUEST', value: 'Ines Calder, cello on “Something Under the Pier”' },
      { label: 'PRODUCED', value: 'Hal Brandt, The Paper Lanterns' },
      { label: 'MIXED', value: 'Rosa Whitlock' },
      { label: 'LABEL', value: 'Boathouse Records' },
    ])
  })
  it('several guests are named, three at most, then counted', () => {
    const guests = ['A One', 'B Two', 'C Three', 'D Four', 'E Five'].map((n) => line(n, 'guest', ['strings']))
    assert.deepEqual(albumCredits({ lines: guests, songs: record }), [{ label: 'GUESTS', value: 'A One, B Two, C Three and 2 more' }])
    assert.deepEqual(albumCredits({ lines: guests.slice(0, 2), songs: record }), [{ label: 'GUESTS', value: 'A One, B Two' }])
  })
  it('with no producer on the record’s facts, whoever is credited as producer is named', () => {
    assert.deepEqual(albumCredits({ lines: LINES.filter((l) => l.group === 'production'), songs: record }).find((c) => c.label === 'PRODUCED'),
      { label: 'PRODUCED', value: 'Hal Brandt, The Paper Lanterns' })
  })
  it('someone who mixed one song is named only when nobody mixed the whole record', () => {
    assert.equal(albumCredits({ lines: [line('Cal Duarte', 'production', ['mixing (12)'])], songs: record })[0]!.value, 'Cal Duarte')
    assert.equal(albumCredits({ lines: LINES, songs: record }).find((c) => c.label === 'MIXED')!.value, 'Rosa Whitlock')
  })
  it('a line nobody can fill is not there', () => {
    assert.deepEqual(albumCredits({ lines: [], songs: record }), [])
    assert.deepEqual(albumCredits({ lines: [], label: '  ', producer: '', songs: record }), [])
  })
  it('"cello (12)" names the song when the page can: one number, one disc, the song on the page', () => {
    assert.equal(roleText('cello (12)', record), 'cello on “Something Under the Pier”')
    assert.equal(roleText('cello (40)', record), 'cello (40)')
    assert.equal(roleText('cello (3, 8)', record), 'cello (3, 8)')
    assert.equal(roleText('guitar (acoustic)', record), 'guitar (acoustic)')
    assert.equal(roleText('cello', record), 'cello')
    const twoDiscs = [...record, { title: 'Encore', trackNumber: 13, discNumber: 2, plays: 0, duration: 1 }]
    assert.equal(roleText('cello (12)', twoDiscs), 'cello (12)', 'two discs: the number counts across them, so the page cannot say which song')
    assert.equal(roleText('cello (12)', [...record, { ...record[11]!, title: 'Twice' }]), 'cello (12)')
    assert.deepEqual(splitRef('vocals (3, 8–10)'), { base: 'vocals', ref: '3, 8–10' })
    assert.deepEqual(splitRef('guitar (acoustic)'), { base: 'guitar (acoustic)', ref: null })
  })
  it('"All N credits" counts everyone, and is not offered when the tiles already show everyone', () => {
    assert.equal(allCreditsCount(LINES), 9)
    assert.equal(allCreditsCount(LINES.filter((l) => l.group === 'band')), null)
    assert.equal(allCreditsCount([]), null)
  })
  it('the whole list: the band, the guests, production, each with every part', () => {
    const all = allCredits(LINES, record)
    assert.deepEqual(all.map((g) => g.title), ['BAND', 'GUEST', 'PRODUCTION'])
    assert.deepEqual(all[1]!.lines, [{ name: 'Ines Calder', roles: 'Cello on “Something Under the Pier”' }])
    assert.equal(all[2]!.lines.length, 5)
  })
})

describe('what arrives after the page is up', () => {
  it('goes on the page only where nothing on screen moves', () => {
    assert.equal(mayShowInfo({ changed: true, settled: false, belowScreen: false }), true, 'the lower sections are not built yet')
    assert.equal(mayShowInfo({ changed: true, settled: true, belowScreen: true }), true, 'its place is under the window')
    assert.equal(mayShowInfo({ changed: true, settled: true, belowScreen: false }), false, 'kept for the next visit')
    assert.equal(mayShowInfo({ changed: false, settled: false, belowScreen: true }), false)
  })
})

describe('More by the artist', () => {
  const albums = [
    { key: 'a', name: 'Tin Roof Summer', year: 1989, kind: 'album' as const },
    { key: 'b', name: 'Good Morning, Static', year: 1991, kind: 'album' as const },
    { key: 'c', name: 'Low Tide Radio', year: 1993, kind: 'album' as const },
    { key: 'd', name: 'Kite Season - EP', year: 1990, kind: 'ep' as const },
    { key: 'e', name: 'Spare Rooms', year: 1992, kind: 'compilation' as const },
    { key: 'f', name: 'Live at the Boathouse', year: 1991, kind: 'live' as const },
  ]
  it('albums first, then the rest by kind, each newest first; never the record itself', () => {
    assert.deepEqual(moreByRecords(albums, 'b').map((r) => r.key), ['c', 'a', 'd', 'f', 'e'])
  })
  it('a tile says its kind only when it is not an album', () => {
    assert.equal(kindUnderTitle('album'), null)
    assert.equal(kindUnderTitle('ep'), 'EP')
    assert.equal(kindUnderTitle('compilation'), 'Compilation')
    assert.equal(kindUnderTitle('live'), 'Live')
    assert.equal(kindUnderTitle('single'), 'Single')
  })
})
