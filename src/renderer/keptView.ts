/**
 * Which browse page stays mounted (hidden) under a detail page — pure, so the
 * rule is unit-testable (MainContent is the only caller).
 *
 * 2026-10-21 (Jake: "going back a page is glitchy. Screen blanks then
 * reappears"). Measured on the installed app with his library: every back to
 * Artists / Albums / Home REMOUNTED the page — a 280–390 ms frozen frame
 * rebuilding 1,940 artist or 2,579 album cards, one fully blank frame (the
 * 120 ms view fade starting at opacity 0), every cover re-requested and popping
 * back in, and the scroll memory overridden. Keeping the page you came from
 * alive under the artist / album page makes back an unhide: same DOM, same
 * scroll position, same decoded art, no rebuild.
 *
 * Detail pages themselves are NOT kept: ArtistDetailView / AlbumDetailView read
 * their subject from global state (activeArtist / pendingAlbumKey), so a hidden
 * copy would follow the visible one to the next artist. Back INTO a detail page
 * remounts it, without its entrance choreography (navIntent.ts).
 */

/** Browse grids whose identity doesn't depend on a selected item.
 *  Not Home, and not Made for You, where the island Cover Flow moved in V7
 *  (2026-11-24) — the reasons below were written for the Home and now hold
 *  for that page: its Island jewel case reverses the disc handoff on MOUNT
 *  (discHandoff.ts peekReturningCase) and its Cover Flow owns ←/→ while on
 *  screen (arrowKeyOwner.ts) — a hidden-but-mounted Home would break the one
 *  and muddle the other. Home's back gets the return path (no entrance
 *  choreography — its 13 blank frames were that), not keep-alive. */
export const KEPT_ROOTS = ['artists', 'albums'] as const
export type KeptRoot = (typeof KEPT_ROOTS)[number]

/** Detail pages you can stack on top of a kept root without losing it. */
export const DETAIL_VIEWS = ['artist-detail', 'album-detail'] as const

export function isKeptRoot(view: string): view is KeptRoot {
  return (KEPT_ROOTS as readonly string[]).includes(view)
}

/**
 * The root to keep mounted after a navigation to `current`, given the root
 * kept before it. On a root: that root (it is the visible page). On a detail
 * page: whatever root you came from, through any depth of artist ↔ album
 * pages. Anywhere else: nothing — the next root mounts fresh.
 */
export function nextKeptRoot(current: string, kept: KeptRoot | null): KeptRoot | null {
  if (isKeptRoot(current)) return current
  if ((DETAIL_VIEWS as readonly string[]).includes(current)) return kept
  return null
}

/**
 * The identity of the page on screen: a change of key remounts the page (fresh
 * state, the entrance, the top of the page). Detail pages are keyed by their
 * SUBJECT, so moving from one artist to another is a new page — until
 * 2026-11-10 the artist page's key was the bare view name, and a click on a
 * related artist (the chips at the very bottom) kept the old page mounted:
 * the old header photo for a beat, the old scroll position, no entrance.
 */
export function viewTransitionKey(view: string, s: {
  activePlaylistId?: string | null
  activeSmartPlaylist?: string | null
  activeArtist?: string | null
  albumKey?: string | null
  /** The subjects kept in module stores (concertNav.ts, mixtapes.ts, ipodPlaylists.ts, utils/activeMix.ts). */
  concertKey?: string | null
  mixtapeId?: string | null
  ipodPlaylistKey?: string | null
  mixId?: string | null
}): string {
  switch (view) {
    case 'playlist': return `playlist:${s.activePlaylistId}`
    case 'smart-playlist': return `smart:${s.activeSmartPlaylist}`
    case 'album-detail': return `album:${s.albumKey}`
    case 'artist-detail': return `artist:${s.activeArtist ?? ''}`
    // 2026-12-02 (Project Fluidity P0-1): these four pages were one page for every subject,
    // so moving from one concert / mixtape / iPod playlist / mix to another kept the old page's
    // state — an open Rename… on one iPod playlist then renamed the next one. Keyed by subject
    // now, like the pages above; a page with no subject keeps its bare name (and the usage
    // log's screen names stay `screen.<view>`: usageLog.ts screenOf reads up to the first ':').
    case 'concert-detail': return s.concertKey ? `concert-detail:${s.concertKey}` : view
    case 'mixtape-detail': return s.mixtapeId ? `mixtape-detail:${s.mixtapeId}` : view
    case 'ipod-playlist': return s.ipodPlaylistKey ? `ipod-playlist:${s.ipodPlaylistKey}` : view
    case 'mix-detail': return s.mixId ? `mix-detail:${s.mixId}` : view
    default: return view
  }
}

/**
 * A history location's page identity (nav-history.ts NavLocation): the same key MainContent gives
 * the page on screen, so history, the Back / Forward mark, the slide and the saved page all agree
 * on which page is which (Project Fluidity R1, 2026-12-02).
 */
export function locationKey(t: {
  view: string
  playlistId: string | null
  smartPlaylistId: string | null
  artist: string | null
  albumKey: string | null
  detailKey: string | null
}): string {
  const d = t.detailKey
  return viewTransitionKey(t.view, {
    activePlaylistId: t.playlistId,
    activeSmartPlaylist: t.smartPlaylistId,
    activeArtist: t.artist,
    albumKey: t.albumKey,
    concertKey: t.view === 'concert-detail' ? d : null,
    mixtapeId: t.view === 'mixtape-detail' ? d : null,
    ipodPlaylistKey: t.view === 'ipod-playlist' ? d : null,
    mixId: t.view === 'mix-detail' ? d : null,
  })
}
