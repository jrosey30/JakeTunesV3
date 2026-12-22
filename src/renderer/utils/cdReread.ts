/** The CD page's fields when macOS renames the disc under it: what Jake typed stays, the rest is read again. */
export interface CdFields { artist: string; album: string; year: string; genre: string }

export function fieldsAfterReread(was: CdFields, now: CdFields, typed: CdFields): CdFields {
  const pick = (k: keyof CdFields): string => (typed[k] === was[k] ? now[k] || was[k] : typed[k])
  return { artist: pick('artist'), album: pick('album'), year: pick('year'), genre: pick('genre') }
}

/** The same disc under other names: as many songs, each as long. */
export function sameDisc(a: { duration: number }[], b: { duration: number }[]): boolean {
  return a.length === b.length && a.every((t, i) => Math.abs(t.duration - b[i]!.duration) < 1000)
}
