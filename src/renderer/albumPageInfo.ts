// What the album page shows under its songs (the story, the band, the credits), as this session
// last had it (Brief 275, 2026-12-24).
//
// The page paints from this copy on its first frame, so a record opened before is whole at once.
// Main keeps the answers on disk (album notes, album-personnel.json, album-credits.json), so a
// first visit hears back within milliseconds; an answer that lands after the page has settled
// is kept here for the next visit instead of moving what is on screen
// (common/album-page-plan.ts mayShowInfo).
//
// Where the words come from is unchanged: get-album-blurb, get-album-info, get-album-personnel.
import { mayShowInfo } from '../common/album-page-plan.ts'
import type { AlbumPerson } from './types'

export interface AlbumPageInfo {
  blurb: string
  label: string
  producer: string
  people: AlbumPerson[]
  /** The release's track total, what "on every track" is measured against. */
  trackCount: number
}

export const EMPTY_ALBUM_INFO: AlbumPageInfo = { blurb: '', label: '', producer: '', people: [], trackCount: 0 }

/** Albums remembered: a session's worth of browsing, never the whole library. */
const KEPT_MAX = 300
const kept = new Map<string, AlbumPageInfo>()

export const keptAlbumInfo = (albumKey: string): AlbumPageInfo | null => kept.get(albumKey) ?? null

export function keepAlbumInfo(albumKey: string, info: AlbumPageInfo): void {
  kept.delete(albumKey)
  kept.set(albumKey, info)
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value as string)
}

export const sameAlbumInfo = (a: AlbumPageInfo | null, b: AlbumPageInfo | null): boolean => JSON.stringify(a) === JSON.stringify(b)

/** What an answer needs to know of the page that asked, read at the moment the answer lands. */
export interface AskingPage {
  /** Still the page on screen for this album (false once it is closed or shows another). */
  open(): boolean
  /** What it shows now. */
  shown(): AlbumPageInfo | null
  /** The lower sections are built. */
  settled(): boolean
  /** The place the story and credits start is still under the window. */
  belowScreen(): boolean
  show(info: AlbumPageInfo): void
}

/**
 * One visit's answers. Each is kept the moment it lands, laid over what is kept already:
 * whichever visit asked, whether or not the page is still open, and whether or not it may show.
 * So a short album whose story landed with its place already on screen (nothing may move) has
 * it at the next open, and so does a page closed before its answer came. It goes on the page
 * only where nothing on screen moves (mayShowInfo).
 */
export function albumAnswers(albumKey: string, page: AskingPage): (part: Partial<AlbumPageInfo>) => void {
  return (part) => {
    const latest: AlbumPageInfo = { ...(keptAlbumInfo(albumKey) ?? EMPTY_ALBUM_INFO), ...part }
    keepAlbumInfo(albumKey, latest)
    if (!page.open()) return
    if (mayShowInfo({ changed: !sameAlbumInfo(latest, page.shown()), settled: page.settled(), belowScreen: page.belowScreen() })) page.show(latest)
  }
}
