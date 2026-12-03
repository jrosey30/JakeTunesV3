/**
 * Packs the library into library.json's exact bytes, off the renderer's main thread (Project
 * Fluidity Step 3). In: { id, tracks, playlists } (a structured clone — the same cost the old
 * IPC send paid on the main thread). Out: { id, ok, bytes } with the bytes transferred, not
 * copied. The text is common/library-file.ts, the one definition of the file.
 */
import { libraryFileText } from '../../common/library-file'

interface PackRequest { id: number; tracks: unknown[]; playlists: unknown[] }
const port = self as unknown as {
  onmessage: ((e: MessageEvent<PackRequest>) => void) | null
  postMessage(message: unknown, transfer?: Transferable[]): void
}
const encoder = new TextEncoder()

port.onmessage = (e) => {
  const { id, tracks, playlists } = e.data
  try {
    const bytes = encoder.encode(libraryFileText(tracks, playlists))
    port.postMessage({ id, ok: true, bytes, tracks: Array.isArray(tracks) ? tracks.length : 0 }, [bytes.buffer])
  } catch (err) {
    port.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
