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
