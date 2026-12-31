import React, { useLayoutEffect, useCallback, useMemo, useState, useEffect, useRef, useSyncExternalStore, type CSSProperties } from 'react'
import { isWeakBlurb } from '../../common/weak-blurb'
import { arrangePersonnel, isProductionCredit } from '../../common/personnel-roles'
import { isBandMember } from '../../common/band-member'
import { nameKey } from '../../common/fold-text'
import {
  albumEyebrow, albumTitle, albumNumbers, albumStory, albumBand, albumCredits, allCreditsCount, allCredits,
  moreByRecords, kindUnderTitle, type AlbumSong,
} from '../../common/album-page-plan'
import { pixFit, ALBUM_TITLE_STEPS } from '../../common/pix-chicago'
import { pageColourHex, rgbTriplet, type Rgb } from '../../common/page-tint'
import { releaseKindForRows } from '../../common/release-sections'
import type { ArtistProfileState } from '../../common/artist-profile'
import { playsEverywhere } from '../../common/plays-elsewhere'
import type { AlbumPerson } from '../types'
import { useLibrary } from '../context/LibraryContext'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import { albumKeyOf } from '../utils/albumKey'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { sortAlbumTracks } from '../utils/albumTrackOrder'
import { compareAlbumNames } from '../utils/artistSort'
import { lookupArtwork, buildNormalizedArtworkIndex } from '../utils/artworkLookup'
import { prefetchAlbumArtHashes } from '../utils/artworkPrefetch'
import { albumMenuEntries } from '../utils/libraryMenus'
import { groupTracksIntoAlbums } from '../utils/albumGroups'
import { isCompleteRecord } from '../utils/liveSetCompleteness'
import { libraryAlbumFacts } from '../artistLibraryIndex'
import { subscribeReleaseKinds, getReleaseKindsSnapshot, foldName } from '../releaseKinds'
import { artistProfileStore } from '../artistProfile'
import { knownCoverColour, learnCoverColour } from '../coverColours'
import { peekTop1000Ranks } from '../top1000List'
import { keptAlbumInfo, albumAnswers, type AlbumPageInfo } from '../albumPageInfo'
import AlbumArtImage from '../components/AlbumArtImage'
import Card from '../components/Card'
import PlayButton from '../components/PlayButton'
import MemberTile from '../components/artist/MemberTile'
import ContextMenu, { type MenuEntry } from '../components/ContextMenu'
import SongTable, { type SongTableLead } from '../components/SongTable'
import { useListSort } from '../hooks/useListSort'
import { sortSongs } from '../utils/songTableRules'
import { shuffle } from '../../common/shuffle'
import { formatDuration } from '../../common/format-duration'
import ConfirmDialog from '../components/ConfirmDialog'
import RemoveConcertDialog, { REMOVE_CONCERT_LABEL } from '../components/RemoveConcertDialog'
import { SpeakerPlayingIcon } from '../assets/icons/SpeakerIcon'
import { setNotice } from '../activity'
import { usePlaysElsewhere } from '../playsElsewhere'
// V5 Live Concert Mode — declared-set store + declare orchestration.
import { subscribeLiveSets, getLiveSetsSnapshot, ensureLiveSetsLoaded, liveSetFor, unregisterLiveSet, cueAt, promoteTrackToLibrary, cleanLiveTitle } from '../liveSets'
import { declareLiveSet, isDeclareInFlight } from '../liveSetDeclare'
import { verifyLiveSetCompleteness } from '../utils/liveSetCompleteness'
import type { Track, LiveSetCue } from '../types'
import '../styles/songs.css'
import '../styles/stage.css'
import '../styles/album-page.css'
import '../styles/album-stage.css'
import { planConcertStart } from '../../common/concert-start'
import { jewelCasePhotoVars } from '../../common/jewel-case-photo'
import { noteStart } from '../listening'

// The album page (Brief 275, built 2026-12-24 to Jake's approved drawing: "yes build it").
// One dark page in the cover's own colour (common/page-tint.ts). Two columns:
//   - left, 452 px, stays put: the photographed jewel case on the cover's glow, the small line
//     (ARTIST · KIND · YEAR), the title in pix Chicago (never cut: common/pix-chicago.ts),
//     Play / Shuffle / •••
//   - right, scrolls: "More by <artist> ‹ i of n ›", every song (the one song table: number,
//     title, ★, the orange play line with "N plays", time), his numbers, the story, the band,
//     the credits, More by <artist>
// What it says is decided by common/album-page-plan.ts (the phone's rules). A section with
// nothing to say is left out, heading and all; the page writes no line to fill space.
//
// THE LOADING RULE: the case, the title, the songs and the numbers come from the library and
// are whole on the first frame. The story, the band and the credits are painted from the copy
// this session kept (albumPageInfo.ts), also at once. An answer that arrives later goes on the
// page only where nothing on screen moves; it is always kept for next time (albumAnswers).

/** The album page's own columns, after its '#' (V7: the shared table, the album's set). */
const ALBUM_COLUMNS = ['title', 'playCount', 'time'] as const
const ALBUM_COLUMNS_MULTI = ['title', 'artist', 'playCount', 'time'] as const

/** The jewel case's proportions (fractions of the cover) for album-page.css. */
const SLEEVE_VARS = jewelCasePhotoVars('--apd-f-') as CSSProperties


function formatTotalDuration(ms: number): string {
  const totalSecs = Math.floor(ms / 1000)
  const hrs = Math.floor(totalSecs / 3600)
  const mins = Math.round((totalSecs % 3600) / 60)
  if (hrs > 0) return `${hrs} hr ${mins} min`
  return `${mins} min`
}

