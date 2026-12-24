import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  artistEyebrow, shortPlace, artistNumbers, firstSentence, artistStory, recordOrder, RECORD_GROUP_ORDER,
  notOwnedRecords, notOwnedLine, bandTitle, nearArtists, pageFacts, headerCovers, planRepeats, memberRoles,
  keepIfSame, personaByTrack, nextFillCount, EVERY_SONG_FIRST, EVERY_SONG_BATCH,
} from '../../common/artist-page-plan.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The artist page's plan on the Mac (Brief 275). Synthetic artists only.

describe('the line above the name', () => {
  test('place and years, the state shortened; never "Artist", never "Since"', () => {
    assert.equal(artistEyebrow({ place: 'Aberdeen, Washington', since: '1987', until: '1994' }, []), 'Aberdeen, WA · 1987–1994')
    assert.equal(artistEyebrow({ place: 'Brooklyn, New York', since: '2016' }, []), 'Brooklyn, NY · 2016')
    assert.equal(artistEyebrow({ place: 'London, England', since: '1977', until: '1977' }, []), 'London, England · 1977')
    assert.equal(artistEyebrow({ place: '', until: '1980' }, []), '1980')
    for (const line of [artistEyebrow({ place: 'Leeds', since: '2001' }, []), artistEyebrow(null, [{ genre: 'Rock', year: 1999 }])]) {
      assert.ok(!/artist|since|until/i.test(line ?? ''), line ?? '')
    }
  })

  test('only a trailing US state after a comma is shortened', () => {
    assert.equal(shortPlace('Athens, Georgia'), 'Athens, GA')
    assert.equal(shortPlace('New York'), 'New York')
    assert.equal(shortPlace('London, England'), 'London, England')
    assert.equal(shortPlace('  Washington, District of Columbia '), 'Washington, DC')
  })

  test('no profile: what the songs say (commonest genre, their years); nothing known is nothing', () => {
    const songs = [{ genre: 'Post-Punk', year: 1979 }, { genre: 'Post-Punk', year: '1981' }, { genre: 'Rock', year: 1980 }, { genre: '', year: 0 }]
    assert.equal(artistEyebrow(null, songs), 'Post-Punk · 1979–1981')
    assert.equal(artistEyebrow(undefined, [{ genre: 'Jazz', year: 1959 }]), 'Jazz · 1959')
    assert.equal(artistEyebrow({ place: '' }, [{ year: 2001 }]), '2001')
    assert.equal(artistEyebrow(null, []), null)
    // A tie between genres is settled the same way every time.
    assert.equal(artistEyebrow(null, [{ genre: 'B' }, { genre: 'A' }]), artistEyebrow(null, [{ genre: 'A' }, { genre: 'B' }]))
  })
})

describe('the numbers', () => {
  test('plays, songs, in the Top 1000, iPods', () => {
    assert.deepEqual(artistNumbers({ plays: 162, songs: 81, kinds: { album: 3 }, top1000: 10, ipods: 2 }), [
      { value: 162, label: 'plays' }, { value: 81, label: 'songs' }, { value: 10, label: 'in the Top 1000' }, { value: 2, label: 'iPods' },
    ])
  })

  test('never a zero; one and many', () => {
    assert.deepEqual(artistNumbers({ plays: 0, songs: 12, kinds: {}, top1000: 0, ipods: 0 }), [{ value: 12, label: 'songs' }])
    assert.deepEqual(artistNumbers({ plays: 1, songs: 2, kinds: {}, ipods: 1 }), [
      { value: 1, label: 'play' }, { value: 2, label: 'songs' }, { value: 1, label: 'iPod' },
    ])
  })

  test('a free place goes to one kind of record: albums, else EPs, else singles; kinds are never added up', () => {
    assert.deepEqual(artistNumbers({ plays: 5, songs: 30, kinds: { album: 3, ep: 2 }, top1000: 0, ipods: 0 }).map((n) => n.label), ['plays', 'songs', 'albums'])
    assert.deepEqual(artistNumbers({ plays: 5, songs: 30, kinds: { album: 1, ep: 2, single: 4 } }).map((n) => `${n.value} ${n.label}`), ['5 plays', '30 songs', '2 EPs'])
    assert.deepEqual(artistNumbers({ plays: 5, songs: 30, kinds: { album: 1, single: 4 }, top1000: 2 }).map((n) => n.label), ['plays', 'songs', 'singles', 'in the Top 1000'])
    // Four taken already: no record count.
    assert.equal(artistNumbers({ plays: 5, songs: 30, kinds: { album: 9 }, top1000: 2, ipods: 1 }).length, 4)
  })

  test('an artist with one song has no row of numbers', () => {
    assert.deepEqual(artistNumbers({ plays: 40, songs: 1, kinds: { single: 1 }, top1000: 1, ipods: 3 }), [])
  })
})

