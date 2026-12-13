/** The pages that show every song in the library. Only they carry the library's
 *  total in the status bar (Jake, 2026-12-13: "cant have the full library album count
 *  at the bottom when on another page besides something that has access to every single
 *  song in library"). */
export const LIBRARY_TOTAL_VIEWS: ReadonlySet<string> = new Set(['songs', 'albums', 'artists', 'genres'])

export function libraryTotalShows(view: string): boolean {
  return LIBRARY_TOTAL_VIEWS.has(view)
}
