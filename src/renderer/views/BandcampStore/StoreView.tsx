import { useEffect, useMemo, useState } from 'react'
import { foldAccents } from '../../../common/fold-text'
import { useLibrary } from '../../context/LibraryContext'
import { useEmbeddedStore, StoreNavButtons, type EmbeddedStoreApi } from '../EmbeddedStore/useEmbeddedStore'
import './store-header.css'

// v4 Bandcamp Store: the real site in the embedded window
// (../EmbeddedStore/useEmbeddedStore.tsx, main/store-window.ts; Qobuz uses
// the same one). Its own sidebar row under STORE since 2026-12-13.
//
// 4.5: a thin "Library status" strip sits above the embedded view. As
// the user browses, main parses each navigation URL into {artistSlug,
// albumSlug} and ships it over IPC; this strip computes how many of
// the visible artist/album tracks are already in the library and shows
// a one-line ownership status with a click target into the matching
// ArtistDetailView. Goal: stop the user from buying duplicates and
// surface "complete the album" opportunities at the moment of choice.

interface StoreContext {
  url: string
  artistSlug: string | null
  albumSlug: string | null
}

function slugToDisplay(slug: string): string {
  return slug.replace(/-/g, ' ').trim()
}

function normalize(s: string | undefined | null): string {
  // Accent-folded first: a Bandcamp page for Sigur Rós must match the library.
  return foldAccents(s).replace(/[^a-z0-9]/g, '')
}

const BANDCAMP_API: EmbeddedStoreApi = {
  mount: (b) => window.electronAPI.bandcampMount(b),
  resize: (b) => window.electronAPI.bandcampResize(b),
  unmount: () => window.electronAPI.bandcampUnmount(),
  setVisible: (v) => window.electronAPI.bandcampSetVisible?.(v),
  navState: () => window.electronAPI.bandcampNavState?.(),
  goBack: () => window.electronAPI.bandcampGoBack?.(),
  goForward: () => window.electronAPI.bandcampGoForward?.(),
  onUrlChanged: (cb) => window.electronAPI.onBandcampUrlChanged?.(cb),
}

export default function StoreView() {
  const store = useEmbeddedStore(BANDCAMP_API)
  const { state: lib, dispatch } = useLibrary()
  const [ctx, setCtx] = useState<StoreContext | null>(null)

  useEffect(() => {
    return window.electronAPI.onBandcampUrlChanged?.((p) => setCtx(p)) || (() => {})
  }, [])

  // Compute library matches for the current Bandcamp context. The slug
  // → display compare normalizes both sides (lower-case, strip
  // punctuation/spaces) so "foo-fighters" matches "Foo Fighters",
  // "drake-official" loosely matches tracks tagged "Drake", etc.
  // matchedArtistName is the canonical library-side spelling so the
  // click-through navigates to the same string ArtistsView uses.
  const match = useMemo(() => {
    if (!ctx || !ctx.artistSlug) return null
    const artistDisplay = slugToDisplay(ctx.artistSlug)
    const artistNorm = normalize(artistDisplay)
    if (!artistNorm) return null

    let matchedArtistName: string | null = null
    let artistTrackCount = 0
    let albumTracks: typeof lib.tracks = []
    const albumNorm = ctx.albumSlug ? normalize(slugToDisplay(ctx.albumSlug)) : ''

    for (const t of lib.tracks) {
      const tArtistNorm = normalize(t.artist)
      if (!tArtistNorm) continue
      // 4.5.0-104: substring fallback was over-matching short artist
      // names — "a-ha" normalized to "aha" (3 chars) was a substring of
      // dozens of unrelated Bandcamp subdomains (mahalia, ahab, bahamas,
      // yahaba). Require both norms to be ≥4 chars before allowing a
      // substring match. Exact match still works for short names.
      const SUBSTR_MIN = 4
      const artistHit =
        tArtistNorm === artistNorm ||
        (tArtistNorm.length >= SUBSTR_MIN && artistNorm.length >= SUBSTR_MIN &&
          (tArtistNorm.includes(artistNorm) || artistNorm.includes(tArtistNorm)))
      if (!artistHit) continue
      artistTrackCount++
      if (!matchedArtistName) matchedArtistName = t.artist || null
      if (albumNorm) {
        const tAlbumNorm = normalize(t.album)
        // Same SUBSTR_MIN guard — "X", "÷", "1989" all normalize to
        // 1-4 chars and would over-match without it.
        const albumHit = tAlbumNorm && (
          tAlbumNorm === albumNorm ||
          (tAlbumNorm.length >= SUBSTR_MIN && albumNorm.length >= SUBSTR_MIN &&
            (tAlbumNorm.includes(albumNorm) || albumNorm.includes(tAlbumNorm)))
        )
        if (albumHit) {
          albumTracks.push(t)
        }
      }
    }

    return {
      artistDisplay,
      matchedArtistName,
      artistTrackCount,
      albumName: ctx.albumSlug ? slugToDisplay(ctx.albumSlug) : null,
      albumOwnedCount: albumTracks.length,
    }
  }, [ctx, lib.tracks])

  function goToArtist() {
    if (match?.matchedArtistName) {
      dispatch({ type: 'VIEW_ARTIST_DETAIL', artistName: match.matchedArtistName })
    }
  }

  return (
    <div className="store-view-root" style={{ paddingBottom: store.deckLoaded ? 78 : 0 }}>
      <div className="store-library-header">
        {/* 4.5.0-47: back arrow is ALWAYS rendered. Walks the embedded
            Bandcamp WebContentsView's history (browser-style). Dimmed
            when there's nothing behind. The library-status strip lives
            to its right ONLY when we have a real match — the old
            "Browse Bandcamp..." hint was noise and is gone. */}
        <StoreNavButtons store={store} api={BANDCAMP_API} />
        {match && match.artistTrackCount > 0 ? (
          <button className="store-library-header__match" onClick={goToArtist} title="Jump to artist in your library">
            <span className="store-library-header__dot store-library-header__dot--own" />
            {match.albumName ? (
              <span>
                You own <strong>{match.albumOwnedCount}</strong> track{match.albumOwnedCount === 1 ? '' : 's'} from <em>{match.albumName}</em>
                <span className="store-library-header__sep"> · </span>
                <strong>{match.artistTrackCount}</strong> total from {match.matchedArtistName || match.artistDisplay}
              </span>
            ) : (
              <span>
                You own <strong>{match.artistTrackCount}</strong> track{match.artistTrackCount === 1 ? '' : 's'} by {match.matchedArtistName || match.artistDisplay}
              </span>
            )}
            <span className="store-library-header__cta">View in Library →</span>
          </button>
        ) : match ? (
          <span className="store-library-header__nomatch">
            <span className="store-library-header__dot store-library-header__dot--none" />
            No tracks from <strong>{match.artistDisplay}</strong> in your library yet
          </span>
        ) : null}
      </div>
      <div ref={store.ref} className="store-view-embed" aria-label="Bandcamp" />
    </div>
  )
}
