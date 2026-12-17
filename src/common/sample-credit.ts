/** One forward relationship. The song in the library samples the original. */
export interface SampleCredit {
  artist: string
  title: string
  originalArtist: string
  originalTitle: string
  recordingId: string
  originalId: string
}
export interface SampleCatalog { credits: SampleCredit[]; checked: number }
