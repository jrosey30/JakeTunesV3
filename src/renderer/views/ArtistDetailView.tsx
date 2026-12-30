import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type React from 'react'
import { useLibrary } from '../context/LibraryContext'
import { usePlayback } from '../context/PlaybackContext'
import { useAudio } from '../hooks/useAudio'
import { useRegularLibraryTracks } from '../hooks/useRegularLibraryTracks'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { buildNormalizedArtworkIndex, lookupArtwork, queueArtworkResolutions } from '../utils/artworkLookup'
import { prefetchAlbumArtHashes } from '../utils/artworkPrefetch'
import AlbumArtImage from '../components/AlbumArtImage'
import { canonicalArtist, isSameArtist, artistIdentityKey, subscribeAliases, getAliasVersion } from '../utils/artistAlias'
import { artistLibraryIndex, tracksOfArtist, libraryAlbumFacts, trackIdSet } from '../artistLibraryIndex'
import { headerPick, holdHeader, headerSignature, pickSrc, shownProfileState, HERO_WAIT_MS, artistImageUrl, type HeaderPick } from '../artistPageModel'
import { knownArtistPhoto, sessionArtistImages, artistPhotoVersions, hashColor, initials } from '../utils/artistPortrait'
import { useNavArrivalKind } from '../context/NavArrivalContext'
import { navDxTimed, navDxSource } from '../navDxDom'
import HeroPhoto from '../components/artist/HeroPhoto'
import ScrollTopButton from '../components/ScrollTopButton'
import { albumKeyFromStrings } from '../utils/albumKey'
import { sortAlbumTracks } from '../utils/albumTrackOrder'
import ContextMenu, { MenuEntry } from '../components/ContextMenu'
import type { Track } from '../types'
import '../styles/stage.css'
import '../styles/artist-detail.css'
import { albumMenuEntries } from '../utils/libraryMenus'
import { groupTracksIntoAlbums } from '../utils/albumGroups'
import Card from '../components/Card'
import { isCompleteRecord } from '../utils/liveSetCompleteness'
import PlayButton from '../components/PlayButton'
import { PlayIcon } from '../components/TransportIcons'
import { setAlbumDragPayload } from '../utils/trackDrag'
import { RELEASE_KIND_LABEL, type ReleaseKind } from '../../common/release-kind'
import { groupByReleaseKind, releaseKindForRows } from '../../common/release-sections'
import { subscribeReleaseKinds, getReleaseKindsSnapshot, refreshReleaseKinds, foldName } from '../releaseKinds'
import { subscribeLiveSets, getLiveSetsSnapshot } from '../liveSets'
import { setConcertKey } from '../concertNav'
import { declaredConcerts, concertTrackIds } from '../../common/concert-meta'
import { withoutConcertTracks, concertsByPersona, withLiveWall, type LiveWallTile } from '../../common/artist-live-wall'
import ConcertPosterTile from '../components/ConcertPosterTile'
import { usePlaysElsewhere } from '../playsElsewhere'
import { playsEverywhere } from '../../common/plays-elsewhere'
import { useArtistProfile } from '../artistProfile'
import { topSongs, allSongs, posterYear, type RankedSong } from '../../common/artist-page'
import {
  artistEyebrow, artistNumbers, artistStory, recordOrder, RECORD_GROUP_ORDER, notOwnedRecords, notOwnedLine,
  bandTitle, nearArtists, pageFacts, headerCovers, keepIfSame, personaByTrack, nextFillCount, EVERY_SONG_FIRST,
} from '../../common/artist-page-plan'
import { pixFit, ARTIST_NAME_STEPS } from '../../common/pix-chicago'
import { pageColourHex, type Rgb } from '../../common/page-tint'
import { isStarred } from '../../common/star-toggle'
import { artistExtrasStore } from '../artistExtras'
import { knownCoverColour, learnCoverColour } from '../coverColours'
import MemberTile from '../components/artist/MemberTile'
import { albumArtUrl } from '../artRevision'
import { noteStart } from '../listening'
import type { StartNote } from '../../common/listening-context'

// The artist page (Brief 275, built 2026-12-24 to Jake's approved drawing: "yes build it").
// One dark page in the artist's own colour (common/page-tint.ts), pix Chicago for the name, the
// section titles, the line above the name and the numbers. Top to bottom:
//   - header, 396 px: the photo fills the right side and fades into the page colour on the left
//     and at the bottom (no photo: the covers stand in, two by two with four or more). Bottom
//     left: place and years, the name (never cut: common/pix-chicago.ts), then Play / Shuffle /
//     ••• and his numbers on one line. Nothing under the name.
//   - the story (first sentence large, the rest behind "Read the whole story") beside the top
//     five songs with their play lines
//   - Albums, EPs, Singles, Compilations, Live: each its own group with its own heading; short
//     groups share a line. Then "N albums you don't have" when homemini is sure who this is.
//   - the band; "Next to <artist> in your library"; labels, sound, influences
//   - scrolled: a slim bar in the page colour with the name and a round Play
//
// THE RULE (the phone's, Brief 274): the page is decided when it opens, from what this Mac
// already holds (the library, the synced profile and extras, the kept cover colour). Nothing
// that arrives during the visit moves what is on screen: a picture lands in its own box, the
// page colour fades in once if it was not known, and everything else waits for the next visit.
// So there are no fallback sentences here: a section with nothing to say is left out, heading
// and all (common/artist-page-plan.ts).
//
// Personas (Paul McCartney / Paul McCartney & Wings) keep their own chapters.

interface AlbumGroup {
  name: string
  year: number | string
  tracks: Track[]
}

/**
 * "Personas". An artist like Paul McCartney has several project tags in the library
 * ("Paul McCartney", "Paul McCartney & Wings"). The page splits by tag so each project keeps
 * its own records.
 */
interface Persona {
  /** Raw artist tag as it appears in track metadata. */
  name: string
  /** Year range of this persona's tracks. */
  yearRange: string
  albums: AlbumGroup[]
}

