/** The CD page when what is in the drive isn't what it read: the same disc renamed, or another one. */
export interface CdFields { artist: string; album: string; year: string; genre: string }
export interface CdRead extends CdFields {
  volumeName: string
  volumePath: string
  discId: string                 // main/cd-tracks.ts discIdOf
  matched: boolean               // an album was found for it, so its names are more than the Mac's
  tracks: { number: number; title: string; duration: number; filePath: string }[]
}

export function discStep(read: CdRead, now: { hasCd: boolean; volumePath?: string; discId?: string }): 'keep' | 'renamed' | 'other' {
  if (!now.hasCd || !now.volumePath || !now.discId) return 'keep'
  if (now.discId !== read.discId) return 'other'
  return now.volumePath === read.volumePath ? 'keep' : 'renamed'
}

/** The disc read again under its new name. An album found the first time is not lost to a lookup that failed the second. */
export function afterRename(was: CdRead, now: CdRead): CdRead {
  if (!was.matched || now.matched) return now
  const tracks = now.tracks.map((t, i) => ({ ...t, title: was.tracks[i]?.title ?? t.title }))
  return { ...was, volumeName: now.volumeName, volumePath: now.volumePath, tracks }
}

/** What Jake typed stays; the rest takes the new reading. */
export function fieldsAfterReread(was: CdFields, now: CdFields, typed: CdFields): CdFields {
  const pick = (k: keyof CdFields): string => (typed[k] === was[k] ? now[k] || was[k] : typed[k])
  return { artist: pick('artist'), album: pick('album'), year: pick('year'), genre: pick('genre') }
}
