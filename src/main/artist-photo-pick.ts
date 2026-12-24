/**
 * Jake's own photo of an artist ("Use a Photo…" on the artist page, Brief 275).
 *
 * The file is the one HE picks, in a dialog the main process opens. The page says which artist
 * and nothing else: there is no argument here for a path, so nothing the page sends can make main
 * read a file and send it to homemini. (The member-photo handler beside it in
 * ipc/artist-profile-ipc.ts is older and still accepts a path, for its drag and drop.)
 *
 * No Electron here: the three things it may do are handed in, so node --test drives it
 * (__tests__/artist-photo-pick.test.ts).
 */
export interface ArtistPhotoDeps<R> {
  /** Open the picker with this title; the picked file's path, or null when he cancels. */
  choose(title: string): Promise<string | null>
  /** Read that file as an upright JPEG of a sane size, or say why not. */
  toJpeg(path: string): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: string }>
  /** Send it to homemini as this artist's photo. */
  put(artist: string, jpeg: Uint8Array): Promise<R>
}

export async function pickAndSetArtistPhoto<R>(artist: string, deps: ArtistPhotoDeps<R>): Promise<R | { ok: false; canceled?: true; error?: string }> {
  if (!artist) return { ok: false, error: 'No artist to set a photo for.' }
  const path = await deps.choose(`Choose a photo of ${artist}`)
  if (!path) return { ok: false, canceled: true }
  const jpeg = await deps.toJpeg(path)
  if (!jpeg.ok) return { ok: false, error: jpeg.error }
  return deps.put(artist, jpeg.bytes)
}
