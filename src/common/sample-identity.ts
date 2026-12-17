import { nameKey } from './fold-text.ts'

// The library and the credits often put a guest on different sides of the
// artist/title boundary. Keep all edition markers except explicit remasters.
// Stop before a following edition, leaving hyphenated guest names intact.
const guest = /\s+(?:[([]\s*)?(?:feat(?:uring)?|ft)\.?\s+[^()[\]]+?[)\]]?(?=$|\s*[([]|\s+[-–—]\s+)/i
const remaster = /\s+(?:[-–—]\s*|[([])(?:\d{4} )?(?:digital(?:ly)? )?remaster(?:ed)?(?: \d{4})?[)\]]?$/i
export function recordingKey(artist: string, title: string): string {
  const key = (s: string) => nameKey(s, '') || s.trim()
  let who = key((artist || '').replace(guest, ''))
  let what = key((title || '').replace(remaster, '').replace(guest, ''))
  if (!who || !what) return ''
  if (who === 'kingcrimson' && what === '21stcenturyschizoidmanincludingmirrors') what = '21stcenturyschizoidman'
  if (/^continent(no?)?6$/.test(who) && what === 'afromerica') who = 'continentnumber6'
  if (who === 'ye' && what === 'power') who = 'kanyewest'
  // Record World (May 15, 1971, p. 12) lists Scepter 12314 under
  // Backyard Heavies. MusicBrainz credits this recording with “The”.
  if (who === 'backyardheavies' && what === 'expo83') who = 'thebackyardheavies'
  return JSON.stringify([who, what])
}
