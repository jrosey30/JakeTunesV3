/**
 * The Qobuz window's pages (Jake, 2026-12-13: "download by link … it
 * automatically gets the url from whichever album im on on qobuz and it
 * downloads it then and there").
 *
 * Which page can be downloaded is decided here, from the address alone, in the
 * shapes streamrip itself reads (its parse_url.py: a type word, then the id as
 * the last part of the path). The id goes to the existing download by id
 * (main 'streamrip:download-id', source 'qobuz'), so the job shows in the
 * Downloads panel like every other.
 */

import { formatDuration } from './format-duration.ts'

/** Where the Qobuz window opens: the web player. */
export const QOBUZ_HOME = 'https://play.qobuz.com/'

export type QobuzMediaType = 'album' | 'track' | 'playlist'
export interface QobuzTarget { mediaType: QobuzMediaType; id: string }

const KINDS = new Set<string>(['album', 'track', 'playlist'])
// Qobuz ids are letters and digits ("0634904086831", "xpzaqd1ugyx9b"). The download by id refuses anything with a slash.
const ID = /^[A-Za-z0-9]{1,64}$/
const LOCALE = /^[a-z]{2}-[a-z]{2}$/

/**
 * The album, song or playlist a Qobuz page shows, or null for any other page.
 *   play.qobuz.com/album/<id>, /track/<id>, /playlist/<id>   (the web player)
 *   open.qobuz.com/album/<id>, /track/<id>, /playlist/<id>   (shared links)
 *   www.qobuz.com/<locale>/album/<slug>/<id>                  (the store)
 */
export function qobuzDownloadTarget(url: string): QobuzTarget | null {
  let u: URL
  try { u = new URL(String(url || '').trim()) } catch { return null }
  if (u.protocol !== 'https:') return null
  const host = u.hostname.toLowerCase()
  const parts = u.pathname.split('/').filter(Boolean)
  let kind: string | undefined
  let id: string | undefined
  if (host === 'play.qobuz.com' || host === 'open.qobuz.com') {
    if (parts.length !== 2) return null
    ;[kind, id] = parts
  } else if (host === 'www.qobuz.com' || host === 'qobuz.com') {
    if (parts.length !== 4 || !LOCALE.test(parts[0])) return null
    kind = parts[1]
    id = parts[3]
  } else return null
  if (!kind || !KINDS.has(kind) || !id || !ID.test(id)) return null
  return { mediaType: kind as QobuzMediaType, id }
}

/**
 * A search on Qobuz for some words: the store's own search page
 * (www.qobuz.com/us-en/search?q=…, which answered with its results on
 * 2026-12-13). The web player keeps its search out of the address, so it
 * can't be opened on one. No words: the start page.
 */
export function qobuzSearchUrl(words: string): string {
  const q = String(words || '').trim()
  return q ? `https://www.qobuz.com/us-en/search?q=${encodeURIComponent(q)}` : QOBUZ_HOME
}

const WHAT: Record<QobuzMediaType, string> = { album: 'Qobuz album', track: 'Qobuz song', playlist: 'Qobuz playlist' }

/** What a download from the window is called in Downloads: the page's title without the site's words. */
export function qobuzPageName(title: string | undefined | null, mediaType: QobuzMediaType): string {
  const t = String(title || '')
    .replace(/\s+[-|–]\s+Download and listen to the album.*$/i, '')
    .replace(/\s*[-|–]\s*Qobuz\s*$/i, '')
    .trim()
  return t && !/^qobuz$/i.test(t) ? t : WHAT[mediaType]
}

// ── One song from an album (Jake, 2026-12-15) ───────────────────────────

/** A song as main's listing of a Qobuz album gives it. */
export interface QobuzListingTrack { id: string; title: string; durationSec?: number; streamable?: boolean; trackNumber?: number; discNumber?: number; performer?: string }

export interface QobuzSong {
  id: string
  /** "7", or "2-7" on a set of more than one disc. */
  number: string
  title: string
  artist: string
  /** The song's artist when it isn't the album's. */
  guest: string
  length: string
  /** False when Qobuz says it can't send this one. */
  playable: boolean
}

/** A Qobuz album's songs as the list beside its page shows them, in the record's order. */
export function qobuzSongRows(album: { artist?: string; tracks: readonly QobuzListingTrack[] }): QobuzSong[] {
  const discs = new Set(album.tracks.map((t) => t.discNumber ?? 1)).size
  const by = (album.artist ?? '').trim()
  return album.tracks.map((t, i) => {
    const artist = (t.performer ?? '').trim() || by
    const n = t.trackNumber ?? i + 1
    return {
      id: t.id,
      number: discs > 1 ? `${t.discNumber ?? 1}-${n}` : String(n),
      title: t.title,
      artist,
      guest: artist.toLowerCase() === by.toLowerCase() ? '' : artist,
      length: formatDuration((t.durationSec ?? 0) * 1000),
      playable: t.streamable !== false,
    }
  })
}

/** What one song is called in Downloads, the way a page's title reads. */
export const qobuzSongName = (s: { title: string; artist: string }): string => (s.artist ? `${s.title} by ${s.artist}` : s.title)