describe('the story', () => {
  test('the first sentence ends at a real full stop', () => {
    assert.equal(firstSentence('They formed in Leeds. Then they left.'), 'They formed in Leeds.')
    assert.equal(firstSentence('J. Mascis started the band with Lou. It was loud.'), 'J. Mascis started the band with Lou.')
    assert.equal(firstSentence('St. Vincent is Annie Clark. She plays guitar.'), 'St. Vincent is Annie Clark.')
    assert.equal(firstSentence('Dr. Dre produced it vs. the label. It sold.'), 'Dr. Dre produced it vs. the label.')
    assert.equal(firstSentence('He called it “the end.” Nobody agreed.'), 'He called it “the end.”')
    assert.equal(firstSentence('Was it over? It was not.'), 'Was it over?')
    assert.equal(firstSentence('They signed to R.E.M. Records in 1990. More followed.'), 'They signed to R.E.M. Records in 1990.')
    assert.equal(firstSentence('It sold 3.5 million copies. A lot.'), 'It sold 3.5 million copies.')
    assert.equal(firstSentence('No full stop here'), 'No full stop here')
    assert.equal(firstSentence('  One only.  '), 'One only.')
    assert.equal(firstSentence('the band broke up. then nothing happened.'), 'the band broke up. then nothing happened.', 'a lower-case start is not taken as a new sentence')
  })

  test('first sentence, the rest of the opening, and the whole story behind the link', () => {
    const s = artistStory({ lede: 'They began in a garage. The neighbours complained at once.', body: 'Para one.\n\nPara two.' })
    assert.deepEqual(s, { sentence: 'They began in a garage.', next: 'The neighbours complained at once.', rest: ['Para one.', 'Para two.'] })
  })

  test('no opening: the body\'s first sentence, the rest of its paragraph, then the other paragraphs', () => {
    const s = artistStory({ lede: ' ', body: 'First one. Second one.\nNext paragraph.' })
    assert.deepEqual(s, { sentence: 'First one.', next: 'Second one.', rest: ['Next paragraph.'] })
  })

  test('a one-sentence opening takes the first two sentences of the story under it; the rest waits behind the link', () => {
    const s = artistStory({ lede: 'When they first played under that name, the flyer listed every name they had tried.', body: 'Their songs came out of a harbour town. Quiet verses ran into loud choruses. The singer chased older bands. The label signed them late.\n\nPara two.' })!
    assert.equal(s.sentence, 'When they first played under that name, the flyer listed every name they had tried.')
    assert.equal(s.next, 'Their songs came out of a harbour town. Quiet verses ran into loud choruses.')
    assert.deepEqual(s.rest, ['The singer chased older bands. The label signed them late.', 'Para two.'])
    // a story of one short paragraph: all of it is shown, and there is no link
    const short = artistStory({ lede: 'One sentence.', body: 'Two. Three.' })!
    assert.deepEqual(short, { sentence: 'One sentence.', next: 'Two. Three.', rest: [] })
    // an opening of two sentences already has its second line: the story stays behind the link
    const two = artistStory({ lede: 'One. Two.', body: 'Three. Four. Five.' })!
    assert.deepEqual(two, { sentence: 'One.', next: 'Two.', rest: ['Three. Four. Five.'] })
  })

  test('nothing is ever said twice, and nothing to say is no story', () => {
    assert.equal(artistStory(null), null)
    assert.equal(artistStory({ lede: '', body: '  ' }), null)
    const one = artistStory({ lede: 'Only this.', body: '' })
    assert.deepEqual(one, { sentence: 'Only this.', next: '', rest: [] })
    const s = artistStory({ lede: 'One. Two.', body: 'Three.' })!
    assert.equal([s.sentence, s.next, ...s.rest].join(' '), 'One. Two. Three.')
  })
})

