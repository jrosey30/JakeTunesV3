import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type React from 'react'
import { useDelayedFlag } from '../hooks/useDelayedFlag'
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
import {
  headerPick, holdHeader, headerSignature, pickSrc, bioPlan, shownProfileState, WIKI_GRACE_MS, HERO_WAIT_MS, keep, kept, type Kept, type HeaderPick,
  KEEP_WIKI_MS, KEEP_WIKI_NONE_MS, KEEP_DISCO_MS, KEEP_DISCO_INCOMPLETE_MS,
} from '../artistPageModel'
import { knownArtistPhoto, sessionArtistImages, artistPhotoVersions } from '../utils/artistPortrait'
import { useNavArrivalKind } from '../context/NavArrivalContext'
import { navDxTimed, navDxSource } from '../navDxDom'
import HeroPhoto from '../components/artist/HeroPhoto'
import type { RelatedArtist } from '../types'
import ScrollTopButton from '../components/ScrollTopButton'
import { albumKeyFromStrings } from '../utils/albumKey'
import { albumDetailBackLabel } from '../utils/albumBackLabel'
import { useBackLabel } from '../hooks/useBackLabel'
import BackButton from '../components/chrome/BackButton'
import { useNavigation } from '../context/NavigationContext'
import { sortAlbumTracks } from '../utils/albumTrackOrder'
import ContextMenu, { MenuEntry } from '../components/ContextMenu'
import type { Track } from '../types'
import '../styles/artist-detail.css'
import { albumMenuEntries } from '../utils/libraryMenus'
import { groupTracksIntoAlbums } from '../utils/albumGroups'
import Card from '../components/Card'
import { isCompleteRecord } from '../utils/liveSetCompleteness'
import PlayButton from '../components/PlayButton'
import { setAlbumDragPayload } from '../utils/trackDrag'
import { normTitle } from '../utils/normTitle'
import { classifyRelease, RELEASE_KIND_LABEL, type ReleaseKind } from '../../common/release-kind'
import { groupByReleaseKind, releaseKindForRows, releaseKindRank } from '../../common/release-sections'
import { subscribeReleaseKinds, getReleaseKindsSnapshot, refreshReleaseKinds, foldName } from '../releaseKinds'
import { subscribeLiveSets, getLiveSetsSnapshot } from '../liveSets'
import { setConcertKey } from '../concertNav'
import { declaredConcerts, concertTrackIds } from '../../common/concert-meta'
import { withoutConcertTracks, concertsByPersona, withLiveWall, type LiveWallTile } from '../../common/artist-live-wall'
import ConcertPosterTile from '../components/ConcertPosterTile'
import { usePlaysElsewhere } from '../playsElsewhere'
import { playsEverywhere } from '../../common/plays-elsewhere'
import { useArtistProfile } from '../artistProfile'
import {
  topSongs, mostPlayedRecord, earliestAdded, dayMonthYear, clock, lengthLabel, plural,
  RELEASE_KIND_SINGULAR, heroEyebrow, heroNameSize, albumTileMeta,
} from '../../common/artist-page'
import MemberTile from '../components/artist/MemberTile'
import MoreFromList, { type MoreFromRelease } from '../components/artist/MoreFromList'
import { albumArtUrl } from '../artRevision'

// The artist page (rebuilt 2026-10-20 to Jake's approved design). Reached from
// ArtistsView (and Search / the stores / a member's "Solo artist" link) via a
// VIEW_ARTIST_DETAIL dispatch. Top to bottom:
//   - header: the band photo full-bleed on the right, fading into ink; eyebrow
//     (origin · since), the name, a one-line description, stats, Play / Shuffle
//   - About: homemini's pre-built bio (lede + body; its sources stay in the
//     data, nothing is printed under it — Jake: no footnotes) beside the facts
//     panel. No profile yet (404) or homemini away with nothing cached → the
//     validated Wikipedia summary, as before, with no members
//   - "Your <Artist>": top-5 songs (plays everywhere) + the most played record
//   - Members: clear face photos, legal names, solo links; Jake can set a photo
//   - Discography: Albums / EPs & Singles (/ Compilations) rows, newest first,
//     kinds from release-kinds; then "More from <Artist>" (MusicBrainz, only
//     when the identity is confirmed), collapsed
//   - Live: every full live set as its poster
//   - Related artists
// Personas (Paul McCartney / Paul McCartney & Wings) keep their own chapters
// inside the Discography, each with its own MusicBrainz lookup.

interface AlbumGroup {
  name: string
  year: number | string
  tracks: Track[]
}

interface DiscographyAlbum {
  title: string
  year: string
  tracks: { title: string; position: number }[]
  /** MusicBrainz release-group type (main's discography fetch); absent on owned-only rows and old caches. */
  mb?: { primaryType?: string; secondaryTypes?: string[] }
}

/**
 * 4.5.0-45 — "Personas". An artist like Paul McCartney has multiple
 * project tags in the library ("Paul McCartney", "Paul McCartney &
 * Wings"). Personas split the page by tag so the story of each project
 * is told separately: solo McCartney, Wings, etc. Each persona carries
 * its own album group AND its own MusicBrainz discography fetch.
 */
interface Persona {
  /** Raw artist tag as it appears in track metadata. The display label
   *  and the MusicBrainz lookup key. */
  name: string
  /** Human-friendly year range for this persona's tracks. */
  yearRange: string
  albums: AlbumGroup[]
}

/** The Discography's rows. EPs and singles share one ("EPs & Singles"); live sets are the Live wall. */
type RowKey = 'album' | 'eps' | 'compilation'
type DiscoFilter = 'all' | RowKey | 'live'
const ROW_KINDS: Record<RowKey, ReleaseKind[]> = { album: ['album'], eps: ['ep', 'single'], compilation: ['compilation'] }
const ROW_LABEL: Record<RowKey, string> = { album: RELEASE_KIND_LABEL['album'], eps: 'EPs & Singles', compilation: RELEASE_KIND_LABEL['compilation'] }

