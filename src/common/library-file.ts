/**
 * library.json's text, from the library (Project Fluidity Step 3, 2026-12-02).
 *
 * ONE definition, used wherever the file is produced: the renderer's packing worker
 * (renderer/workers/libraryPack.worker.ts), and main when a save arrives as objects
 * (the fallback path). Byte for byte what save-library has always written: two-space
 * pretty JSON of { tracks, playlists }. Readers depend on the shape — homemini's
 * backend cuts the file into rows by reading its text (JakeTunesMobile
 * backend/src/util/libraryText.ts), so the format must not change.
 */
export function libraryFileText(tracks: unknown[], playlists?: unknown[] | null): string {
  return JSON.stringify({ tracks, playlists: playlists || [] }, null, 2)
}