/** Clock offset for the setlist AT column — 4:24, 1:05:03. Matches
 *  ConcertDetailView's hms so the two sheets read identically. */
function startClock(ms: number): string {
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

const ICON_SHUFFLE = (
  <svg width="14" height="11" viewBox="0 0 14 11" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 2.5h2.5c2.5 0 3.5 6 6 6H13M1 8.5h2.5c1.1 0 1.9-1.1 2.6-2.4M8.2 4.3c.5-1 1.1-1.8 2-1.8H13M11 .8l2 1.7-2 1.7M11 6.8l2 1.7-2 1.7" /></svg>
)
const ICON_LEFT = (
  <svg width="7" height="10" viewBox="0 0 7 10" aria-hidden="true"><path d="M5 1L1.5 5 5 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
)
const ICON_RIGHT = (
  <svg width="7" height="10" viewBox="0 0 7 10" aria-hidden="true"><path d="M2 1l3.5 4L2 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
)
const ICON_NOTE_BIG = (
  <svg width="84" height="91" viewBox="0 0 12 13" aria-hidden="true"><path d="M4.5 1.5l6-1.2v8.2a2 2 0 11-1.3-1.9V3L5.8 3.7v6.8a2 2 0 11-1.3-1.9z" fill="currentColor" /></svg>
)

/** What the tray card's spine can say through the case's hinge, longest
 *  first: "ARTIST · ALBUM", then the album alone. The page measures the
 *  rendered text against the run between the hinge pins and falls back —
 *  nothing rather than a clipped word (house rule: names never clip). */
function spineCandidates(artist: string, album: string): string[] {
  const both = [artist, album].filter(Boolean).join(' · ')
  return [...new Set([both, album].filter(Boolean))]
}
/** The title's room in the left column (452 less its 48 px margin), until the column is measured. */
const TITLE_ROOM = 404
/** How long the lower sections wait for the first answers before they are built without them. */
const SETTLE_MS = 600
/** The page's own widths for the song table: the number, the play line with its count, the time. */
const LEAD_WIDTH = 36
const SONG_COLUMN_WIDTHS = { playCount: 230, time: 60, artist: 180 } as const
const SONG_COLUMN_WIDTHS_NARROW = { playCount: 132, time: 56, artist: 130 } as const
/** The songs' column, when it is too narrow for the full play line. */
const NARROW_SONGS_PX = 560
/** The people worth a line. MusicBrainz credits some members as a bare
 *  "performer" (In Rainbows: all five), which says nothing — the name alone
 *  reads fine; and it credits a band as itself, which is not a person. */
function presentablePeople(people: AlbumPerson[], albumArtist: string): AlbumPerson[] {
  const self = nameKey(albumArtist)
  const out: AlbumPerson[] = []
  for (const p of people) {
    const roles = p.roles.filter((r) => r !== 'performer')
    if (!roles.length && nameKey(p.name) === self) continue
    out.push(roles.length === p.roles.length ? p : { ...p, roles, credits: (p.credits ?? []).filter((c) => c.role !== 'performer') })
  }
  return out
}

export default function AlbumDetailView() {
  const { state: lib, dispatch: libDispatch } = useLibrary()
  const { state: pb, dispatch: pbDispatch } = usePlayback()
  const { playTrack } = useAudio()
  const elsewhere = usePlaysElsewhere()

  const albumKeyRef = useRef<string>('')
  if (lib.pendingAlbumKey) albumKeyRef.current = lib.pendingAlbumKey
  const albumKey = albumKeyRef.current || lib.pendingAlbumKey || ''
  // Page memory, per album — reopening the same record lands where you left.
  // One scroller: the left column holds still in it (sticky), the right column
  // passes; in a narrow window the two stack and the whole page scrolls.
  const tracklistRef = useRef<HTMLDivElement>(null)
  useScrollPersistence(`album-detail:${albumKey}`, tracklistRef)

  // The album's tracks, ordered by disc then track number — same ordering
  // AlbumsView uses so the tracklist reads top-to-bottom like the record.
  const tracks = useMemo(() => {
    const ts = lib.tracks.filter((t) => albumKeyOf(t) === albumKey)
    return sortAlbumTracks(ts)
  }, [lib.tracks, albumKey])

  // Album-level facts derived from the track set (most-common / first non-empty).
  const albumName = tracks[0]?.album || 'Unknown Album'
  const albumArtist = tracks[0]?.albumArtist || tracks[0]?.artist || 'Unknown Artist'
  const year = tracks.find((t) => t.year)?.year || ''
  const genre = tracks.find((t) => t.genre)?.genre || ''

  // A declared concert's one long file is a library row of its own, on an album named
  // "<show> (Live Set)". It is not a record: on Jake's real Nirvana it put MTV Unplugged and
  // Amsterdam '91 in "More by Nirvana" twice and made the pager count nine records for seven.
  const liveSnap = useSyncExternalStore(subscribeLiveSets, getLiveSetsSnapshot)
  const mergedSetIds = useMemo(() => new Set(Object.values(liveSnap.sets).map((e) => e.mergedTrackId)), [liveSnap])

  // nav #4 — flip through this artist's other albums without backing out.
  // Owned albums by the same artist, newest-first (matches the artist page).
  const siblingAlbums = useMemo(() => {
    const norm = (s: string) => (s || '').trim().toLowerCase()
    const target = norm(albumArtist)
    const byKey = new Map<string, { key: string; name: string; year: string }>()
    for (const t of lib.tracks) {
      if (norm(t.albumArtist || t.artist) !== target) continue
      if (mergedSetIds.has(t.id)) continue
      const k = albumKeyOf(t)
      if (!byKey.has(k)) byKey.set(k, { key: k, name: t.album || 'Unknown', year: String(t.year || '') })
    }
    return [...byKey.values()].sort((a, b) => (b.year || '').localeCompare(a.year || '') || compareAlbumNames(a.name, b.name))
  }, [lib.tracks, albumArtist, mergedSetIds])
  const curIdx = useMemo(() => siblingAlbums.findIndex(a => a.key === albumKey), [siblingAlbums, albumKey])
  const prevAlbum = curIdx > 0 ? siblingAlbums[curIdx - 1] : null
  const nextAlbum = curIdx >= 0 && curIdx < siblingAlbums.length - 1 ? siblingAlbums[curIdx + 1] : null

  const artIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])
  const artHash = lookupArtwork(lib.artworkMap, artIndex, albumArtist, albumName)

  useEffect(() => {
    if (artHash) prefetchAlbumArtHashes([artHash])
  }, [artHash])

  // Right-click a setlist song → reimport that one track into the regular
  // library (promote). The concert stays intact; only that song re-appears.
  const [cueCtx, setCueCtx] = useState<{ x: number; y: number; cue: LiveSetCue } | null>(null)

  // ── V5 Live Concert Mode ──
  // Declared-set state for THIS album; merge progress; undeclare confirm.
  useEffect(() => { void ensureLiveSetsLoaded() }, [])
  const liveSet = liveSetFor(albumKey, lib.tracks)
  const mergedTrack = liveSet ? (lib.tracks.find(t => t.id === liveSet.mergedTrackId) ?? null) : null
  // Don't offer declaring ON a merged set's own album page (it'd merge
  // the merge) — UI-visibility check only, never a destructive gate.
  const isLiveSetAlbumPage = albumName.endsWith(' (Live Set)')
  // Jake's rule: Live Mode IF AND ONLY IF the album is complete. This
  // pre-check drives the disabled state + reason line; declareLiveSet
  // re-verifies as the hard gate.
  const completeness = useMemo(() => verifyLiveSetCompleteness(tracks), [tracks])
  const [mergeBusy, setMergeBusy] = useState(false)
  const [mergeLabel, setMergeLabel] = useState('')
  const [undeclareConfirm, setUndeclareConfirm] = useState(false)
  // When the files can't prove the total (verifiedTotal=false), declaring
  // routes through this explicit confirm — Jake is the canonical source.
  const [completenessConfirm, setCompletenessConfirm] = useState(false)
  useEffect(() => {
    if (!mergeBusy) return
    return window.electronAPI.onLiveSetProgress((p) => setMergeLabel(p.label))
  }, [mergeBusy])
  const runDeclare = useCallback(async (confirmedComplete: boolean) => {
    if (mergeBusy || isDeclareInFlight()) return
    setMergeBusy(true)
    setMergeLabel('Preparing…')
    try {
      await declareLiveSet({ albumKey, name: albumName, artist: albumArtist, genre, year, tracks }, { confirmedComplete })
      setNotice(`Full set ready — ${albumName}`)
    } catch (err) {
      setNotice(`Full set failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setMergeBusy(false)
      setMergeLabel('')
    }
  }, [mergeBusy, albumKey, albumName, albumArtist, genre, year, tracks])
  const handleDeclare = useCallback(() => {
    if (!completeness.complete) return
    if (completeness.verifiedTotal) void runDeclare(false)
    else setCompletenessConfirm(true)
  }, [completeness, runDeclare])
  const handleUndeclare = useCallback(async () => {
    if (!liveSet) return
    // Identity-gated: only the exact merged track id recorded at declare
    // time is ever deleted. save-library's existing unlink path (with its
    // UNLINK_CAP guard) removes the audio file; originals are untouched
    // by construction.
    libDispatch({ type: 'DELETE_TRACKS', ids: [liveSet.mergedTrackId] })
    await unregisterLiveSet(albumKey)
    setUndeclareConfirm(false)
    setNotice('Full set removed. The songs are unchanged.')
  }, [liveSet, albumKey, libDispatch])
  const setPlaying = !!(mergedTrack && pb.nowPlaying?.id === mergedTrack.id)
  const activeCue = liveSet && setPlaying ? cueAt(liveSet, pb.position * 1000) : null

  // A concert starts at the top. Full stop (common/concert-start.ts — the
  // phone's LiveConcertsView startShow()). The setlist below is a map, not a
  // menu: a row click, like Play Live Set, starts the show from 0:00, and
  // does nothing while this show is already the current track.
  const startShow = useCallback(() => {
    if (!mergedTrack) return
    const plan = planConcertStart({ showIsCurrent: setPlaying, repeat: pb.repeat })
    if (plan.action === 'none') return
    // A stale repeat-one would loop the entire merged set.
    if (plan.clearRepeatOne) pbDispatch({ type: 'SET_REPEAT', mode: 'off' })
    noteStart(mergedTrack, { sel: 'song', from: 'album' })
    playTrack(mergedTrack, [mergedTrack], 0, undefined, true)
  }, [mergedTrack, setPlaying, pb.repeat, pbDispatch, playTrack])

  // ── What the page says (common/album-page-plan.ts) ──
  const storedKinds = useSyncExternalStore(subscribeReleaseKinds, getReleaseKindsSnapshot)
  const albumFacts = useMemo(() => libraryAlbumFacts(lib.tracks, foldName), [lib.tracks])
  const kind = useMemo(() => releaseKindForRows(tracks, storedKinds, albumFacts, foldName), [tracks, storedKinds, albumFacts])
  const title = useMemo(() => albumTitle(albumName), [albumName])
  const eyebrowRest = albumEyebrow({ artist: '', kind, year })
  const planSongs = useMemo((): AlbumSong[] => tracks.map((t) => ({
    title: t.title, trackNumber: t.trackNumber, discNumber: t.discNumber, plays: playsEverywhere(t, elsewhere), duration: t.duration,
  })), [tracks, elsewhere])
  // How many of its songs are in the Top 1000: read once, when the page opens. A list that
  // arrives later is for the next visit; a number never appears under the songs afterwards.
  const [topRanks] = useState(() => peekTop1000Ranks())
  const inTop1000 = useMemo(() => (topRanks ? tracks.filter((t) => topRanks[String(t.id)] !== undefined).length : null), [topRanks, tracks])
  const numbers = useMemo(() => albumNumbers(planSongs, inTop1000), [planSongs, inTop1000])

  // The page's colour and the glow behind the case: the cover's own (common/page-tint.ts). Held
  // from a past look at this cover, so it is there on the first frame; measured once otherwise,
  // and then it fades in (the background only: nothing moves).
  const [tint, setTint] = useState<Rgb | null>(() => knownCoverColour(artHash))
  useEffect(() => {
    if (tint || !artHash) return
    let live = true
    void learnCoverColour(artHash).then((c) => { if (live && c) setTint((had) => had ?? c) })
    return () => { live = false }
  }, [artHash, tint])

  // The title: as large as fits the column on one line, else two, else three; never cut.
  const wordsRef = useRef<HTMLDivElement>(null)
  const [titleRoom, setTitleRoom] = useState(TITLE_ROOM)
  const songsRef = useRef<HTMLDivElement>(null)
  const [narrowSongs, setNarrowSongs] = useState(false)
  // The left column holds still. One taller than the window first lets its lower part come up
  // (a negative sticky top), so the buttons are never out of reach.
  const leftRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const words = wordsRef.current
    const songs = songsRef.current
    const left = leftRef.current
    const scroller = tracklistRef.current
    if (!words || !songs || !left || !scroller) return
    const measure = (): void => {
      const w = Math.floor(words.clientWidth)
      if (w > 0) setTitleRoom(w)
      setNarrowSongs(songs.clientWidth > 0 && songs.clientWidth < NARROW_SONGS_PX)
      left.style.setProperty('--apg-top', `${Math.min(0, scroller.clientHeight - left.offsetHeight)}px`)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(words)
    ro.observe(songs)
    ro.observe(left)
    ro.observe(scroller)
    measure()
    return () => ro.disconnect()
  }, [])
  const titleFit = useMemo(() => pixFit(title.main, titleRoom, ALBUM_TITLE_STEPS), [title.main, titleRoom])

  // The spine text must sit between the hinge pins: the rendered candidate is
  // measured (vertical text — its height is its length) and the next one
  // tried; past the last, the spine stays blank.
  const spineOptions = useMemo(() => spineCandidates(albumArtist, albumName), [albumArtist, albumName])
  const [spineIdx, setSpineIdx] = useState(0)
  const spineRef = useRef<HTMLSpanElement>(null)
  const knuckleTopRef = useRef<HTMLSpanElement>(null)
  const knuckleBottomRef = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => { setSpineIdx(0) }, [spineOptions])
  useLayoutEffect(() => {
    const el = spineRef.current
    const top = knuckleTopRef.current
    const bottom = knuckleBottomRef.current
    if (!el || !top || !bottom) return
    const free = bottom.getBoundingClientRect().top - top.getBoundingClientRect().bottom - 12
    if (el.getBoundingClientRect().height > free) setSpineIdx((i) => i + 1)
  }, [spineIdx, spineOptions])
  const spineText = spineOptions[spineIdx]

  // The songs: the one song table (V7), sortable like every list; its own
  // order (null) is the record's running order. The album page keeps its own
  // short columns: #, Name, Artist (only when the record has more than one),
  // Plays (the orange line and "N plays"), Time. The '#' shows the speaker,
  // so there is no speaker column.
  const [sort, setSort] = useListSort(`album:${albumKey}`)
  const shown = useMemo(() => sortSongs(tracks, sort, elsewhere), [tracks, sort, elsewhere])
  const multiArtist = new Set(tracks.map((t) => (t.artist || '').trim().toLowerCase())).size > 1
  const lead = useMemo((): SongTableLead => ({
    label: '#',
    width: LEAD_WIDTH,
    // The record's own number; the speaker while it plays.
    render: (track, idx, playing) => (playing ? <SpeakerPlayingIcon /> : (track.trackNumber || idx + 1)),
  }), [])

  // ── The story, the band, the credits ──
  // Painted from this session's copy on the first frame. The three asks are the ones the page
  // always made (the history, the record's facts, its personnel); what they answer is offered to
  // the page as it lands and always kept for the next visit.
  const [info, setInfo] = useState<AlbumPageInfo | null>(() => keptAlbumInfo(albumKey))
  // The lower sections may be built: the kept copy was painted, every ask has answered, or a
  // moment passed. Until then "More by" waits, so a first answer cannot push it.
  const [settled, setSettled] = useState(() => keptAlbumInfo(albumKey) !== null)
  const settledRef = useRef(settled)
  settledRef.current = settled
  const shownRef = useRef(info)
  shownRef.current = info
  const infoStartRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tracks.length === 0) return
    let live = true
    // Kept the moment it lands, shown only where nothing on screen moves (albumPageInfo.ts).
    const offer = albumAnswers(albumKey, {
      open: () => live,
      shown: () => shownRef.current,
      settled: () => settledRef.current,
      belowScreen: () => {
        const start = infoStartRef.current
        const sc = tracklistRef.current
        return !!start && !!sc && start.getBoundingClientRect().top >= sc.getBoundingClientRect().bottom
      },
      show: setInfo,
    })
    const api = window.electronAPI
    const yr = String(year || '')
    const asks = [
      // Personnel: who played and who made it, from MusicBrainz (never the AI).
      Promise.resolve(api.getAlbumPersonnel?.(albumArtist, albumName)).then((r) => {
        if (r?.ok && r.people?.length) offer({ people: presentablePeople(r.people, albumArtist), trackCount: typeof r.trackCount === 'number' && r.trackCount > 0 ? r.trackCount : 0 })
      }),
      Promise.resolve(api.getAlbumInfo?.(albumArtist, albumName, yr)).then((r) => {
        if (r?.ok && r.credits) offer({ label: r.credits.label ?? '', producer: r.credits.producer ?? '' })
      }),
      // No take here (Jake, 2026-11-13: "he also should only give his opinion if i ask").
      Promise.resolve(api.getAlbumBlurb?.(albumArtist, albumName, yr)).then((r) => {
        if (r?.ok && r.blurb && !isWeakBlurb(r.blurb)) offer({ blurb: r.blurb })
      }),
    ]
    // Unknown reads as nothing: a failed ask leaves its section out.
    void Promise.allSettled(asks).then(() => { if (live) setSettled(true) })
    const wait = window.setTimeout(() => { if (live) setSettled(true) }, SETTLE_MS)
    return () => { live = false; window.clearTimeout(wait) }
  }, [albumKey, albumArtist, albumName, year, tracks.length])

  const story = useMemo(() => albumStory(info?.blurb), [info?.blurb])
  const [storyOpen, setStoryOpen] = useState(false)
  // The sleeve's lines: band, guests, production (common/personnel-roles.ts).
  const people = info?.people ?? []
  const personnelLines = useMemo(() => arrangePersonnel(people, info?.trackCount ?? 0), [people, info?.trackCount])
  // The artist's page as this Mac holds it, read once: the band's own names and their pictures.
  // Only peeked: the album page never asks homemini for an artist's page.
  const [profileState, setProfileState] = useState<ArtistProfileState>(() => artistProfileStore.peek(albumArtist).state)
  const onPhotoSet = useCallback((state: ArtistProfileState) => { artistProfileStore.apply(state); setProfileState(state) }, [])
  const lineUp = profileState.profile?.members?.people ?? []
  const band = useMemo(() => {
    const raw = new Map(people.map((p) => [p.name, p]))
    const rules = { nameKey, isProductionCredit }
    const sameAs = (credited: string, member: string): boolean => {
      if (nameKey(credited) === nameKey(member)) return true
      const person = raw.get(credited)
      return !!person && isBandMember(person, { artist: '', members: [member], trackCount: info?.trackCount ?? 0 }, rules)
    }
    return albumBand(personnelLines, lineUp, sameAs)
  }, [personnelLines, lineUp, people, info?.trackCount])
  const credits = useMemo(
    () => albumCredits({ lines: personnelLines, producer: info?.producer, label: info?.label, songs: planSongs }),
    [personnelLines, info?.producer, info?.label, planSongs],
  )
  const creditsCount = allCreditsCount(personnelLines)
  const [creditsOpen, setCreditsOpen] = useState(false)
  const everyCredit = useMemo(() => (creditsOpen ? allCredits(personnelLines, planSongs) : []), [creditsOpen, personnelLines, planSongs])

  // More by the artist: the other records, albums first, each newest first.
  const moreBy = useMemo(() => {
    const norm = (v: string): string => (v || '').trim().toLowerCase()
    const target = norm(albumArtist)
    const byKey = new Map<string, Track[]>()
    for (const t of lib.tracks) {
      if (norm(t.albumArtist || t.artist) !== target) continue
      if (mergedSetIds.has(t.id)) continue
      const k = albumKeyOf(t)
      const rows = byKey.get(k)
      if (rows) rows.push(t)
      else byKey.set(k, [t])
    }
    const records = [...byKey].map(([key, rows]) => ({
      key, rows, name: rows[0]?.album || 'Unknown', year: rows.find((t) => t.year)?.year ?? '',
      kind: releaseKindForRows(rows, storedKinds, albumFacts, foldName),
    }))
    return moreByRecords(records, albumKey)
  }, [lib.tracks, albumArtist, albumKey, storedKinds, albumFacts, mergedSetIds])

  // The "•••": the album's own menu, as on every album tile. Declare Full Set is offered there
  // only on a complete record (the menu's rule), and asks on this page when the files cannot
  // prove the total.
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null)
  const [tileMenu, setTileMenu] = useState<{ x: number; y: number; rows: Track[] } | null>(null)
  const menuFor = useCallback((rows: Track[]): MenuEntry[] => {
    const album = groupTracksIntoAlbums(rows)[0]
    return album ? albumMenuEntries({ album, library: lib.tracks, playlists: lib.playlists, playTrack, libDispatch, pbDispatch }) : []
  }, [lib.tracks, lib.playlists, playTrack, libDispatch, pbDispatch])
  const moreItems = useMemo((): MenuEntry[] => (moreMenu ? menuFor(tracks).map((e) => (
    'label' in e && e.label === 'Declare Full Set' ? { ...e, disabled: mergeBusy, onClick: handleDeclare } : e
  )) : []), [moreMenu, menuFor, tracks, mergeBusy, handleDeclare])

  if (tracks.length === 0) {
    return (
      <div className="album-page album-page--empty">
        <p className="album-page-notfound">That album isn't in your library anymore.</p>
      </div>
    )
  }

  const pageStyle = { '--ad-page': pageColourHex(tint), ...(tint ? { '--apg-glow': rgbTriplet(tint) } : {}) } as CSSProperties
  const openAlbum = (key: string): void => libDispatch({ type: 'VIEW_ALBUM_DETAIL', albumKey: key })
  const variousArtists = nameKey(albumArtist) === 'various artists'

  return (
    <div className="album-page album-page--d jt-stage" style={pageStyle}>
      <div className="apd-scroll" ref={tracklistRef}>
        <div className="apg-grid">
          <aside className="apg-left" ref={leftRef}>
            <div className={`apg-glow${tint ? ' is-on' : ''}`} aria-hidden="true" />
            {/* A photographed CD jewel case, closed, straight on (the layers
                in assets/jewel-case/, their proportions in
                common/jewel-case-photo.ts): the contact shadow; the frame —
                the plastic with the booklet window cut out — with the spine
                text printed on its ribbed hinge strip and the two hinge-pin
                marks the spine measurement needs; the cover = the booklet in
                the window; the lid's optics over all of it. .album-page-cover
                stays the plain square — the disc handoff (discHandoff.ts /
                disc-handoff.css) morphs exactly that box, and names the lid. */}
            <div className="apd-sleeve" style={SLEEVE_VARS}>
              <div className="apd-art">
                <span className="apd-case-shadow" aria-hidden="true" />
                <div className="apd-case" aria-hidden="true">
                  <span className="apd-case-spine">
                    {spineText && <span ref={spineRef} className="apd-case-spine-text">{spineText}</span>}
                  </span>
                  <span ref={knuckleTopRef} className="apd-case-knuckle apd-case-knuckle--top" />
                  <span ref={knuckleBottomRef} className="apd-case-knuckle apd-case-knuckle--bottom" />
                </div>
                <div className="album-page-cover apd-cover">
                  {artHash
                    ? <AlbumArtImage hash={artHash} alt={albumName} priority />
                    : <div className="album-page-cover-placeholder apd-cover-placeholder">{ICON_NOTE_BIG}</div>}
                </div>
                <div className="apd-case-lid" aria-hidden="true" />
              </div>
            </div>

            <div className="apg-words" ref={wordsRef}>
              <div className="ad-eyebrow apg-eyebrow">
                {albumArtist && (
                  <button
                    type="button"
                    className="apg-eyebrow-artist"
                    onClick={() => libDispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: albumArtist })}
                    title={`Go to ${albumArtist}`}
                  >{albumArtist}</button>
                )}
                {albumArtist && eyebrowRest ? ' · ' : ''}{eyebrowRest}
              </div>
              <h1 className="apg-title" style={{ fontSize: titleFit.size }}>{title.main}</h1>
              {title.sub && <div className="apg-title-sub">{title.sub}</div>}
              <div className="apg-actions">
                <PlayButton className="ad-btn ad-btn--play" name={albumName} onPlay={() => { noteStart(tracks[0], { sel: 'album', from: 'album' }); playTrack(tracks[0], tracks, 0, undefined, true) }} />
                {tracks.length > 1 && (
                  <button type="button" className="ad-btn ad-btn--ghost" onClick={() => { const s = shuffle(tracks); if (s.length) { noteStart(s[0], { sel: 'album', from: 'album', cause: 'shuffle' }); playTrack(s[0], s, 0, undefined, true) } }}>{ICON_SHUFFLE}Shuffle</button>
                )}
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost ad-btn--more"
                  aria-label="More"
                  title="More"
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMoreMenu({ x: r.left, y: r.bottom + 6 }) }}
                >•••</button>
              </div>
              {/* V5 Live Concert Mode: a declared set plays from here and can be removed here.
                  Declaring is in the "•••", on a complete record only. */}
              {!isLiveSetAlbumPage && liveSet && mergedTrack && (
                <div className="apg-actions apg-actions--set">
                  <button type="button" className="ad-btn ad-btn--ghost album-page-liveset-play" onClick={startShow}>Play Full Set</button>
                  <button type="button" className="ad-btn ad-btn--ghost album-page-liveset-undeclare" onClick={() => setUndeclareConfirm(true)}>{REMOVE_CONCERT_LABEL}</button>
                </div>
              )}
              {mergeBusy && <div className="apg-merge" role="status">{mergeLabel || 'Merging…'}</div>}
            </div>
          </aside>

          <div className="apg-right">
            {siblingAlbums.length > 1 && curIdx >= 0 && (
              <div className="apg-pager" title={`${albumArtist} — album ${curIdx + 1} of ${siblingAlbums.length}`}>
                <span className="apg-pager-label">More by {albumArtist}</span>
                <span className="apg-pager-step">
                  <button
                    type="button"
                    className="apg-pager-btn"
                    disabled={!prevAlbum}
                    onClick={() => prevAlbum && openAlbum(prevAlbum.key)}
                    title={prevAlbum ? `Newer: ${prevAlbum.name}${prevAlbum.year ? ` (${prevAlbum.year})` : ''}` : 'Newest album'}
                    aria-label="Newer album"
                  >{ICON_LEFT}</button>
                  <span className="apg-pager-pos">{curIdx + 1} of {siblingAlbums.length}</span>
                  <button
                    type="button"
                    className="apg-pager-btn"
                    disabled={!nextAlbum}
                    onClick={() => nextAlbum && openAlbum(nextAlbum.key)}
                    title={nextAlbum ? `Older: ${nextAlbum.name}${nextAlbum.year ? ` (${nextAlbum.year})` : ''}` : 'Oldest album'}
                    aria-label="Older album"
                  >{ICON_RIGHT}</button>
                </span>
              </div>
            )}

            {/* V5 Live Concert Mode — the set list. Active song highlights while
                the merged set plays. A click starts the set from the top when it
                isn't playing, and never jumps around in it (Jake 8/8: "it should
                start from track 1 thats it"). */}
            {liveSet && mergedTrack && (() => {
              // The printed setlist sheet — same prop as ConcertDetailView (shared
              // .concert-sheet / .cj-* language from concert-detail.css), minus the
              // journey rail. Length bars scale to the night's longest song; the ✓
              // renders only when it distinguishes rows; guest cues get a chip.
              const promoted = new Set(liveSet.promotedTrackIds || [])
              const allPromoted = liveSet.cues.every((c) => promoted.has(c.trackId))
              const maxDurMs = Math.max(1, ...liveSet.cues.map((c) => c.durationMs))
              const artistLc = albumArtist.toLowerCase().trim()
              const dividers = new Map<number, string>()
              for (const s of liveSet.concert?.segments || []) {
                if (s && typeof s.before === 'number' && s.label) dividers.set(s.before, s.label)
              }
              return (
                <div className="concert-sheet album-page-sheet">
                  <div className="cs-head">
                    {/* "Songs in this show", not "Set List": Jake 2026-10-28 couldn't tell
                        what "Setlist" was, and setlist.fm's "What they've been
                        playing" / "What they played" now live on the concert cards. */}
                    <span className="cs-head-title">Songs in This Show</span>
                    <span className="cs-head-rule" aria-hidden="true" />
                    <span className="cs-head-stat">
                      {liveSet.cues.length} songs · {formatTotalDuration(liveSet.totalDurationMs)}
                      {setPlaying && activeCue ? ` · now ${activeCue.index + 1}/${liveSet.cues.length}` : ''}
                    </span>
                  </div>
                  <div className="cs-cols cs-cols--norail" aria-hidden="true">
                    <span className="cs-cols-song">Song</span>
                    <span className="cs-cols-len">Length</span>
                    <span className="cs-cols-at">At</span>
                  </div>
                  <div className="aps-rows">
                    {liveSet.cues.map((cue, i) => {
                      const inLibrary = !allPromoted && promoted.has(cue.trackId)
                      const guest = (cue.artist || '').toLowerCase().trim() !== artistLc ? cue.artist : null
                      const state = activeCue ? (activeCue.index === i ? '--active' : i < activeCue.index ? '--played' : '') : ''
                      const divider = dividers.get(i + 1)
                      return (
                        <React.Fragment key={`${cue.trackId}-${i}`}>
                          {divider && (
                            <div className="cs-divider cs-divider--norail" aria-label={divider}>
                              <span className="cs-divider-rule" /><span className="cs-divider-label">{divider}</span><span className="cs-divider-rule" />
                            </div>
                          )}
                          <div
                            className={`cj-song aps-row${state ? ` aps-row${state}` : ''}`}
                            onClick={startShow}
                            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setCueCtx({ x: e.clientX, y: e.clientY, cue }) }}
                            title={setPlaying ? 'Right-click a song to add it to your library' : 'Play the full set from the top — right-click a song to add it to your library'}
                            role="button"
                          >
                            <span className="cj-num">{String(i + 1).padStart(2, '0')}</span>
                            <span className="cj-name">
                              <span className="cj-name-text">{cleanLiveTitle(cue.title)}</span>
                              {guest && <span className="cj-guest">{guest}</span>}
                              {inLibrary && <span className="cj-inlib" title="In your library">✓</span>}
                            </span>
                            <span className="cj-lane" aria-hidden="true"><span className="cj-lane-bar" style={{ width: `${Math.max(6, Math.round((cue.durationMs / maxDurMs) * 100))}%` }} /></span>
                            <span className="cj-len">{formatDuration(cue.durationMs)}</span>
                            <span className="cj-at">{startClock(cue.startMs)}</span>
                          </div>
                        </React.Fragment>
                      )
                    })}
                  </div>
                </div>
              )
            })()}

            <div ref={songsRef}>
              <SongTable
                listKey={`album:${albumKey}`}
                scroll="page"
                className="apg-songs"
                tracks={shown}
                active={lib.currentView === 'album-detail'}
                sort={sort}
                onSort={setSort}
                lead={lead}
                columns={multiArtist ? ALBUM_COLUMNS_MULTI : ALBUM_COLUMNS}
                rowHeight={40}
                columnWidths={narrowSongs ? SONG_COLUMN_WIDTHS_NARROW : SONG_COLUMN_WIDTHS}
                playLine={narrowSongs ? 56 : 150}
              />
            </div>

            {numbers.length > 0 && (
              <dl className="ad-nums apg-nums">
                {numbers.map((n) => (
                  <div className="ad-num" key={n.label}><dt>{n.label}</dt><dd>{n.value.toLocaleString('en-US')}</dd></div>
                ))}
              </dl>
            )}

            <div ref={infoStartRef} />
            {story && (
              <section className="ad-story apg-story">
                <h2 className="ad-sec">The story</h2>
                <p className="ad-story-first">{story.sentence}</p>
                {storyOpen && story.rest && <p className="ad-story-next">{story.rest}</p>}
                {story.rest && (
                  <button type="button" className="ad-link" aria-expanded={storyOpen} onClick={() => setStoryOpen((o) => !o)}>
                    {storyOpen ? 'Close the story' : 'Read the whole story ›'}
                  </button>
                )}
              </section>
            )}

            {(band.length > 0 || credits.length > 0) && (
              <div className="apg-people">
                {band.length > 0 && <h2 className="ad-sec">The band</h2>}
                <div className="apg-people-row">
                {band.length > 0 && (
                  <section className="apg-band" aria-label="The band">
                    <div className="ad-member-grid">
                      {band.map((m) => (m.member ? (
                        <MemberTile
                          key={m.name}
                          artist={albumArtist}
                          member={{ name: m.name, roles: m.roles ? [m.roles] : [], photo: m.member.photo, libraryArtist: m.member.libraryArtist }}
                          photoSlug={m.member.photo ? profileState.photos[m.member.photo.url] : undefined}
                          needsPhoto={!!m.member.needsPhoto && !(m.member.photo && profileState.photos[m.member.photo.url])}
                          onOpenSolo={(name) => libDispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: name })}
                          onPhotoSet={onPhotoSet}
                        />
                      ) : (
                        <div className="ad-member" key={m.name}>
                          <span className="ad-member-photo apg-member-plain" aria-hidden="true">
                            <span className="ad-member-mono">{m.name.trim().split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()}</span>
                          </span>
                          <div className="ad-member-text">
                            <div className="ad-member-name">{m.name}</div>
                            {m.roles && <div className="ad-member-role">{m.roles}</div>}
                          </div>
                        </div>
                      )))}
                    </div>
                  </section>
                )}
                {credits.length > 0 && (
                  <section className="apg-credits" aria-label="Credits">
                    {band.length === 0 && <h2 className="ad-sec">Credits</h2>}
                    <dl className="ad-facts">
                      {credits.map((c) => (
                        <React.Fragment key={c.label}><dt>{c.label}</dt><dd>{c.value}</dd></React.Fragment>
                      ))}
                    </dl>
                    {creditsCount !== null && (
                      <button type="button" className="ad-link apg-credits-all" aria-expanded={creditsOpen} onClick={() => setCreditsOpen((o) => !o)}>
                        {creditsOpen ? 'Close the credits' : `All ${creditsCount} credits ›`}
                      </button>
                    )}
                  </section>
                )}
                </div>
              </div>
            )}
            {creditsOpen && everyCredit.length > 0 && (
              <div className="apg-allcredits">
                {everyCredit.map((g) => (
                  <section key={g.title}>
                    <h3 className="apg-allcredits-title">{g.title}</h3>
                    <ul className="apg-allcredits-list">
                      {g.lines.map((l, i) => (
                        <li key={`${l.name}#${i}`}><span className="apg-allcredits-name">{l.name}</span><span className="apg-allcredits-roles">{l.roles}</span></li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}

            {settled && moreBy.length > 0 && (
              <section className="apg-moreby">
                <h2 className="ad-sec">{variousArtists ? 'More compilations' : `More by ${albumArtist}`}</h2>
                <div className="ad-tiles">
                  {moreBy.map((r) => {
                    const hash = lookupArtwork(lib.artworkMap, artIndex, albumArtist, r.name)
                    const under = kindUnderTitle(r.kind)
                    return (
                      <Card
                        key={r.key}
                        kind="album"
                        name={r.name}
                        className="ad-cover apg-tile"
                        artClassName="ad-cover-art ad-lift"
                        onOpen={() => openAlbum(r.key)}
                        // Album Mode gate: the ▶ only on a complete record.
                        onPlay={isCompleteRecord(r.rows) ? () => { const o = sortAlbumTracks(r.rows); if (o.length) { noteStart(o[0], { sel: 'album', from: 'album' }); playTrack(o[0], o, 0, undefined, true, true) } } : undefined}
                        onMenu={(e) => setTileMenu({ x: e.clientX, y: e.clientY, rows: r.rows })}
                        dragIds={() => sortAlbumTracks(r.rows).map((t) => t.id)}
                        title={`Open ${r.name}`}
                        art={hash ? <AlbumArtImage hash={hash} alt={`${r.name} cover`} size={320} /> : <span className="ad-cover-blank" aria-hidden="true" />}
                      >
                        <span className="ad-year">{Number(r.year) > 0 ? String(r.year) : ''}</span>
                        <span className="ad-cover-title">{albumTitle(r.name).main}</span>
                        {under && <span className="apg-tile-kind">{under}</span>}
                      </Card>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

      {moreMenu && <ContextMenu x={moreMenu.x} y={moreMenu.y} items={moreItems} onClose={() => setMoreMenu(null)} />}
      {tileMenu && <ContextMenu x={tileMenu.x} y={tileMenu.y} items={menuFor(tileMenu.rows)} onClose={() => setTileMenu(null)} />}
      {cueCtx && (
        <ContextMenu
          x={cueCtx.x}
          y={cueCtx.y}
          items={
            (liveSet?.promotedTrackIds || []).includes(cueCtx.cue.trackId)
              ? [{ label: 'Already in your library', onClick: () => {}, disabled: true }]
              : [{
                  label: `Add "${cueCtx.cue.title}" to My Library`,
                  onClick: () => { void promoteTrackToLibrary(albumKey, cueCtx.cue.trackId) },
                }]
          }
          onClose={() => setCueCtx(null)}
        />
      )}
      {undeclareConfirm && liveSet && (
        <RemoveConcertDialog
          name={albumName}
          onConfirm={() => { void handleUndeclare() }}
          onCancel={() => setUndeclareConfirm(false)}
        />
      )}
      {completenessConfirm && completeness.complete && (
        <ConfirmDialog
          message={`Is this the complete show?`}
          detail={`The files don't declare the album's total track count, so it can't be verified automatically. What's here checks out: ${completeness.total} tracks, numbered with no gaps or duplicates. Only declare Live Mode if this is every track of the show.`}
          confirmLabel="It's complete — merge"
          // A question, not a destroy: it creates the concert, so it is not
          // red and Enter answers yes (spec-03 keeps Enter=Cancel for destroys).
          destructive={false}
          onConfirm={() => { setCompletenessConfirm(false); void runDeclare(true) }}
          onCancel={() => setCompletenessConfirm(false)}
        />
      )}
    </div>
  )
}
