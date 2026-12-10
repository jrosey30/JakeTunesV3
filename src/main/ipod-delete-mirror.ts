/**
 * Deleting a song from the library never writes to an iPod (Brief 270).
 *
 * Until 2026-12-10 a delete could, 1.5 s later, remove the song's file from whatever iPod was
 * plugged in and rewrite that iPod's song list, when an old settings file still said
 * `sync.autoRemoveDeletedFromIpod: true`. It checked none of what a sync checks: not the model,
 * not which iPod passed the checks, not the health of the card. The setting has been forced off
 * since 2026-12 and the switch is gone from Settings; this closes the writer itself, so no
 * settings file can open it. A deleted song leaves an iPod at that iPod's next sync.
 *
 * This file imports nothing that can write: ipod-sync-refusals.test.ts holds it to that.
 */
export interface IpodDeleteMirror {
  /** Called by a library save with the paths it deleted. Never touches an iPod. */
  schedule(deletedPaths: string[]): void
}

export function createIpodDeleteMirror(deps: { getMount: () => string | null; log?: (line: string) => void }): IpodDeleteMirror {
  let said = false
  return {
    schedule(deletedPaths) {
      if (deletedPaths.length === 0 || said || !deps.getMount()) return
      said = true
      ;(deps.log ?? console.log)('[delete-sync] a deleted song leaves the iPod at its next sync; nothing was written to it')
    },
  }
}