describe('the records', () => {
  test('Albums, EPs, Singles and Compilations: each its own group, in that order; Live is the poster shelf', () => {
    assert.deepEqual(RECORD_GROUP_ORDER, ['album', 'ep', 'single', 'compilation'])
  })

  test('in the order they came out; no year last, by title', () => {
    const r = recordOrder([
      { name: 'C', year: 1993 }, { name: 'Zed', year: '' }, { name: 'A', year: '1989' }, { name: 'Alpha', year: 0 }, { name: 'B', year: 1991 }, { name: 'Bb', year: 1991 },
    ])
    assert.deepEqual(r.map((x) => x.name), ['A', 'B', 'Bb', 'C', 'Alpha', 'Zed'])
  })
})

describe('records he does not have', () => {
  const extras = {
    recordsKnown: true,
    notOwned: [
      { title: 'First', year: 1977, type: 'album' }, { title: 'Second', year: 1978, type: 'Album' }, { title: 'Short', year: 1979, type: 'ep' },
      { title: 'A Single', type: 'single' }, { title: 'first', year: 1977, type: 'album' }, { title: 'Hits', type: 'compilation' }, { title: 'Owned One', type: 'album' },
    ],
  }
  test('albums and EPs only, once each, never one he has', () => {
    const got = notOwnedRecords(extras, ['Owned One'])
    assert.deepEqual(got.map((r) => r.title), ['First', 'Second', 'Short'])
  })

  test('only when homemini is sure who the artist is', () => {
    assert.deepEqual(notOwnedRecords({ ...extras, recordsKnown: false }, []), [])
    assert.deepEqual(notOwnedRecords(null, []), [])
  })

  test('the line', () => {
    assert.equal(notOwnedLine('Wire', [{ title: 'a', type: 'album' }, { title: 'b', type: 'album' }]), '2 Wire albums you don’t have')
    assert.equal(notOwnedLine('Wire', [{ title: 'a', type: 'album' }, { title: 'b', type: 'ep' }, { title: 'c', type: 'ep' }]), '1 Wire album and 2 EPs you don’t have')
    assert.equal(notOwnedLine('Wire', [{ title: 'b', type: 'ep' }]), '1 Wire EP you don’t have')
    assert.equal(notOwnedLine('Wire', []), null)
  })
})

describe('the band', () => {
  test('"The band", or with its years for a classic line-up', () => {
    assert.equal(bandTitle({ mode: 'current' }), 'The band')
    assert.equal(bandTitle({ mode: 'classic', era: ' 1991–1994 ' }), 'The band · 1991–1994')
    assert.equal(bandTitle({ mode: 'classic', era: '' }), 'The band')
    assert.equal(bandTitle(undefined), 'The band')
  })

  test('a member\'s parts read as a sentence starts: "Vocals, guitar"', () => {
    assert.equal(memberRoles(['vocals', 'guitar']), 'Vocals, guitar')
    assert.equal(memberRoles(['Bass']), 'Bass')
    assert.equal(memberRoles([' ', '']), '')
    assert.equal(memberRoles(undefined), '')
  })
})