type GroupKind = Exclude<ReleaseKind, 'live'>
type WallTile = LiveWallTile<ReturnType<typeof declaredConcerts>[number], AlbumGroup> & { persona: string }

// The header picture each artist's page showed last this session (2026-12-04): Back and Forward
// open on the same picture you left, at once — unless it was corrected since (holdHeader).
const heroMemo = new Map<string, { pick: HeaderPick; signature: string | null }>()

const shuffled = <T,>(xs: readonly T[]): T[] => {
  const a = xs.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

function ShuffleGlyph() {
  return (
    <svg width="15" height="13" viewBox="0 0 18 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 3h3.5c3 0 4.5 10 8 10H17M14 10.5l3 2.5-3 2.5M1 13h3.5c1.5 0 2.4-2.4 3.2-4.6M17 3h-4.5c-1.2 0-2 1.3-2.7 3M14 .5 17 3l-3 2.5" />
    </svg>
  )
}

const TOP_SONGS = 5
/** The header's height, and the slim bar's: the bar shows once the name has scrolled under it. */
const HERO_HEIGHT = 396
const SLIM_HEIGHT = 52

export default function ArtistDetailView() {
  const { state: lib, dispatch } = useLibrary()
  // A full live concert is its OWN thing, not an album of the artist — its tracks are left out
  // of the album grouping; it shows once, as its poster in Live (and in Live Concerts).
  const regularTracks = useRegularLibraryTracks(lib.tracks)
  const { dispatch: pbDispatch } = usePlayback()
  const { playTrack } = useAudio()
  const elsewhere = usePlaysElsewhere()
  const playsOf = useCallback((t: Track) => playsEverywhere(t, elsewhere), [elsewhere])
  const [albumCtx, setAlbumCtx] = useState<{ x: number; y: number; name: string; tracks: Track[] } | null>(null)
  const playQueue = useCallback((q: Track[], what: Omit<StartNote, 'id'> = { sel: 'artist' }) => {
    if (!q.length) return
    noteStart(q[0], { from: 'artist', ...what })
    playTrack(q[0], q, 0, undefined, true)
  }, [playTrack])
  const playAlbumInOrder = useCallback((albumTracks: Track[]) => {
    const q = sortAlbumTracks(albumTracks)
    if (!q.length) return
    noteStart(q[0], { sel: 'album', from: 'artist' })
    playTrack(q[0], q, 0, undefined, true, true)
  }, [playTrack])
  // V7: the Albums view's own album menu (utils/libraryMenus.ts).
  const albumCtxItems = useCallback((_name: string, albumTracks: Track[]): MenuEntry[] => {
    const album = groupTracksIntoAlbums(albumTracks)[0]
    return album ? albumMenuEntries({ album, from: 'artist', library: lib.tracks, playlists: lib.playlists, playTrack, libDispatch: dispatch, pbDispatch }) : []
  }, [lib.tracks, lib.playlists, playTrack, dispatch, pbDispatch])
  const artist = lib.activeArtist || ''

  // `.artist-detail` is itself the scroll container. Its scrollTop is kept per artist so opening
  // an album and coming Back lands where Jake left off. Only Back / Forward restore it: a click
  // on an artist opens at the top.
  const scrollRef = useRef<HTMLDivElement>(null)
  const arrival = useNavArrivalKind()
  useScrollPersistence(`artist-detail:${artist}`, scrollRef, arrival)

  // The page's own width (the name is sized to it), known before the first paint; and whether
  // the header has scrolled away (the slim bar).
  const [pageWidth, setPageWidth] = useState(0)
  const [scrolledPast, setScrolledPast] = useState(false)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = (): void => setPageWidth((w) => (w === el.clientWidth ? w : el.clientWidth))
    const onScroll = (): void => {
      const past = el.scrollTop > HERO_HEIGHT - SLIM_HEIGHT
      setScrolledPast((was) => (was === past ? was : past))
    }
    measure()
    onScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    return () => { el.removeEventListener('scroll', onScroll); ro?.disconnect() }
  }, [])

  const aliasVersion = useSyncExternalStore(subscribeAliases, getAliasVersion)
  const lookupName = useMemo(() => canonicalArtist(artist), [artist, aliasVersion])

  // Declared live concerts of this artist. A concert's tracks are projected out of
  // regularTracks, so it never groups as an album; Live shows it once, as its poster.
  const liveSnap = useSyncExternalStore(subscribeLiveSets, getLiveSetsSnapshot)
  // The library by artist, built once per library in idle time (artistLibraryIndex.ts).
  const libIndex = useMemo(() => artistLibraryIndex(lib.tracks), [lib.tracks, aliasVersion])
  const trackById = libIndex.trackById
  const artistConcerts = useMemo(() => {
    if (!artist) return []
    const canonicalActive = canonicalArtist(artist)
    return declaredConcerts(liveSnap.sets, (id) => trackById.get(id))
      .filter((c) => isSameArtist(c.band, canonicalActive))
  }, [liveSnap, trackById, artist, aliasVersion])
  // Every track a concert owns — promoted songs included — so a show reimported song by song
  // is still ONE tile (its poster).
  const concertIds = useMemo(
    () => concertTrackIds(liveSnap.sets, (id) => trackById.has(id)),
    [liveSnap, trackById],
  )
  const mergedConcertIds = useMemo(() => new Set(Object.values(liveSnap.sets).map((e) => e.mergedTrackId)), [liveSnap])

  // Every track of this artist, concerts included — for the song and play counts (a concert's
  // songs are songs; its merged file is not).
  const artistAllTracks = useMemo(() => {
    if (!artist) return [] as Track[]
    return tracksOfArtist(lib.tracks, canonicalArtist(artist))
  }, [lib.tracks, artist, aliasVersion])

  // Persona-aware aggregation. Match on `artist` OR contributingArtists — canonicalized so
  // "Paul McCartney & Wings" tracks land on the "Paul McCartney" page — then SPLIT by the raw
  // tag so each persona keeps its own records.
  const personas = useMemo<Persona[]>(() => {
    if (!artist) return []
    const canonicalActive = canonicalArtist(artist)
    const byPersona = new Map<string, Map<string, AlbumGroup>>()
    // This artist's tracks, minus what a declared concert hides (the regular library).
    const regular = regularTracks === lib.tracks ? null : trackIdSet(regularTracks)
    for (const t of artistAllTracks) {
      if (regular && !regular.has(t.id)) continue
      const directMatch = isSameArtist(t.artist || '', canonicalActive)
      const collabMatch = (t.contributingArtists || []).find(x => isSameArtist(x || '', canonicalActive))
      if (!directMatch && !collabMatch) continue
      const personaName = directMatch ? (t.artist || canonicalActive) : (collabMatch || canonicalActive)
      let albumMap = byPersona.get(personaName)
      if (!albumMap) { albumMap = new Map(); byPersona.set(personaName, albumMap) }
      const name = (t.album || 'Unknown Album').trim()
      const key = name.toLowerCase()
      let g = albumMap.get(key)
      if (!g) {
        g = { name, year: t.year || '', tracks: [] }
        albumMap.set(key, g)
      }
      g.tracks.push(t)
      if (Number(t.year) > Number(g.year)) g.year = t.year || g.year
    }
    const out: Persona[] = []
    for (const [name, albumMap] of byPersona.entries()) {
      const albums = recordOrder(Array.from(albumMap.values()))
      for (const g of albums) g.tracks = sortAlbumTracks(g.tracks)
      let minY = Infinity, maxY = -Infinity
      for (const g of albums) for (const t of g.tracks) {
        const y = Number(t.year)
        if (y > 0 && y < 9999) { if (y < minY) minY = y; if (y > maxY) maxY = y }
      }
      const yearRange = minY !== Infinity && maxY !== -Infinity
        ? (minY === maxY ? `${minY}` : `${minY}–${maxY}`) : ''
      out.push({ name, yearRange, albums })
    }
    // The persona matching the canonical name first (the "main" identity), then the rest by
    // earliest year so the page reads in order.
    out.sort((a, b) => {
      const aCanonical = isSameArtist(a.name, canonicalActive) && a.name.toLowerCase() === canonicalActive.toLowerCase()
      const bCanonical = isSameArtist(b.name, canonicalActive) && b.name.toLowerCase() === canonicalActive.toLowerCase()
      if (aCanonical && !bCanonical) return -1
      if (bCanonical && !aCanonical) return 1
      const aMin = a.albums.reduce((m, g) => Math.min(m, Number(g.year) || Infinity), Infinity)
      const bMin = b.albums.reduce((m, g) => Math.min(m, Number(g.year) || Infinity), Infinity)
      return aMin - bMin
    })
    // An artist whose only music here is a declared concert still gets a chapter, so the
    // concert's poster has somewhere to sit.
    if (out.length === 0 && artistConcerts.length > 0) {
      out.push({ name: artistConcerts[0].band || artist, yearRange: '', albums: [] })
    }
    return out
  }, [regularTracks, lib.tracks, artistAllTracks, artist, aliasVersion, artistConcerts])

  const concertsForPersona = useMemo(
    () => concertsByPersona(artistConcerts, personas.map((p) => p.name)),
    [artistConcerts, personas],
  )
  const openConcert = useCallback((albumKey: string) => {
    setConcertKey(albumKey)
    dispatch({ type: 'SET_VIEW', view: 'concert-detail' })
  }, [dispatch])
  const openAlbum = useCallback((personaName: string, albumName: string) => {
    dispatch({ type: 'VIEW_ALBUM_DETAIL', albumKey: albumKeyFromStrings(personaName, albumName) })
  }, [dispatch])

  // What each album IS. Stored answers re-read on every visit; facts span the WHOLE library so
  // the fallback matches what main would store for the same album.
  const storedKinds = useSyncExternalStore(subscribeReleaseKinds, getReleaseKindsSnapshot)
  useEffect(() => { void refreshReleaseKinds() }, [artist])
  const albumFacts = useMemo(() => libraryAlbumFacts(lib.tracks, foldName), [lib.tracks])
  const kindOfAlbum = useCallback(
    (g: AlbumGroup): ReleaseKind => releaseKindForRows(g.tracks, storedKinds, albumFacts, foldName),
    [storedKinds, albumFacts],
  )

  // Each persona's chapter: its records in their own groups (Albums, EPs, Singles,
  // Compilations: never mixed), each in the order it came out, and its Live shelf — declared
  // concerts and live albums, one poster per show.
  const chapters = useMemo(() => personas.map((persona) => {
    const shownAlbums = withoutConcertTracks(persona.albums, concertIds)
    const sections = withLiveWall(
      groupByReleaseKind(shownAlbums, a => kindOfAlbum(a)),
      concertsForPersona.get(persona.name) ?? [],
    )
    const groups: Record<GroupKind, AlbumGroup[]> = { album: [], ep: [], single: [], compilation: [] }
    let wall: WallTile[] = []
    for (const s of sections) {
      if (s.wall) { wall = s.wall.map((t) => ({ ...t, persona: persona.name })); continue }
      if (s.kind !== 'live') groups[s.kind].push(...s.items)
    }
    for (const k of RECORD_GROUP_ORDER as GroupKind[]) groups[k] = recordOrder(groups[k])
    return { persona, shownAlbums, groups, wall }
  }), [personas, concertIds, kindOfAlbum, concertsForPersona])

  const wallTiles = useMemo(() => chapters.flatMap((c) => c.wall).sort((a, b) => (a.when - b.when) || 0), [chapters])
  const ownedReleases = useMemo(() => chapters.flatMap((c) => c.shownAlbums), [chapters])
  const personaOf = useCallback((g: AlbumGroup): string => chapters.find((c) => c.shownAlbums.includes(g))?.persona.name ?? artist, [chapters, artist])

  // ── homemini's extras, as held when the page opened ──
  // Read once. A launch that reopens on this page can beat the disk read by a moment: then,
  // and only then, the table is taken when it lands (it is this Mac's own copy, not news).
  const [extras, setExtras] = useState(() => artistExtrasStore.peek(lookupName))
  useEffect(() => artistExtrasStore.whenSeeded(() => setExtras((had) => had ?? artistExtrasStore.peek(lookupName))), [lookupName])

  // ── the numbers ──
  const songCount = useMemo(() => artistAllTracks.filter((t) => !mergedConcertIds.has(t.id)).length, [artistAllTracks, mergedConcertIds])
  const totalPlays = useMemo(() => artistAllTracks.reduce((s, t) => s + playsOf(t), 0), [artistAllTracks, playsOf])
  const numbers = useMemo(() => {
    const kinds: Partial<Record<ReleaseKind, number>> = {}
    for (const ch of chapters) for (const k of RECORD_GROUP_ORDER as GroupKind[]) kinds[k] = (kinds[k] ?? 0) + ch.groups[k].length
    return artistNumbers({ plays: totalPlays, songs: songCount, kinds, top1000: extras?.top1000, ipods: extras?.ipods })
  }, [chapters, totalPlays, songCount, extras])

  // ── top songs ──
  const rankable = useMemo(() => ownedReleases.flatMap((g) => g.tracks), [ownedReleases])
  const top = useMemo(() => (rankable.length > 1 ? topSongs(rankable, playsOf, TOP_SONGS) : []), [rankable, playsOf])
  const [allOpen, setAllOpen] = useState(false)
  const everySong = useMemo(() => (allOpen ? allSongs(rankable, playsOf) : []), [allOpen, rankable, playsOf])
  // "All N songs" on a long catalogue: the first rows at once, the rest in idle time. Until its
  // turn a row is a stand-in of a row's height, so nothing under the list moves as they fill.
  const [songsDrawn, setSongsDrawn] = useState(EVERY_SONG_FIRST)
  useEffect(() => { if (!allOpen) setSongsDrawn(EVERY_SONG_FIRST) }, [allOpen])
  useEffect(() => {
    if (!allOpen || songsDrawn >= everySong.length) return
    const fill = (): void => setSongsDrawn((n) => nextFillCount(n, everySong.length))
    if (typeof requestIdleCallback !== 'function') { const t = window.setTimeout(fill, 50); return () => window.clearTimeout(t) }
    const h = requestIdleCallback(fill, { timeout: 300 })
    return () => cancelIdleCallback(h)
  }, [allOpen, songsDrawn, everySong.length])
  const personaOfTrack = useMemo(() => personaByTrack(chapters), [chapters])

  // Artwork lookup for covers. Routes through lookupArtwork so the cover sticks when
  // album/artist strings drift; a miss fires the server-side resolver (deduped per pair).
  const normalizedArtIndex = useMemo(() => buildNormalizedArtworkIndex(lib.artworkMap), [lib.artworkMap])
  const findArtHash = useCallback((artistName: string, albumName: string): string | undefined => {
    return lookupArtwork(lib.artworkMap, normalizedArtIndex, artistName, albumName)
  }, [lib.artworkMap, normalizedArtIndex])
  useEffect(() => {
    const hashes: (string | undefined)[] = []
    const missing: { artist: string; album: string }[] = []
    for (const p of personas) {
      for (const a of p.albums) {
        const hit = findArtHash(p.name, a.name)
        if (hit) hashes.push(hit)
        else if (missing.length < 24) missing.push({ artist: p.name, album: a.name })
      }
    }
    prefetchAlbumArtHashes(hashes.slice(0, 32), 320)
    if (missing.length > 0) queueArtworkResolutions(missing, dispatch)
  }, [personas, lib.artworkMap, normalizedArtIndex, findArtHash, dispatch])

  // ── profile (homemini's, from this Mac's copy) ──
  // The cached profile is in memory from boot (artistProfileStore), so it is on the page's
  // FIRST frame. What was painted stays painted for the visit (artistPageModel.ts
  // shownProfileState): photos of the same profile fill their own boxes as they land and a
  // corrected header picture changes inside its box, but a profile whose words differ — or one
  // arriving on a page that opened without any — waits for the next visit.
  const { state: latestProfileState, cacheRead, replace: replaceProfile } = useArtistProfile(lookupName)
  const decidedRef = useRef(false)
  const [shownProfile, setShownProfile] = useState(latestProfileState)
  const profileState = shownProfileState(shownProfile, latestProfileState, {
    textPainted: decidedRef.current,
    scrolled: (scrollRef.current?.scrollTop ?? 0) > 40,
  })
  if (profileState !== shownProfile) setShownProfile(profileState)
  const profile = profileState.profile
  // The page is decided once this Mac's own copy has been read and drawn.
  useEffect(() => { if (cacheRead) decidedRef.current = true })
  // Jake's own photo (of a member, or of the artist) is his action on this page: it shows at once.
  const onPhotoSet = useCallback((st: typeof latestProfileState) => { replaceProfile(st); setShownProfile(st) }, [replaceProfile])

  // The artist's photo via the per-artist photo IPC (identity-confirmed). What is already known
  // (a grid looked it up this session, or the file was on disk at boot) is on the first frame;
  // the ask below runs behind it.
  const seedPhoto = (name: string): { name: string; slug: string | null; failed: boolean; v: number } | null => {
    const known = name ? knownArtistPhoto(name) : undefined
    return known === undefined ? null : { name, slug: known, failed: false, v: (known && artistPhotoVersions.get(known)) || 0 }
  }
  const [photoEntry, setPhotoEntry] = useState(() => seedPhoto(lookupName))
  const photo = photoEntry && photoEntry.name === lookupName ? photoEntry : seedPhoto(lookupName)
  useEffect(() => {
    if (!lookupName) return
    let cancelled = false
    const name = lookupName
    if (knownArtistPhoto(name) !== undefined) navDxSource('photo', 0, 'memory')
    navDxTimed('photo-ask', window.electronAPI.getArtistImage(name), (r) => (r.ok ? (r.slug ? 'main' : 'main-none') : 'refused')).then(r => {
      if (!r.ok) return
      sessionArtistImages.set(name, r.slug)
      const v = r.v ?? 0
      if (r.slug && v) artistPhotoVersions.set(r.slug, v)
      // Same photo, same file: nothing changes. A file replaced under the same slug (a new pick) is a new picture.
      if (!cancelled) setPhotoEntry((prev) => (prev && prev.name === name && prev.slug === r.slug && (!v || prev.v === v) ? prev : { name, slug: r.slug, failed: false, v }))
    }).catch((err: unknown) => { console.warn('[artist-detail] photo lookup failed:', err instanceof Error ? err.message : err) })
    return () => { cancelled = true }
  }, [lookupName])

  // With no photo of the artist their covers stand in (artist-page-plan.ts headerCovers): one
  // per picture, most played first, then newest; four or more are set two by two.
  const coverHashes = useMemo(() => headerCovers(ownedReleases.map((g) => ({
    name: g.name, year: g.year, plays: g.tracks.reduce((s, t) => s + playsOf(t), 0), hash: findArtHash(personaOf(g), g.name),
  }))), [ownedReleases, playsOf, findArtHash, personaOf])
  const leadHash = coverHashes[0]

  // The page's colour: its lead cover's, darkened (common/page-tint.ts). Held from a past visit
  // it is on the first frame; measured now it fades in once. Never changed again this visit.
  const [tint, setTint] = useState<Rgb | null>(() => knownCoverColour(leadHash))
  useEffect(() => {
    if (!leadHash) return
    let off = false
    void learnCoverColour(leadHash).then((c) => { if (!off && c) setTint((had) => had ?? c) })
    return () => { off = true }
  }, [leadHash])

  // The header's picture, decided from what is known NOW (artistPageModel.ts headerPick; the
  // kinds are common/artist-page.ts headerPhotoChoice, twinned with the phone): a credited
  // header photo from the profile wins once it is saved on this Mac; its credit rides only as
  // the image's hover title. With heroNeedsPhoto the app's artist image shows the wrong
  // line-up, so the covers take the slot; otherwise the artist image. A credited photo not on
  // this Mac yet is waited for in the page colour for HERO_WAIT_MS, and the picture the header
  // has SHOWN stays for the visit unless it is wrong or broken (holdHeader). Coming Back opens
  // on the picture that was showing (heroMemo).
  const heroKey = lookupName.trim().toLowerCase()
  const [brokenHero, setBrokenHero] = useState<string | null>(null)
  const [failedHero, setFailedHero] = useState<ReadonlySet<string>>(() => new Set())
  const [heroWaitOver, setHeroWaitOver] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setHeroWaitOver(true), HERO_WAIT_MS)
    return () => clearTimeout(t)
  }, [lookupName])
  const [shownHero, setShownHero] = useState<{ pick: HeaderPick; signature: string | null } | null>(() => (arrival !== 'arrive' ? heroMemo.get(heroKey) ?? null : null))
  const coverSrc = leadHash ? albumArtUrl(leadHash) : null
  const wanted = headerPick({
    profile,
    photos: profileState.photos,
    brokenHero,
    artistSlug: photo ? photo.slug : undefined,
    artistVersion: photo?.v,
    artistPhotoFailed: !!photo?.failed,
    coverSrc,
    heroWaitOver,
  })
  const signature = headerSignature(profile)
  const pick = holdHeader(shownHero?.pick ?? null, wanted, { failed: failedHero, needsCover: !!profile?.heroNeedsPhoto, shownSignature: shownHero?.signature, signature })
  const heroSrc = pickSrc(pick)
  const onHeroShown = useCallback((src: string) => {
    if (pickSrc(pick) !== src) return
    const shown = { pick, signature }
    setShownHero(shown)
    heroMemo.set(heroKey, shown)
  }, [pick, heroKey, signature])
  const onHeroFailed = useCallback((src: string) => {
    setFailedHero((prev) => new Set(prev).add(src))
    if (pickSrc(heroMemo.get(heroKey)?.pick) === src) heroMemo.delete(heroKey)
    if (pick.kind === 'hero' && src === pick.src) setBrokenHero(pick.url)
    else if (pick.kind === 'artist' && src === pick.src) setPhotoEntry({ name: lookupName, slug: photo?.slug ?? null, failed: true, v: photo?.v ?? 0 })
  }, [pick, lookupName, photo, heroKey])

  // ── next to them in the library (homemini's list; only artists Jake has) ──
  // Each artist's songs are read from the library's one index (artistLibraryIndex.ts: built once
  // per library, not per name). A play or a star hands the page a new library, so this is asked
  // again; while it says what it said, the page keeps the list it had and nothing below runs.
  const nearKept = useRef<Array<{ name: string; songs: number }>>([])
  const near = useMemo(() => (nearKept.current = keepIfSame(nearKept.current, nearArtists(extras?.near, (name) => {
    const canonical = canonicalArtist(name)
    if (!libIndex.ownedArtistKeys.has(artistIdentityKey(canonical))) return undefined
    const songs = tracksOfArtist(lib.tracks, canonical).filter((t) => !mergedConcertIds.has(t.id)).length
    return songs > 0 ? { name: canonical, songs } : undefined
  }, lookupName))), [extras, libIndex, lib.tracks, mergedConcertIds, lookupName])
  // They are where a click goes next: their credited header photos are fetched a second after
  // the page shows, so the next page opens on its right picture. Asked once per set of names.
  const nearFirst = near.slice(0, 6).map((a) => a.name).join('\n')
  useEffect(() => {
    if (!nearFirst) return
    const names = nearFirst.split('\n')
    const t = setTimeout(() => {
      window.electronAPI.artistProfilePrefetch?.(names)?.catch((err: unknown) => console.warn('[artist-detail] prefetch failed:', err instanceof Error ? err.message : err))
    }, 1000)
    return () => clearTimeout(t)
  }, [nearFirst])

  // ── records he does not have (homemini's, only when it is sure who this is) ──
  const notOwned = useMemo(() => notOwnedRecords(extras, ownedReleases.map((g) => g.name)), [extras, ownedReleases])
  const [notOwnedOpen, setNotOwnedOpen] = useState(false)

  // Play = the page in order (each group in the order it came out, each record in running
  // order); Shuffle = every song of the artist.
  const pageQueue = useMemo(() => {
    const q: Track[] = []
    for (const ch of chapters) for (const k of RECORD_GROUP_ORDER as GroupKind[]) for (const g of ch.groups[k]) q.push(...sortAlbumTracks(g.tracks))
    return q.length ? q : ownedReleases.flatMap((g) => sortAlbumTracks(g.tracks))
  }, [chapters, ownedReleases])

  // ── ••• : his own photo of the artist ──
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null)
  const [photoNote, setPhotoNote] = useState('')
  const changePhoto = useCallback(async (clear: boolean) => {
    const api = window.electronAPI
    const call = clear ? api.artistPhotoClear?.(lookupName) : api.artistPhotoSet?.(lookupName)
    if (!call) return
    setPhotoNote('')
    try {
      const r = await call
      if (r.ok && r.state) {
        // The header lets go of the picture it held: this is a new choice, made here.
        heroMemo.delete(heroKey)
        setShownHero(null)
        onPhotoSet(r.state)
      } else if (!r.ok && !r.canceled) setPhotoNote(r.error || 'The photo could not be changed.')
    } catch (err) {
      console.warn('[artist-detail] photo change failed:', err instanceof Error ? err.message : err)
      setPhotoNote('The photo could not be changed.')
    }
  }, [lookupName, heroKey, onPhotoSet])
  const moreItems = useMemo<MenuEntry[]>(() => {
    const items: MenuEntry[] = [{ label: 'Use a Photo…', onClick: () => { void changePhoto(false) } }]
    if (profile?.hero?.source === 'jake') items.push({ label: 'Use the Usual Picture', onClick: () => { void changePhoto(true) } })
    return items
  }, [profile, changePhoto])

  const [storyOpen, setStoryOpen] = useState(false)

  if (!artist) {
    return (
      <div className="artist-detail jt-stage">
        <div className="artist-detail-empty">No artist selected.</div>
      </div>
    )
  }

  const isMulti = personas.length > 1
  const members = profile?.kind === 'person' ? undefined : profile?.members
  const eyebrow = artistEyebrow(profile?.origin, artistAllTracks)
  const story = artistStory(profile?.bio)
  const facts = pageFacts(profile?.facts, eyebrow, artist)
  const notOwnedText = notOwnedLine(artist, notOwned)
  const openExternal = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    window.electronAPI.openExternalUrl(url).catch((err: unknown) => console.warn('[artist-detail] open link failed:', err))
  }
  const libraryHas = (name: string) => libIndex.ownedArtistKeys.has(artistIdentityKey(canonicalArtist(name)))
  const openArtist = (name: string) => dispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: canonicalArtist(name) })

  // The name: as large as fits the room beside the photo, on as few lines as it needs, never
  // cut (common/pix-chicago.ts). The room is the page's own width, so a narrow window steps it down.
  const nameRoom = Math.max(260, Math.min(760, (pageWidth || 1200) * 0.56 - 48))
  const nameFit = pixFit(artist, nameRoom, ARTIST_NAME_STEPS)
  const mosaic = pick.kind === 'cover' && coverHashes.length === 4

  const tile = (personaName: string, g: AlbumGroup) => {
    const hash = findArtHash(personaName, g.name)
    const year = Number(g.year) > 0 ? String(g.year) : ''
    // V7 (components/Card.tsx): click opens, the hover ▶ plays, right-click is the album menu,
    // drag carries it in running order.
    return (
      <Card
        key={g.name}
        kind="album"
        name={g.name}
        className="ad-cover"
        artClassName="ad-cover-art ad-lift"
        onOpen={() => openAlbum(personaName, g.name)}
        // Album Mode gate: the ▶ only on a complete record.
        onPlay={isCompleteRecord(g.tracks) ? () => playAlbumInOrder(g.tracks) : undefined}
        onMenu={(e) => setAlbumCtx({ x: e.clientX, y: e.clientY, name: g.name, tracks: g.tracks })}
        dragIds={() => sortAlbumTracks(g.tracks).map(t => t.id)}
        title={`Open ${g.name}`}
        art={hash ? <AlbumArtImage hash={hash} alt={`${g.name} cover`} size={320} /> : <span className="ad-cover-blank" aria-hidden="true" />}
      >
        <span className="ad-year">{year}</span>
        <span className="ad-cover-title">{g.name}</span>
      </Card>
    )
  }

  const liveGroup = wallTiles.length > 0 && (
    <section className="ad-group ad-group--live">
      <h2 className="ad-sec">{RELEASE_KIND_LABEL['live']}</h2>
      <div className="ad-tiles ad-live-wall">
        {wallTiles.map(tile => tile.type === 'concert' ? (
          <div key={tile.key} className="ad-poster">
            <span className="ad-year">{posterYear(tile.concert.date) || (Number(tile.concert.year) > 0 ? String(tile.concert.year) : '')}</span>
            <ConcertPosterTile
              small
              albumKey={tile.concert.albumKey}
              artHash={tile.concert.poster || findArtHash(tile.concert.band, tile.concert.show)}
              matte={tile.concert.posterMatte}
              band={tile.concert.band}
              title={tile.concert.show}
              venue={tile.concert.venue}
              city={tile.concert.city}
              date={tile.concert.date}
              year={tile.concert.year}
              songs={tile.concert.entry.cues.length}
              fullSet
              studio={/\bstudio\b/i.test(`${liveSnap.sets[tile.concert.albumKey]?.concert?.source ?? ''} ${tile.concert.venue ?? ''}`)}
              tooltip={`${tile.concert.show} — ${tile.concert.band}`}
              onOpen={() => openConcert(tile.concert.albumKey)}
            />
          </div>
        ) : (
          <div key={tile.key} className="ad-poster">
            <span className="ad-year">{posterYear(tile.date) || (Number(tile.album.year) > 0 ? String(tile.album.year) : '')}</span>
            <ConcertPosterTile
              small
              artHash={findArtHash(tile.persona, tile.album.name)}
              band={tile.persona}
              title={tile.album.name}
              venue={tile.venue}
              date={tile.date}
              year={tile.album.year}
              songs={tile.album.tracks.length}
              tooltip={`Open ${tile.album.name}`}
              onOpen={() => openAlbum(tile.persona, tile.album.name)}
              onContextMenu={(e) => { e.preventDefault(); setAlbumCtx({ x: e.clientX, y: e.clientY, name: tile.album.name, tracks: tile.album.tracks }) }}
              onDragStart={(e) => setAlbumDragPayload(e, sortAlbumTracks(tile.album.tracks).map(t => t.id))}
            />
          </div>
        ))}
      </div>
    </section>
  )

  const songRow = (s: RankedSong<Track>, i: number, list: readonly RankedSong<Track>[]) => {
    const hash = findArtHash(personaOfTrack.get(s.track.id) ?? artist, s.track.album || '')
    const play = () => playQueue([s.track, ...list.filter((x) => x !== s).map((x) => x.track)], { sel: 'song' })
    return (
      <div
        key={s.track.id}
        role="row"
        className="ad-song"
        tabIndex={0}
        // V7: a song list plays like the song table — double-click or Enter
        // (common/card-rules.ts songRowAction); a single click does not play.
        onDoubleClick={play}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); play() } }}
        title={`Double-click to play ${s.track.title}`}
      >
        <span role="cell" className="ad-song-n">{i + 1}</span>
        {hash ? <AlbumArtImage hash={hash} alt="" className="ad-song-art" size={80} /> : <span className="ad-song-art ad-cover-blank" />}
        <span role="cell" className="ad-song-words">
          <span className="ad-song-title">{s.track.title}{isStarred(s.track) && <span className="ad-song-star" aria-label="Starred">★</span>}</span>
          {s.track.album && <span className="ad-song-album">{s.track.album}</span>}
        </span>
        {s.plays > 0 && <span role="cell" className="ad-song-plays">{s.plays.toLocaleString('en-US')} {s.plays === 1 ? 'play' : 'plays'}</span>}
        <span className="ad-song-line" aria-hidden="true">{s.plays > 0 && <span style={{ width: `${Math.max(2, Math.round(s.bar * 100))}%` }} />}</span>
      </div>
    )
  }

  const songsShown = allOpen ? everySong : top
  const pageStyle = { '--ad-page': pageColourHex(tint) } as React.CSSProperties

  return (
    <div className="artist-detail jt-stage" ref={scrollRef} style={pageStyle}>
      {/* Scrolled: the name and a round Play, in the page colour. It fades; nothing slides. */}
      <div className={`ad-slim${scrolledPast ? ' is-on' : ''}`} aria-hidden={!scrolledPast}>
        <div className="ad-slim-bar">
          <span className="ad-slim-name">{artist}</span>
          <button type="button" className="ad-slim-play" title={`Play ${artist}`} aria-label={`Play ${artist}`} tabIndex={scrolledPast ? 0 : -1} disabled={pageQueue.length === 0} onClick={() => playQueue(pageQueue)}>
            <PlayIcon size={12} />
          </button>
        </div>
      </div>
      <ScrollTopButton targetRef={scrollRef} />

      <header className="ad-hero">
        <HeroPhoto
          src={heroSrc}
          alt={artist}
          title={pick.kind === 'hero' && pick.credit ? `${artist} photo: ${pick.credit}` : undefined}
          kind={profile?.kind}
          framed={pick.kind === 'hero'}
          instantFirst={arrival !== 'arrive'}
          onFailed={onHeroFailed}
          onShown={onHeroShown}
        />
        {mosaic && (
          <div className="ad-hero-covers" aria-hidden="true">
            <div className="ad-hero-covers-grid">
              {coverHashes.map((h) => <AlbumArtImage key={h} hash={h} alt="" size={320} />)}
            </div>
          </div>
        )}
        <div className="ad-hero-text">
          {eyebrow && <div className="ad-eyebrow">{eyebrow}</div>}
          <h1 className="ad-name" style={{ fontSize: nameFit.size, maxWidth: nameRoom }}>{artist}</h1>
          <div className="ad-hero-row">
            <div className="ad-hero-actions">
              <PlayButton className="ad-btn ad-btn--play" name={artist} onPlay={() => playQueue(pageQueue)} disabled={pageQueue.length === 0} />
              <button type="button" className="ad-btn ad-btn--ghost" onClick={() => playQueue(shuffled(ownedReleases.flatMap((g) => g.tracks)), { sel: 'artist', cause: 'shuffle' })} disabled={pageQueue.length === 0}><ShuffleGlyph />Shuffle</button>
              <button
                type="button"
                className="ad-btn ad-btn--ghost ad-btn--more"
                aria-label={`More for ${artist}`}
                aria-haspopup="menu"
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMoreMenu({ x: r.left, y: r.bottom + 6 }) }}
              >•••</button>
            </div>
            {numbers.length > 0 && (
              <dl className="ad-nums">
                {numbers.map((n) => (
                  <div key={n.label} className="ad-num"><dt>{n.label}</dt><dd>{n.value.toLocaleString('en-US')}</dd></div>
                ))}
              </dl>
            )}
          </div>
        </div>
      </header>

      <div className="ad-page">
        {/* His own action's answer, in a line of its own: never over the picture or a button. */}
        {photoNote && <p className="ad-note" role="alert">{photoNote}</p>}

        {(story || songsShown.length > 0) && (
          <div className={`ad-lead${story && songsShown.length > 0 ? '' : ' ad-lead--one'}`}>
            {story && (
              <section className="ad-story">
                <h2 className="ad-sec">The story</h2>
                <p className="ad-story-first">{story.sentence}</p>
                {story.next && <p className="ad-story-next">{story.next}</p>}
                {storyOpen && story.rest.map((p, i) => <p key={i} className="ad-story-next">{p}</p>)}
                {story.rest.length > 0 && (
                  <button type="button" className="ad-link" aria-expanded={storyOpen} onClick={() => setStoryOpen((o) => !o)}>
                    {storyOpen ? 'Close the story' : 'Read the whole story ›'}
                  </button>
                )}
              </section>
            )}
            {songsShown.length > 0 && (
              <section className="ad-songs">
                <h2 className="ad-sec">
                  <span>{allOpen ? 'Every song' : 'Top songs'}</span>
                  {rankable.length > top.length && (
                    <button type="button" className="ad-link ad-sec-link" aria-expanded={allOpen} onClick={() => setAllOpen((o) => !o)}>
                      {allOpen ? `Top ${top.length} ›` : `All ${rankable.length.toLocaleString('en-US')} ›`}
                    </button>
                  )}
                </h2>
                <div role="table" aria-label={`${artist}: ${allOpen ? 'every song' : 'most played songs'}`}>
                  {songsShown.map((s, i) => (allOpen && i >= songsDrawn
                    ? <div key={s.track.id} className="ad-song ad-song--ph" aria-hidden="true" />
                    : songRow(s, i, songsShown)))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* The records: one group per kind, never mixed; short groups share a line. */}
        {chapters.map(({ persona, groups }, ci) => {
          const kinds = (RECORD_GROUP_ORDER as GroupKind[]).filter((k) => groups[k].length > 0)
          const live = !isMulti && ci === 0 ? liveGroup : null
          if (kinds.length === 0 && !live) return null
          return (
            <div key={persona.name} className="ad-chapter">
              {isMulti && (
                <div className="ad-chapter-head">
                  <span className="ad-chapter-name">{persona.name}</span>
                  {persona.yearRange && <span className="ad-chapter-years">{persona.yearRange}</span>}
                </div>
              )}
              <div className="ad-shelf">
                {kinds.map((k) => (
                  <section key={k} className="ad-group">
                    <h2 className="ad-sec">{RELEASE_KIND_LABEL[k]}</h2>
                    <div className="ad-tiles">{groups[k].map((g) => tile(persona.name, g))}</div>
                  </section>
                ))}
                {live}
              </div>
            </div>
          )
        })}
        {isMulti && liveGroup && <div className="ad-chapter"><div className="ad-shelf">{liveGroup}</div></div>}

        {notOwnedText && (
          <section className="ad-missing">
            <div className="ad-dash">
              <span>{notOwnedText}</span>
              <button type="button" className="ad-link" aria-expanded={notOwnedOpen} onClick={() => setNotOwnedOpen((o) => !o)}>{notOwnedOpen ? 'Close' : 'See them ›'}</button>
            </div>
            {notOwnedOpen && (
              <ul className="ad-missing-list">
                {notOwned.map((r) => (
                  <li key={`${r.title}|${r.year ?? ''}`}>
                    <span className="ad-missing-year">{r.year ?? ''}</span>
                    <span className="ad-missing-title">{r.title}</span>
                    {String(r.type ?? '').toLowerCase() === 'ep' && <span className="ad-missing-kind">EP</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {((members && members.people.length > 0) || near.length > 0 || facts.length > 0) && (
          <div className="ad-foot">
            {members && members.people.length > 0 && (
              <section className="ad-band">
                <h2 className="ad-sec">{bandTitle(members)}</h2>
                <div className="ad-member-grid">
                  {members.people.map((m) => (
                    <MemberTile
                      key={m.name}
                      artist={lookupName}
                      member={m}
                      photoSlug={m.photo ? profileState.photos[m.photo.url] : undefined}
                      needsPhoto={!!m.needsPhoto && !(m.photo && profileState.photos[m.photo.url])}
                      soloArtist={m.libraryArtist && libraryHas(m.libraryArtist) && artistIdentityKey(canonicalArtist(m.libraryArtist)) !== artistIdentityKey(lookupName) ? m.libraryArtist : undefined}
                      onOpenSolo={openArtist}
                      onPhotoSet={onPhotoSet}
                    />
                  ))}
                </div>
              </section>
            )}
            {(near.length > 0 || facts.length > 0) && (
              <div className="ad-side">
                {near.length > 0 && (
                  <section className="ad-near">
                    <h2 className="ad-sec">Next to {artist} in your library</h2>
                    <div className="ad-near-row">
                      {near.map((a) => {
                        const slug = knownArtistPhoto(a.name)
                        return (
                          <button key={a.name} type="button" className="ad-near-artist" onClick={() => openArtist(a.name)} title={`Go to ${a.name}`}>
                            {slug
                              ? <img className="ad-near-photo" src={artistImageUrl(slug, 160, artistPhotoVersions.get(slug) || 0)} alt="" decoding="async" draggable={false} />
                              : <span className="ad-near-photo ad-near-photo--none" style={{ background: hashColor(a.name) }} aria-hidden="true">{initials(a.name)}</span>}
                            <span className="ad-near-name">{a.name}</span>
                            <span className="ad-near-songs">{a.songs.toLocaleString('en-US')} {a.songs === 1 ? 'song' : 'songs'}</span>
                          </button>
                        )
                      })}
                    </div>
                  </section>
                )}
                {facts.length > 0 && (
                  <dl className="ad-facts">
                    {facts.map((f) => (
                      <Fragment key={f.label}>
                        <dt>{f.label}</dt>
                        <dd>{f.url ? <a href={f.url} onClick={openExternal(f.url)}>{f.value}</a> : f.value}</dd>
                      </Fragment>
                    ))}
                  </dl>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {albumCtx && (
        <ContextMenu x={albumCtx.x} y={albumCtx.y} items={albumCtxItems(albumCtx.name, albumCtx.tracks)} onClose={() => setAlbumCtx(null)} />
      )}
      {moreMenu && (
        <ContextMenu x={moreMenu.x} y={moreMenu.y} items={moreItems} onClose={() => setMoreMenu(null)} />
      )}
    </div>
  )
}
