/**
 * An iPod that holds everything (the Classic: purpose "Everything") is the library, not a playlist
 * (2026-12-13, Jake: "there shouldnt be an ipod classic as an ipod playlist...and if there is...it
 * just shoots you to the songs page"). Pure. ⚠️ TWIN of JakeTunesMobile backend/src/util/ipodEverything.ts.
 */
export function holdsEverything(list: { purpose?: string | null }): boolean {
  return typeof list.purpose === 'string' && list.purpose.trim().toLowerCase() === 'everything'
}