describe('next to them in the library', () => {
  const lib = new Map([['Pixies', 40], ['Melvins', 13], ['Sonic Youth', 39], ['Wire', 5]])
  const find = (n: string) => (lib.has(n) ? { name: n, songs: lib.get(n)! } : undefined)

  test('only artists in the library, by their exact name, never the artist itself', () => {
    const got = nearArtists(['Pixies', 'Not Owned', 'Wire', 'Melvins', 'Pixies', 'Sonic Youth'], find, 'Wire')
    assert.deepEqual(got.map((a) => a.name), ['Pixies', 'Melvins', 'Sonic Youth'])
  })

  test('fewer than three is none at all; never more than eight', () => {
    assert.deepEqual(nearArtists(['Pixies', 'Melvins', 'Nope'], find, 'Wire'), [])
    const many = Array.from({ length: 12 }, (_, i) => `A${i}`)
    assert.equal(nearArtists(many, (n) => ({ name: n, songs: 1 }), 'Wire').length, 8)
  })
})

describe('the facts', () => {
  const facts = [
    { label: 'Formed', value: '1987, Aberdeen' }, { label: 'Labels', value: 'Sub Pop, DGC' }, { label: 'Sound', value: 'Grunge' },
    { label: 'Website', value: 'example.com', url: 'https://example.com' }, { label: 'Also known as', value: 'Wire' }, { label: 'From', value: 'Aberdeen' },
    { label: 'Scene', value: 'aberdeen, wa' }, { label: 'Influences', value: ' ' },
  ]
  test('minus where and when (the line above the name says it), the name, and links out', () => {
    const got = pageFacts(facts, 'Aberdeen, WA · 1987–1994', 'Wire')
    assert.deepEqual(got.map((f) => f.label), ['Labels', 'Sound'])
  })

  test('with no line above the name the place may be a fact', () => {
    assert.deepEqual(pageFacts([{ label: 'Scene', value: 'Aberdeen, WA' }], null, 'Wire').map((f) => f.label), ['Scene'])
  })
})

describe('covers in the header', () => {
  const rec = (name: string, plays: number, year: number, hash: string | undefined) => ({ name, plays, year, hash })
  test('four or more covers: the four most played, then newest; one picture once', () => {
    const got = headerCovers([rec('A', 1, 1990, 'a'), rec('B', 9, 1991, 'b'), rec('C', 9, 1995, 'c'), rec('D', 0, 2001, 'd'), rec('E', 0, 1980, 'e'), rec('B2', 20, 1999, 'b'), rec('None', 99, 2000, undefined)])
    assert.deepEqual(got, ['b', 'c', 'a', 'd'])
  })
  test('fewer than four: the top one alone', () => {
    assert.deepEqual(headerCovers([rec('A', 1, 1990, 'a'), rec('B', 9, 1991, 'b'), rec('C', 0, 1995, 'c')]), ['b'])
    assert.deepEqual(headerCovers([rec('A', 1, 1990, undefined)]), [])
  })
})

describe('nothing said twice', () => {
  test('a clean page has no repeats', () => {
    assert.deepEqual(planRepeats({
      name: 'Wire', eyebrow: 'London, England · 1976', numbers: [{ value: 3, label: 'plays' }, { value: 9, label: 'songs' }],
      facts: [{ label: 'Labels', value: 'Harvest' }], story: { sentence: 'A.', next: 'B.', rest: ['C.'] },
    }), [])
  })
  test('it names what repeats', () => {
    const r = planRepeats({
      name: 'Wire', eyebrow: 'London, England · 1976',
      numbers: [{ value: 3, label: 'plays' }, { value: 3, label: 'plays' }, { value: 0, label: 'iPods' }],
      facts: [{ label: 'City', value: 'London, England' }, { label: 'Name', value: 'wire' }],
      story: { sentence: 'A.', next: 'A.', rest: [] },
    })
    assert.equal(r.length, 5, r.join(' | '))
  })
})