type WallTile = LiveWallTile<ReturnType<typeof declaredConcerts>[number], AlbumGroup> & { persona: string }

// Related artists cached per canonical name across visits (main caches a day
// too; this avoids even the round-trip on re-open). homemini's list only.
const relatedArtistsCache: Record<string, RelatedArtist[]> = {}
// What the page showed last time, kept for the session so coming Back paints
// it on the first frame instead of fetching it again under a restored scroll
// (2026-11-10): the Wikipedia fallback bio, and each persona's MusicBrainz
// discography ("More from"). Each is kept only as long as main itself would
// hold it (artistPageModel.ts KEEP_*): a "no page found" for an hour, an
// unfinished discography for six, so a long session asks again when main would.
const wikiMemo = new Map<string, Kept<{ extract: string | null; pageUrl: string | null }>>()
const discoMemo = new Map<string, Kept<DiscographyAlbum[] | 'empty'>>()
// The header picture each artist's page showed last this session (2026-12-04):
// Back and Forward open on the same picture you left, at once — unless it was
// corrected since (its profile's header choice changed: holdHeader lets it go).
const heroMemo = new Map<string, { pick: HeaderPick; signature: string | null }>()

function relationLabel(rel: string): string {
  switch (rel) {
    case 'band': return 'band'
    case 'member': return 'member'
    case 'sideProject': return 'side project'
    case 'bandmate': return 'bandmate'
    case 'collaborator': return 'collab'
    case 'similar': return 'similar'
    default: return rel || 'related'
  }
}

