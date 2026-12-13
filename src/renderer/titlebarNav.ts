/**
 * The title bar's way back and its crumb (components/chrome/Breadcrumb.tsx).
 * Pure, so the rules are unit-tested (titlebar-back.test.ts).
 *
 * Jake, 2026-12-13, pointing at the "‹ Full Sets" pill at the top left of a
 * page: "i dont like where this is it should be on top bar. make it logical up
 * there". So going back lives in the title bar only: a "‹" that goes back in
 * history (dimmed when there is nowhere to go), then where you are, each part
 * before the last a way up to that level. Pages draw no back of their own.
 */
import type { ViewName } from './types'
import { pageNameOf } from './utils/albumBackLabel.ts'

/** Where a crumb part goes. */
export type CrumbTarget =
  | { kind: 'view'; view: ViewName }
  | { kind: 'artist'; name: string }
  | { kind: 'smart-playlist'; id: string }

/** One part of the crumb. The last one is where you are (`to` null). */
export interface CrumbPart { label: string; to: CrumbTarget | null }

/** What the title bar knows about the page showing; the caller resolves names. */
export interface CrumbInput {
  view: ViewName
  /** The artist page's artist. */
  artist?: string | null
  /** The album page's album, and whether it was opened from its artist. */
  album?: { title: string | null; artist: string | null; fromArtist: boolean } | null
  /** The playlist's or smart playlist's name. */
  playlist?: string | null
  /** The show's title (concertTitle). */
  concert?: string | null
  /** The mix's title and the page it opened from. */
  mix?: { title: string | null; from: ViewName } | null
  /** The iPod an iPod playlist belongs to, and its list's smart-playlist id. */
  ipod?: { name: string; listId: string } | null
}

const up = (view: ViewName): CrumbPart => ({ label: pageNameOf(view), to: { kind: 'view', view } })
const here = (label: string): CrumbPart => ({ label, to: null })

export function crumbParts(i: CrumbInput): CrumbPart[] {
  switch (i.view) {
    case 'artist-detail':
      return [up('artists'), here(i.artist || 'Artist')]
    case 'album-detail': {
      const title = i.album?.title || 'Album'
      const artist = i.album?.artist
      if (i.album?.fromArtist && artist) {
        return [up('artists'), { label: artist, to: { kind: 'artist', name: artist } }, here(title)]
      }
      return [up('albums'), here(title)]
    }
    case 'concert-detail':
      return [up('concerts'), here(i.concert || 'Concert')]
    case 'mix-detail':
      return i.mix ? [up(i.mix.from), here(i.mix.title || 'Mix')] : [here('Mix')]
    case 'ipod-playlist':
      return i.ipod
        ? [{ label: i.ipod.name, to: { kind: 'smart-playlist', id: i.ipod.listId } }, here(pageNameOf('ipod-playlist'))]
        : [here(pageNameOf('ipod-playlist'))]
    case 'playlist':
    case 'smart-playlist':
      return [here(i.playlist || 'Playlist')]
    default:
      return [here(pageNameOf(i.view))]
  }
}

/** A show's title from its merged row's album name ("<show> (Live Set)"). */
export function concertTitle(album: string | null | undefined): string | null {
  const t = (album || '').replace(/\s*\(Live Set\)\s*$/i, '').trim()
  return t || null
}

/** The "‹": enabled only with somewhere to go back to, named after where it
 *  lands (the back-label rules, utils/albumBackLabel.ts). */
export function backChevron(canGoBack: boolean, backLabel: string | null): { enabled: boolean; label: string } {
  if (!canGoBack) return { enabled: false, label: 'Back' }
  const to = (backLabel || '').replace(/^[←‹]\s*/, '')
  return { enabled: true, label: to ? `Back to ${to}` : 'Back' }
}