describe('a play or a star does not run the page again', () => {
  const near = (): Array<{ name: string; songs: number }> => [{ name: 'Pixies', songs: 12 }, { name: 'Wire', songs: 3 }, { name: 'Melvins', songs: 7 }]
  test('the same artists with the same counts: the list that was there, itself', () => {
    const was = near()
    assert.equal(keepIfSame(was, near()), was)
  })
  test('a count, a name, the order or the length changed: the new list', () => {
    const was = near()
    for (const change of [
      (l: ReturnType<typeof near>) => { l[1].songs = 4 },
      (l: ReturnType<typeof near>) => { l[2].name = 'Mission of Burma' },
      (l: ReturnType<typeof near>) => { l.reverse() },
      (l: ReturnType<typeof near>) => { l.pop() },
    ]) {
      const next = near()
      change(next)
      assert.equal(keepIfSame(was, next), next)
    }
    assert.deepEqual(keepIfSame([], []), [])
  })
  test('the page keeps the list it had, and fetches the neighbours\' pictures only when their names change', () => {
    const view = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'views', 'ArtistDetailView.tsx'), 'utf-8')
    assert.match(view, /nearKept\.current = keepIfSame\(nearKept\.current, nearArtists\(/)
    assert.match(view, /const nearFirst = near\.slice\(0, 6\)\.map\(\(a\) => a\.name\)\.join\('\\n'\)/)
    const effect = view.slice(view.indexOf('const nearFirst ='), view.indexOf('// ── records he does not have'))
    assert.match(effect, /\}, \[nearFirst\]\)/, 'the fetch waits on the names, not on the list')
    assert.doesNotMatch(effect, /\}, \[near\]\)/)
  })
})

describe('"All N songs"', () => {
  test('whose record a song is on is looked up, not searched for: the first chapter that has it', () => {
    const t = (id: number): { id: number } => ({ id })
    const chapters = [
      { persona: { name: 'The Band' }, shownAlbums: [{ tracks: [t(1), t(2)] }, { tracks: [t(3)] }] },
      { persona: { name: 'Solo' }, shownAlbums: [{ tracks: [t(3), t(4)] }] },
    ]
    const of = personaByTrack(chapters)
    assert.equal(of.get(1), 'The Band')
    assert.equal(of.get(3), 'The Band', 'on two chapters: the first, as the search answered')
    assert.equal(of.get(4), 'Solo')
    assert.equal(of.get(9), undefined)
  })
  test('the first rows at once, the rest a batch at a time, never past the end', () => {
    assert.ok(EVERY_SONG_FIRST >= 20 && EVERY_SONG_FIRST <= 60, 'more than a screen, far fewer than a long catalogue')
    assert.equal(nextFillCount(EVERY_SONG_FIRST, 500), EVERY_SONG_FIRST + EVERY_SONG_BATCH)
    assert.equal(nextFillCount(480, 500), 500)
    assert.equal(nextFillCount(500, 500), 500)
    let drawn = EVERY_SONG_FIRST
    let turns = 0
    while (drawn < 1000) { drawn = nextFillCount(drawn, 1000); turns++ }
    assert.ok(turns <= 20, 'a thousand songs are all drawn within twenty idle turns')
  })
  test('the page draws a row or a stand-in of a row\'s height, and fills in idle time', () => {
    const view = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'views', 'ArtistDetailView.tsx'), 'utf-8')
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'styles', 'artist-detail.css'), 'utf-8')
    assert.doesNotMatch(view, /chapters\.find\(\(c\) => c\.shownAlbums\.some\(\(g\) => g\.tracks\.includes/, 'no search of every record for every row')
    assert.match(view, /personaOfTrack\.get\(s\.track\.id\) \?\? artist/)
    assert.match(view, /allOpen && i >= songsDrawn\s*\? <div key=\{s\.track\.id\} className="ad-song ad-song--ph" aria-hidden="true" \/>/)
    assert.match(view, /setSongsDrawn\(\(n\) => nextFillCount\(n, everySong\.length\)\)/)
    assert.match(css, /\.ad-song--ph\s*\{[^}]*height:\s*48px/)
    assert.match(css, /\.ad-song\s*\{[^}]*min-height:\s*48px/, 'a stand-in is exactly a row tall')
  })
})