const shuffled = <T,>(xs: readonly T[]): T[] => {
  const a = xs.slice()
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

function ShuffleGlyph() {
  return (
    <svg width="13" height="12" viewBox="0 0 18 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 3h3.5c3 0 4.5 10 8 10H17M14 10.5l3 2.5-3 2.5M1 13h3.5c1.5 0 2.4-2.4 3.2-4.6M17 3h-4.5c-1.2 0-2 1.3-2.7 3M14 .5 17 3l-3 2.5" />
    </svg>
  )
}

export default function ArtistDetailView() {
  const { state: lib, dispatch } = useLibrary()
  // A full live concert is its OWN thing, not an album of the artist — exclude
  // its tracks from this artist's album grouping; it shows once, as its
  // poster on the Live wall below (and in Live Concerts).
  const regularTracks = useRegularLibraryTracks(lib.tracks)
  const { dispatch: pbDispatch } = usePlayback()
  const { playTrack } = useAudio()
  const elsewhere = usePlaysElsewhere()
  const playsOf = useCallback((t: Track) => playsEverywhere(t, elsewhere), [elsewhere])
  const [albumCtx, setAlbumCtx] = useState<{ x: number; y: number; name: string; tracks: Track[] } | null>(null)
  const playQueue = useCallback((q: Track[]) => { if (q.length) playTrack(q[0], q, 0, undefined, true) }, [playTrack])
  const playAlbumInOrder = useCallback((albumTracks: Track[]) => {
    const q = sortAlbumTracks(albumTracks)
    if (q.length) playTrack(q[0], q, 0, undefined, true, true)
  }, [playTrack])
  // V7: the Albums view's own album menu (utils/libraryMenus.ts) — this page
  // had its own shorter copy (no Live Concert Mode, Island Albums, Share, Go to).
  const albumCtxItems = useCallback((_name: string, albumTracks: Track[]): MenuEntry[] => {
    const album = groupTracksIntoAlbums(albumTracks)[0]
    return album ? albumMenuEntries({ album, library: lib.tracks, playlists: lib.playlists, playTrack, libDispatch: dispatch, pbDispatch }) : []
  }, [lib.tracks, lib.playlists, playTrack, dispatch, pbDispatch])
  const artist = lib.activeArtist || ''

  // Contextual back navigation. Artist detail is reachable from Artists,
  // the Bandcamp Store, and Search — mirror AlbumDetailView so "back"
  // returns to wherever the user came from instead of always Artists.
  const { canGoBack, goBack: navBack } = useNavigation()
  const navBackLabel = useBackLabel()
  const artistReturnView = lib.artistDetailReturnView || 'artists'
  // The label names where the click lands: history when there is history
  // (useBackLabel — the one naming every back pill shares), else the stored
  // return view — the same two branches as goBack below.
  const backLabel = (canGoBack && navBackLabel) || albumDetailBackLabel(artistReturnView)
  // Prefer real history (matches the titlebar ‹ and ⌘[); fall back to the
  // stored return view only when there's nothing to go back to.
  const goBack = useCallback(() => {
    if (canGoBack) navBack()
    else dispatch({ type: 'SET_VIEW', view: artistReturnView })
  }, [canGoBack, navBack, dispatch, artistReturnView])

  // `.artist-detail` is itself the scroll container. Its scrollTop is kept
  // per artist so opening an album and coming Back lands where Jake left off.
  // Only Back / Forward restore it: a click on an artist opens at the top
  // (2026-11-10 — it used to land wherever that artist was last left).
  const scrollRef = useRef<HTMLDivElement>(null)
  const arrival = useNavArrivalKind()
  useScrollPersistence(`artist-detail:${artist}`, scrollRef, arrival)

  const aliasVersion = useSyncExternalStore(subscribeAliases, getAliasVersion)
  const lookupName = useMemo(() => canonicalArtist(artist), [artist, aliasVersion])

  // Declared live concerts of this artist (2026-10-18, Jake on the Geese
  // page: "needs to be displayed via poster presentation"). A concert's
  // tracks are projected out of regularTracks, so it never groups as an
  // album; the Live section shows it once, as its poster.
  const liveSnap = useSyncExternalStore(subscribeLiveSets, getLiveSetsSnapshot)
  // The library by artist, built once per library in idle time
  // (artistLibraryIndex.ts) — not by walking every track on each visit.
  const libIndex = useMemo(() => artistLibraryIndex(lib.tracks), [lib.tracks, aliasVersion])
  const trackById = libIndex.trackById
  const artistConcerts = useMemo(() => {
    if (!artist) return []
    const canonicalActive = canonicalArtist(artist)
    return declaredConcerts(liveSnap.sets, (id) => trackById.get(id))
      .filter((c) => isSameArtist(c.band, canonicalActive))
  }, [liveSnap, trackById, artist, aliasVersion])
  // Every track a concert owns — promoted songs included — so a show the
  // user reimported song-by-song is still ONE tile (its concert poster).
  const concertIds = useMemo(
    () => concertTrackIds(liveSnap.sets, (id) => trackById.has(id)),
    [liveSnap, trackById],
  )
  const mergedConcertIds = useMemo(() => new Set(Object.values(liveSnap.sets).map((e) => e.mergedTrackId)), [liveSnap])

  // Every track of this artist, concerts included — for the header's song
  // and play counts (a concert's songs are songs; its merged file is not).
  const artistAllTracks = useMemo(() => {
    if (!artist) return [] as Track[]
    return tracksOfArtist(lib.tracks, canonicalArtist(artist))
  }, [lib.tracks, artist, aliasVersion])

  // 4.5.0-45: Persona-aware aggregation. Match on either `artist` exact
  // OR contributingArtists.includes — canonicalize so "Paul McCartney
  // & Wings" tracks land on the "Paul McCartney" page — then SPLIT by
  // the raw tag so each persona keeps its own discography.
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
      const albums = Array.from(albumMap.values()).sort((x, y) => (Number(y.year) || 0) - (Number(x.year) || 0))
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
    // The persona matching the canonical name first (the "main" identity),
    // then the rest by earliest year so the timeline reads chronologically.
    out.sort((a, b) => {
      const aCanonical = isSameArtist(a.name, canonicalActive) && a.name.toLowerCase() === canonicalActive.toLowerCase()
      const bCanonical = isSameArtist(b.name, canonicalActive) && b.name.toLowerCase() === canonicalActive.toLowerCase()
      if (aCanonical && !bCanonical) return -1
      if (bCanonical && !aCanonical) return 1
      const aMin = a.albums.reduce((m, g) => Math.min(m, Number(g.year) || Infinity), Infinity)
      const bMin = b.albums.reduce((m, g) => Math.min(m, Number(g.year) || Infinity), Infinity)
      return aMin - bMin
    })
    // An artist whose only music here is a declared concert still gets a
    // chapter, so the concert's poster has somewhere to sit.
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

  // What each album IS. Stored answers re-read on every visit (the
  // MusicBrainz pass lands them over time); facts span the WHOLE library so
  // the fallback matches what main would store for the same album.
  const storedKinds = useSyncExternalStore(subscribeReleaseKinds, getReleaseKindsSnapshot)
  useEffect(() => { void refreshReleaseKinds() }, [artist])
  const albumFacts = useMemo(() => libraryAlbumFacts(lib.tracks, foldName), [lib.tracks])
  const kindOfAlbum = useCallback(
    (g: AlbumGroup): ReleaseKind => releaseKindForRows(g.tracks, storedKinds, albumFacts, foldName),
    [storedKinds, albumFacts],
  )

  // Each persona's chapter: its owned releases sorted into the page's rows
  // (newest first within a row), and its Live wall — declared concerts +
  // live albums, one poster per show (promoted concert songs fold into it).
  const chapters = useMemo(() => personas.map((persona) => {
    const shownAlbums = withoutConcertTracks(persona.albums, concertIds)
    const sections = withLiveWall(
      groupByReleaseKind(shownAlbums, a => kindOfAlbum(a)),
      concertsForPersona.get(persona.name) ?? [],
    )
    const rows: Record<RowKey, AlbumGroup[]> = { album: [], eps: [], compilation: [] }
    let wall: WallTile[] = []
    for (const s of sections) {
      if (s.wall) { wall = s.wall.map((t) => ({ ...t, persona: persona.name })); continue }
      const row = (Object.keys(ROW_KINDS) as RowKey[]).find((r) => ROW_KINDS[r].includes(s.kind))
      if (row) rows[row].push(...s.items)
    }
    for (const r of Object.keys(rows) as RowKey[]) rows[r].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0))
    return { persona, shownAlbums, rows, wall }
  }), [personas, concertIds, kindOfAlbum, concertsForPersona])

  const wallTiles = useMemo(() => chapters.flatMap((c) => c.wall).sort((a, b) => (b.when - a.when) || 0), [chapters])
  const ownedReleases = useMemo(() => chapters.flatMap((c) => c.shownAlbums), [chapters])

  // ── header stats ──
  const songCount = useMemo(() => artistAllTracks.filter((t) => !mergedConcertIds.has(t.id)).length, [artistAllTracks, mergedConcertIds])
  const totalPlays = useMemo(() => artistAllTracks.reduce((s, t) => s + playsOf(t), 0), [artistAllTracks, playsOf])
  const releaseCount = ownedReleases.filter((g) => kindOfAlbum(g) !== 'live').length + wallTiles.length

  // ── "Your <Artist>" ──
  const top = useMemo(() => topSongs(ownedReleases.flatMap((g) => g.tracks), playsOf, 5), [ownedReleases, playsOf])
  const record = useMemo(() => mostPlayedRecord(ownedReleases, playsOf), [ownedReleases, playsOf])
  const recordPersona = useMemo(() => {
    if (!record) return ''
    return chapters.find((c) => c.shownAlbums.includes(record.group))?.persona.name ?? artist
  }, [record, chapters, artist])

  // Artwork lookup for covers. Routes through lookupArtwork so the cover
  // sticks when album/artist strings drift ("(Remastered)", "feat.",
  // diacritics); a miss fires the server-side resolver (deduped per pair).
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

  // ── profile (homemini) + the fallback bio ──
  // The cached profile is in memory from boot (artistProfileStore), so it is
  // on the page's FIRST frame; the refresh lands behind it. With no profile
  // (404, or homemini away and nothing cached) the page shows the validated
  // Wikipedia summary it always had, and no members.
  const { state: latestProfileState, cacheRead, settled: profileSettled, replace: replaceProfile } = useArtistProfile(lookupName)
  // What was painted stays painted for this visit (artistPageModel.ts
  // shownProfileState): photos of the same profile fill their reserved tiles
  // as they land, but a profile whose TEXT changed while the page is open —
  // or one arriving after a bio is already on the page — waits for the next
  // visit. Nothing moves under the reader.
  const textPaintedRef = useRef(false)
  const [shownProfile, setShownProfile] = useState(latestProfileState)
  const profileState = shownProfileState(shownProfile, latestProfileState, {
    textPainted: textPaintedRef.current,
    scrolled: (scrollRef.current?.scrollTop ?? 0) > 40,
  })
  if (profileState !== shownProfile) setShownProfile(profileState)
  const profile = profileState.profile
  // Jake's own member photo is his action on this page: it shows at once.
  const onMemberPhotoSet = useCallback((st: typeof latestProfileState) => { replaceProfile(st); setShownProfile(st) }, [replaceProfile])

  // The fallback bio is fetched alongside homemini's answer but shown only
  // when a profile is not about to replace it (bioPlan): one bio is never
  // painted and then swapped for another.
  const [wikiEntry, setWikiEntry] = useState<{ name: string; extract: string | null; pageUrl: string | null } | null>(() => {
    const before = kept(wikiMemo, lookupName, Date.now())
    return before ? { name: lookupName, ...before } : null
  })
  const [wikiShownBefore] = useState(() => wikiEntry !== null)
  const [graceOver, setGraceOver] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setGraceOver(true), WIKI_GRACE_MS)
    return () => clearTimeout(t)
  }, [lookupName])
  const wiki = wikiEntry && wikiEntry.name === lookupName ? wikiEntry : null
  const bio = bioPlan({ hasProfile: !!profile, cacheRead, source: profileState.source, settled: profileSettled, graceOver, wikiShownBefore })
  const wantWiki = !!lookupName && bio.fetchWiki
  const shownWiki = bio.showWiki ? wiki : null
  const wikiLoading = wantWiki && !shownWiki
  useEffect(() => {
    if (!wantWiki || kept(wikiMemo, lookupName, Date.now())) return
    let cancelled = false
    const name = lookupName
    navDxTimed('wiki', window.electronAPI.getArtistWiki(name), () => 'main').then(r => {
      keep(wikiMemo, name, { extract: r.extract, pageUrl: r.pageUrl }, r.extract ? KEEP_WIKI_MS : KEEP_WIKI_NONE_MS, Date.now())
      if (!cancelled) setWikiEntry({ name, extract: r.extract, pageUrl: r.pageUrl })
    }).catch((err: unknown) => {
      console.warn('[artist-detail] wiki fallback failed:', err instanceof Error ? err.message : err)
      if (!cancelled) setWikiEntry({ name, extract: null, pageUrl: null })
    })
    return () => { cancelled = true }
  }, [wantWiki, lookupName])
  // Only real text counts: "No biography found" is not something a profile must wait behind.
  useEffect(() => { if (profile?.bio || shownWiki?.extract) textPaintedRef.current = true })

  // Artist photo via the existing per-artist photo IPC (Deezer, identity-
  // confirmed). Canonicalized so an alias-merged row still pulls the photo.
  // What is already known (a grid looked it up this session, or the file was
  // on disk at boot) is on the first frame; the ask below runs behind it.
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
  const recordHash = record ? findArtHash(recordPersona, record.group.name) : undefined
  // No photo of the artist: the most played record's cover (else the newest
  // record's) fills the band-photo slot, so the header never has dead space.
  const fallbackHash = recordHash ?? (() => {
    for (const ch of chapters) for (const r of ['album', 'eps', 'compilation'] as RowKey[]) for (const g of ch.rows[r]) {
      const h = findArtHash(ch.persona.name, g.name)
      if (h) return h
    }
    return undefined
  })()
  // The header's picture, decided from what is known NOW (artistPageModel.ts
  // headerPick; the kinds are common/artist-page.ts headerPhotoChoice, twinned
  // with the phone): a credited header photo from the profile wins once it is
  // saved on this Mac — from the first frame when the profile is cached; its
  // credit rides only as the image's hover title, never printed (Jake: no
  // footnotes). With heroNeedsPhoto the app's artist image shows the wrong
  // line-up, so the record cover takes the slot; otherwise the artist image.
  // With no photo known to be on this Mac the record cover is there from the
  // first frame — the header never sits blank on a lookup (offline it takes
  // 8 s to give up). A later, better picture cross-fades in inside the same
  // box (HeroPhoto).
  //
  // 2026-12-04: a credited photo not on this Mac yet is waited for in ink for
  // HERO_WAIT_MS (main fetches it the moment the page opens), and the picture
  // the header has SHOWN stays for the visit unless it is wrong or broken
  // (holdHeader) — a first visit shows one picture, not one and then another.
  // Coming Back opens on the picture that was showing (heroMemo).
  const heroKey = lookupName.trim().toLowerCase()
  const [brokenHero, setBrokenHero] = useState<string | null>(null)
  const [failedHero, setFailedHero] = useState<ReadonlySet<string>>(() => new Set())
  const [heroWaitOver, setHeroWaitOver] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setHeroWaitOver(true), HERO_WAIT_MS)
    return () => clearTimeout(t)
  }, [lookupName])
  const [shownHero, setShownHero] = useState<{ pick: HeaderPick; signature: string | null } | null>(() => (arrival !== 'arrive' ? heroMemo.get(heroKey) ?? null : null))
  const coverSrc = fallbackHash ? albumArtUrl(fallbackHash) : null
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

  // Related-artists graph (associate, not merge): this artist's band(s),
  // bandmates, side projects + key collaborators. The ones you OWN are
  // clickable; the rest show as connections you don't have yet.
  // ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/RelatedArtists.swift (the
  // chips, relationLabel, the owned match), last on the phone's page too. The
  // list itself is homemini's, the same one the phone shows (main/related-artists.ts).
  const [related, setRelated] = useState<RelatedArtist[]>(() => relatedArtistsCache[lookupName] || [])
  const [relatedLoading, setRelatedLoading] = useState(false)
  const ownedArtistKeys = libIndex.ownedArtistKeys
  useEffect(() => {
    if (!lookupName) { setRelated([]); return }
    if (relatedArtistsCache[lookupName]) { setRelated(relatedArtistsCache[lookupName]); navDxSource('related', 0, 'memory'); return }
    let cancelled = false
    setRelated([])
    setRelatedLoading(true)
    const asked = window.electronAPI.getRelatedArtists?.(lookupName)
    if (!asked) { setRelatedLoading(false); return }
    navDxTimed('related', asked, (r) => r?.source ?? 'none').then((r) => {
      if (cancelled) return
      const list = (r?.ok && r.related) ? r.related : []
      // Only homemini's list is kept for the session: a local fallback (homemini
      // away) is shown but not remembered, so the next visit asks homemini again.
      if (r?.source !== 'local') relatedArtistsCache[lookupName] = list
      setRelated(list)
    }).catch((err: unknown) => { console.warn('[artist-detail] related artists failed:', err instanceof Error ? err.message : err) })
      .finally(() => { if (!cancelled) setRelatedLoading(false) })
    return () => { cancelled = true }
  }, [lookupName])
  // The owned related artists are where a click goes next (2026-12-04: three of the MacBook's
  // last nine artist visits were Related chips): their credited header photos are fetched a
  // second after the list shows, so the next page opens on its right picture.
  useEffect(() => {
    if (related.length === 0) return
    const names = related.map((r) => canonicalArtist(r.name)).filter((n) => ownedArtistKeys.has(artistIdentityKey(n))).slice(0, 6)
    if (names.length === 0) return
    const t = setTimeout(() => {
      window.electronAPI.artistProfilePrefetch?.(names)?.catch((err: unknown) => console.warn('[artist-detail] prefetch failed:', err instanceof Error ? err.message : err))
    }, 1000)
    return () => clearTimeout(t)
  }, [related, ownedArtistKeys])

  // 4.5: full discography from MusicBrainz (release groups + tracklists),
  // per persona, cached 7 days in main. Since 10/20 (V3 #215) main refuses a
  // namesake's catalogue, so a reply here means the identity is confirmed;
  // what's drawn from it is "More from <Artist>" — the releases NOT owned.
  // An answer main gave earlier this session is on the first frame (discoMemo).
  const personaNames = useMemo(() => personas.map(p => p.name).join('|'), [personas])
  const [discoByPersona, setDiscoByPersona] = useState<Map<string, DiscographyAlbum[] | 'loading' | 'empty'>>(
    () => new Map(personas.map(p => [p.name, kept(discoMemo, p.name, Date.now()) ?? ('loading' as const)])))
  useEffect(() => {
    if (personas.length === 0) { setDiscoByPersona(new Map()); return }
    let cancelled = false
    const need = personas.filter(p => !kept(discoMemo, p.name, Date.now()))
    setDiscoByPersona(new Map(personas.map(p => [p.name, kept(discoMemo, p.name, Date.now()) ?? ('loading' as const)])))
    if (need.length === 0) { navDxSource('discography', 0, 'memory'); return }
    const began = performance.now()
    Promise.all(need.map(async p => {
      try {
        const r = await window.electronAPI.getArtistDiscography?.(p.name)
        const got = (r?.ok && r.albums?.length) ? r.albums : 'empty' as const
        // Only a real answer is remembered: "unavailable" is asked again next visit (main holds it an hour).
        if (r?.ok) keep(discoMemo, p.name, got, r.incomplete ? KEEP_DISCO_INCOMPLETE_MS : KEEP_DISCO_MS, Date.now())
        return [p.name, got] as const
      } catch {
        return [p.name, 'empty' as const] as const
      }
    })).then(results => {
      navDxSource('discography', performance.now() - began, 'main')
      if (cancelled) return
      setDiscoByPersona((prev) => { const next = new Map(prev); for (const [n, v] of results) next.set(n, v); return next })
    })
    return () => { cancelled = true }
    // personaNames captures the identity of the set without re-running
    // when an internal album array reference shuffles.
  }, [personaNames]) // eslint-disable-line react-hooks/exhaustive-deps

  // Normalized title → this artist's library track, so a "More from" release
  // can say which of its songs Jake already has (and play them).
  const ownedByTitle = useMemo(() => {
    const m = new Map<string, Track>()
    for (const t of artistAllTracks) if (!mergedConcertIds.has(t.id)) m.set(normTitle(t.title || ''), t)
    return m
  }, [artistAllTracks, mergedConcertIds])
  const ownedTrack = useCallback((title: string) => ownedByTitle.get(normTitle(title)), [ownedByTitle])

  const moreFrom = useCallback((persona: Persona, rowsOwned: AlbumGroup[]): MoreFromRelease[] => {
    const disco = discoByPersona.get(persona.name)
    if (!disco || disco === 'loading' || disco === 'empty') return []
    // Your library is ground truth: an MB release with an owned album's title
    // is that album; an unowned MB "album" that just repackages songs you own
    // (the US Capitol Beatles comps) drops out. The rest is discovery. Jake's
    // hidden releases, the release gate and the plain-edition tracklists are
    // main's job (main/artist-discography.ts + common/release-gate.ts).
    const ownedTitles = new Set(persona.albums.map((a) => normTitle(a.name)))
    for (const g of rowsOwned) ownedTitles.add(normTitle(g.name))
    const ownedSongs = new Set<string>()
    for (const a of persona.albums) for (const t of a.tracks) ownedSongs.add(normTitle(t.title || ''))
    return disco
      .filter((album) => {
        if (ownedTitles.has(normTitle(album.title))) return false
        const titles = album.tracks.map(t => normTitle(t.title)).filter(Boolean)
        const have = titles.filter(t => ownedSongs.has(t)).length
        if (titles.length >= 4 && have / titles.length > 0.5) return false
        // An EP whose every song is already here (Geese's 2018 "EP" = three
        // A Beautiful Memory songs) is no more music.
        if (titles.length > 0 && have === titles.length) return false
        return true
      })
      .map((album) => ({
        title: album.title,
        year: album.year,
        tracks: album.tracks,
        kind: classifyRelease({ album: album.title, albumArtist: persona.name, declaredTrackCount: album.tracks.length, mb: album.mb ?? null }).kind,
      }))
      .sort((a, b) => releaseKindRank(a.kind) - releaseKindRank(b.kind) || (b.year || '').localeCompare(a.year || ''))
  }, [discoByPersona])

  // ── the Discography filter ──
  const [filter, setFilter] = useState<DiscoFilter>('all')
  useEffect(() => { setFilter('all') }, [artist])
  const counts = useMemo(() => {
    const c: Record<DiscoFilter, number> = { all: 0, album: 0, eps: 0, compilation: 0, live: wallTiles.length }
    for (const ch of chapters) for (const r of Object.keys(ch.rows) as RowKey[]) c[r] += ch.rows[r].length
    return c
  }, [chapters, wallTiles])
  const segments = (['album', 'eps', 'live', 'compilation'] as const).filter((k) => counts[k] > 0)

  // Play = the page in order (each row newest first, each record in running
  // order); Shuffle = every song of the artist.
  const pageQueue = useMemo(() => {
    const q: Track[] = []
    for (const ch of chapters) for (const r of ['album', 'eps', 'compilation'] as RowKey[]) for (const g of ch.rows[r]) q.push(...sortAlbumTracks(g.tracks))
    return q.length ? q : ownedReleases.flatMap((g) => sortAlbumTracks(g.tracks))
  }, [chapters, ownedReleases])

  // Quiet placeholders only when a lookup runs past 400 ms (a cache hit never flashes).
  const aboutPending = !profile && (!cacheRead || wikiLoading)
  // A bio that was not there on the first frame lands in room that was held
  // for it from the start, and the room stays for the visit: what is under
  // About does not jump down when the text arrives, or back up if it is short.
  // A bio taller than that room is cut at its edge with "More" (Jake's click
  // opens it), so nothing under About moves on its own. A cached bio — every
  // later visit — is on the first frame and is never held or cut.
  const [aboutReserved] = useState(aboutPending)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [aboutOverflows, setAboutOverflows] = useState(false)
  const aboutRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const el = aboutRef.current
    if (!el || !aboutReserved || aboutOpen) return
    const over = el.scrollHeight > el.clientHeight + 1
    if (over !== aboutOverflows) setAboutOverflows(over)
  })
  // Past the bio's own grace: "Looking up…" must never be the text that the bio then replaces.
  const aboutLoadingShown = useDelayedFlag(aboutPending, WIKI_GRACE_MS + 400)
  const relatedLoadingShown = useDelayedFlag(relatedLoading)

  if (!artist) {
    return (
      <div className="artist-detail">
        <BackButton label={backLabel} onClick={goBack} className="artist-detail-back" />
        <div className="artist-detail-empty">No artist selected.</div>
      </div>
    )
  }

  const isMulti = personas.length > 1
  const members = profile?.members
  const bioParas = (text: string) => text.split(/\n{2,}|\n/).map((s) => s.trim()).filter(Boolean)
  const openExternal = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    window.electronAPI.openExternalUrl(url).catch((err: unknown) => console.warn('[artist-detail] open link failed:', err))
  }
  const libraryHas = (name: string) => ownedArtistKeys.has(artistIdentityKey(canonicalArtist(name)))
  const openArtist = (name: string) => dispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: canonicalArtist(name) })
  const showRow = (r: RowKey) => filter === 'all' || filter === r
  const recordKind = record ? kindOfAlbum(record.group) : 'album'
  const recordLength = record ? record.group.tracks.reduce((s, t) => s + (Number(t.duration) || 0), 0) : 0
  const recordSince = record ? earliestAdded(record.group.tracks) : null

  const cover = (personaName: string, g: AlbumGroup, kind: ReleaseKind, showKind: boolean) => {
    const hash = findArtHash(personaName, g.name)
    // Kind · year only ("2025", "EP · 2023"). Jake, 10/20: "i also dont need
    // to see the amount of plays next to each album" — plays live in the
    // header, the Your <Artist> table and the Most played record card.
    const meta = albumTileMeta(showKind ? RELEASE_KIND_SINGULAR[kind] : '', g.year)
    // V7 (components/Card.tsx): click opens, the hover ▶ plays, right-click is
    // the album menu, drag carries it in running order.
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
        art={hash ? <AlbumArtImage hash={hash} alt={`${g.name} cover`} size={480} /> : <span className="ad-cover-blank" aria-hidden="true" />}
      >
        <span className="ad-cover-title">{g.name}</span>
        {meta && <span className="ad-cover-meta">{meta}</span>}
      </Card>
    )
  }

  return (
    <div className="artist-detail" ref={scrollRef}>
      <ScrollTopButton targetRef={scrollRef} />
      <BackButton label={backLabel} onClick={goBack} className="artist-detail-back" />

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
        <div className="ad-hero-text">
          <div className="ad-eyebrow ad-eyebrow--hero ad-rise ad-d1">{heroEyebrow(profile?.origin)}</div>
          <h1 className={`ad-name ad-name--${heroNameSize(artist)} ad-rise ad-d2`}>{artist}</h1>
          {profile?.oneLiner && <p className="ad-oneliner ad-rise ad-d3">{profile.oneLiner}</p>}
          <div className="ad-stats ad-rise ad-d4">
            <div className="ad-stat"><span className="ad-stat-num">{songCount.toLocaleString('en-US')}</span><span className="ad-stat-label">{songCount === 1 ? 'Song' : 'Songs'}</span></div>
            <div className="ad-stat"><span className="ad-stat-num">{releaseCount.toLocaleString('en-US')}</span><span className="ad-stat-label">{releaseCount === 1 ? 'Release' : 'Releases'}</span></div>
            <div className="ad-stat"><span className="ad-stat-num">{totalPlays.toLocaleString('en-US')}</span><span className="ad-stat-label">{totalPlays === 1 ? 'Play' : 'Plays'}</span></div>
          </div>
          <div className="ad-hero-actions ad-rise ad-d5">
            <PlayButton className="ad-btn ad-btn--play" name={artist} onPlay={() => playQueue(pageQueue)} disabled={pageQueue.length === 0} />
            <button type="button" className="ad-btn ad-btn--ghost" onClick={() => playQueue(shuffled(ownedReleases.flatMap((g) => g.tracks)))} disabled={pageQueue.length === 0}><ShuffleGlyph />Shuffle</button>
          </div>
        </div>
      </header>

      <div className="ad-sheet">
        {/* About — directly under the header, facts beside it. */}
        <section ref={aboutRef} className={`ad-about ad-rise ad-d4${aboutReserved && !aboutOpen ? ' is-reserved' : ''}`}>
          <div className="ad-about-main">
            <h2 className="ad-h2">About</h2>
            {profile?.bio ? (
              <>
                {profile.bio.lede && <p className="ad-lede">{profile.bio.lede}</p>}
                {bioParas(profile.bio.body).map((p, i) => <p key={i} className="ad-body">{p}</p>)}
              </>
            ) : profile ? (
              profile.facts.length === 0 && <p className="ad-body ad-body--quiet">No biography yet.</p>
            ) : aboutLoadingShown ? (
              <p className="ad-body ad-body--quiet">Looking up {artist}…</p>
            ) : shownWiki?.extract ? (
              bioParas(shownWiki.extract).map((p, i) => <p key={i} className="ad-body">{p}</p>)
            ) : shownWiki ? (
              // Better empty than wrong: no validated page → no bio, and a way to look.
              <p className="ad-body ad-body--quiet">
                No biography found for {artist}. Search{' '}
                <a href="#" onClick={openExternal(`https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(artist + ' musician')}`)}>Wikipedia</a>
                {' '}or{' '}
                <a href="#" onClick={openExternal(`https://musicbrainz.org/search?type=artist&query=${encodeURIComponent(artist)}`)}>MusicBrainz</a>.
              </p>
            ) : null}
          </div>
          {profile && profile.facts.length > 0 && (
            <dl className="ad-facts">
              {profile.facts.map((f) => (
                <Fragment key={f.label}>
                  <dt>{f.label}</dt>
                  <dd>{f.url ? <a href={f.url} onClick={openExternal(f.url)}>{f.value}</a> : f.value}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          {aboutReserved && !aboutOpen && aboutOverflows && (
            <button type="button" className="ad-about-more" onClick={() => setAboutOpen(true)}>More</button>
          )}
        </section>

        {/* Your <Artist> — the top songs once, the record beside them (never the same songs twice). */}
        {top.length > 0 && (
          <section className="ad-yours ad-rise ad-d5">
            <div className="ad-yours-songs">
              <h2 className="ad-h2 ad-h2--spaced">Your {artist}</h2>
              <div className="ad-table" role="table" aria-label={`Your most played ${artist} songs`}>
                <div className="ad-table-head" role="row">
                  <span role="columnheader" className="ad-num">#</span><span role="columnheader">Name</span><span role="columnheader">Album</span><span role="columnheader" className="ad-num">Time</span><span role="columnheader">Plays</span>
                </div>
                {top.map((s, i) => {
                  const persona = chapters.find((c) => c.shownAlbums.some((g) => g.tracks.includes(s.track)))?.persona.name ?? artist
                  const hash = findArtHash(persona, s.track.album || '')
                  return (
                    <div
                      key={s.track.id}
                      role="row"
                      className={`ad-table-row${i % 2 ? ' is-alt' : ''}`}
                      tabIndex={0}
                      // V7: a song list plays like the song table — double-click
                      // or Enter (common/card-rules.ts songRowAction); a single
                      // click no longer plays.
                      onDoubleClick={() => playQueue([s.track, ...top.filter((x) => x !== s).map((x) => x.track)])}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); playQueue([s.track, ...top.filter((x) => x !== s).map((x) => x.track)]) } }}
                      title={`Double-click to play ${s.track.title}`}
                    >
                      <span role="cell" className="ad-num ad-rank">{i + 1}</span>
                      <span role="cell" className="ad-song">
                        {hash ? <AlbumArtImage hash={hash} alt="" className="ad-song-art" size={80} /> : <span className="ad-song-art ad-cover-blank" />}
                        <span className="ad-song-title">{s.track.title}</span>
                      </span>
                      <span role="cell" className="ad-song-album">{s.track.album}</span>
                      <span role="cell" className="ad-num ad-song-time">{clock(s.track.duration)}</span>
                      <span role="cell" className="ad-plays">
                        <span className="ad-bar"><span style={{ width: `${Math.round(s.bar * 100)}%` }} /></span>
                        <span className="ad-plays-n">{s.plays}</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
            {record && (
              <div className="ad-yours-record">
                <h2 className="ad-h2 ad-h2--spaced">Most Played Record</h2>
                <div className="ad-record ad-lift">
                  <button type="button" className="ad-record-art" onClick={() => openAlbum(recordPersona, record.group.name)} title={`Open ${record.group.name}`}>
                    {recordHash ? <AlbumArtImage hash={recordHash} alt={`${record.group.name} cover`} size={480} /> : <span className="ad-cover-blank" />}
                  </button>
                  <div className="ad-record-info">
                    <div className="ad-record-head">
                      <span className="ad-eyebrow">{RELEASE_KIND_SINGULAR[recordKind]}{record.group.year ? ` · ${record.group.year}` : ''}</span>
                      <button type="button" className="ad-record-title" onClick={() => openAlbum(recordPersona, record.group.name)}>{record.group.name}</button>
                      <span className="ad-record-sub">{plural(record.group.tracks.length, 'song')} · {lengthLabel(recordLength)}</span>
                    </div>
                    <div className="ad-record-plays">
                      <div className="ad-record-count"><span className="ad-record-n">{record.plays.toLocaleString('en-US')}</span><span>of your {totalPlays.toLocaleString('en-US')} {artist} plays</span></div>
                      <div className="ad-bar ad-bar--wide"><span style={{ width: `${Math.round((record.plays / Math.max(1, totalPlays)) * 100)}%` }} /></div>
                      {recordSince != null && <span className="ad-record-since">In your library since {dayMonthYear(recordSince)}</span>}
                    </div>
                    <PlayButton className="ad-btn ad-btn--play ad-btn--small" name={record.group.name} onPlay={() => playAlbumInOrder(record.group.tracks)} />
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Members — real people, clear faces; Jake's own pick always wins. */}
        {members && members.people.length > 0 && (
          <section className="ad-members ad-rise ad-d6">
            <h2 className="ad-h2">{members.mode === 'classic' ? 'Classic lineup' : 'Members'}{members.mode === 'classic' && members.era && <span className="ad-h2-note">{members.era}</span>}</h2>
            <div className={`ad-member-grid ad-member-grid--${Math.min(6, Math.max(4, members.people.length))}`}>
              {members.people.map((m) => (
                <MemberTile
                  key={m.name}
                  artist={lookupName}
                  member={m}
                  photoSlug={m.photo ? profileState.photos[m.photo.url] : undefined}
                  needsPhoto={!!m.needsPhoto && !(m.photo && profileState.photos[m.photo.url])}
                  soloArtist={m.libraryArtist && libraryHas(m.libraryArtist) && artistIdentityKey(canonicalArtist(m.libraryArtist)) !== artistIdentityKey(lookupName) ? m.libraryArtist : undefined}
                  onOpenSolo={openArtist}
                  onPhotoSet={onMemberPhotoSet}
                />
              ))}
            </div>
          </section>
        )}

        {/* Discography — one row per kind, newest first; kinds from release-kinds. */}
        {(counts.album + counts.eps + counts.compilation > 0 || [...discoByPersona.values()].some((v) => Array.isArray(v))) && (
          <section className="ad-disco ad-rise ad-d6">
            <div className="ad-disco-head">
              <h2 className="ad-h2">Discography</h2>
              {segments.length > 1 && (
                <nav className="ad-seg" aria-label="Release types">
                  <button type="button" className={filter === 'all' ? 'is-on' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
                  {segments.map((k) => (
                    <button key={k} type="button" className={filter === k ? 'is-on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                      {k === 'live' ? RELEASE_KIND_LABEL['live'] : ROW_LABEL[k]} {counts[k]}
                    </button>
                  ))}
                </nav>
              )}
            </div>
            {chapters.map(({ persona, rows }) => {
              const more = moreFrom(persona, [...rows.album, ...rows.eps, ...rows.compilation])
              return (
                <div key={persona.name} className="ad-chapter">
                  {isMulti && (
                    <div className="ad-chapter-head">
                      <span className="ad-chapter-name">{persona.name}</span>
                      {persona.yearRange && <span className="ad-chapter-years">{persona.yearRange}</span>}
                    </div>
                  )}
                  {(['album', 'eps', 'compilation'] as RowKey[]).filter((r) => rows[r].length > 0 && showRow(r)).map((r) => (
                    <Fragment key={r}>
                      <div className="ad-row-label">{ROW_LABEL[r]}</div>
                      <div className="ad-cover-grid">
                        {rows[r].map((g) => { const k = kindOfAlbum(g); return cover(persona.name, g, k, r === 'eps') })}
                      </div>
                    </Fragment>
                  ))}
                  {/* No "looking up" line while MusicBrainz is asked (2026-11-10): it
                      appeared under the covers 400 ms in, pushed Live and Related
                      down, and was then replaced by the list — two moves where the
                      list arriving is one. */}
                  {filter === 'all' && more.length > 0 && (
                    <MoreFromList artist={persona.name} releases={more} ownedTrack={ownedTrack} onPlay={(t) => playQueue([t])} />
                  )}
                </div>
              )
            })}
          </section>
        )}

        {/* Live — every full live set as its poster, whole and uncropped. */}
        {wallTiles.length > 0 && (filter === 'all' || filter === 'live') && (
          <section className="ad-live ad-rise ad-d6">
            <h2 className="ad-h2">{RELEASE_KIND_LABEL['live']}</h2>
            <div className="ad-live-wall">
              {wallTiles.map(tile => tile.type === 'concert' ? (
                <ConcertPosterTile
                  key={tile.key}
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
              ) : (
                <ConcertPosterTile
                  key={tile.key}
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
              ))}
            </div>
          </section>
        )}

        {/* Related artists — at the very bottom, so the page leads with the artist's own music. */}
        {(related.length > 0 || relatedLoadingShown) && (
          <section className="ad-related">
            <h2 className="ad-h2">Related Artists</h2>
            {relatedLoadingShown && related.length === 0 ? (
              <p className="ad-body ad-body--quiet">Finding connections…</p>
            ) : (
              <div className="ad-related-row">
                {related.map((r) => {
                  const owned = libraryHas(r.name)
                  return (
                    <button
                      key={r.name}
                      type="button"
                      className={`ad-related-chip ${owned ? 'is-owned' : 'is-unowned'}`}
                      onClick={() => { if (owned) openArtist(r.name) }}
                      disabled={!owned}
                      title={owned ? `Go to ${r.name}` : `${r.name} — not in your library yet`}
                    >
                      <span className="ad-related-name">{r.name}</span>
                      <span className="ad-related-rel">{relationLabel(r.relation)}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </div>
      {albumCtx && (
        <ContextMenu x={albumCtx.x} y={albumCtx.y} items={albumCtxItems(albumCtx.name, albumCtx.tracks)} onClose={() => setAlbumCtx(null)} />
      )}
    </div>
  )
}
