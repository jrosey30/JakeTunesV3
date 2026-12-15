/**
 * English names for Hebrew on the iPod (2026-12-13). Jake: the iPod classic shows Hebrew as
 * empty boxes; "need to find a way to make the hebrew characters work but im ok with english
 * translations". No iPod firmware JakeTunes syncs is known to draw Hebrew, so this holds for
 * every iPod.
 *
 * At sync, and ONLY in the song list written to the iPod (both writers hand core/db_reader.py
 * `namesForIpodDatabase(tracks, …)`), any title, artist, album or album artist (and its sort
 * field) with a Hebrew letter in it (U+0590–U+05FF) becomes:
 *   1. the English name in the translations file, when it has one for that exact string;
 *   2. else a readable Latin spelling of it (transliterateHebrew: letters to Latin, the vowel
 *      points dropped, any Latin, digits and punctuation kept as they are).
 * library.json, the files' tags and the library view never change: the rows handed in are
 * never written to; a song that needs a new name is a copy.
 *
 * The translations file is ipod-name-translations.json in this Mac's app data folder (STATE_DIR,
 * the folder the sync already keeps its iPod records in: ipod-devices.json, the BPM and playlist
 * copies). It maps an exact original string to its English: one entry fixes every song carrying
 * that name. An entry whose value is blank, or not a string, is ignored.
 */
import { readFile } from 'fs/promises'
import { join } from 'path'

export const IPOD_NAME_TRANSLATIONS_FILE = 'ipod-name-translations.json'

const HEBREW = /[֐-׿]/

/** Does this text have any Hebrew in it (letters, points or punctuation, U+0590–U+05FF)? */
export function hasHebrew(text: string): boolean {
  return HEBREW.test(text)
}

const LETTER = /[א-ת]/
/** A geresh after ג ז צ ץ ת changes the sound: the Hebrew mark, or an apostrophe typed for it. */
const GERESH = new Set(['׳', "'", '’'])
const WITH_GERESH: Record<string, string> = { 'ג': 'j', 'ז': 'zh', 'צ': 'ch', 'ץ': 'ch', 'ת': 'th' }

/** One letter, by where it sits in its word. A plain, readable spelling, not a scholarly one. */
function letter(c: string, first: boolean, last: boolean, next: string | undefined): string {
  switch (c) {
    case 'א': return first ? 'a' : ''
    case 'ע': return first ? 'a' : ''
    case 'ב': return first ? 'b' : 'v'
    case 'ג': return 'g'
    case 'ד': return 'd'
    case 'ה': return last && !first ? 'a' : 'h'
    case 'ו': return first || next === 'ו' ? 'v' : 'o'
    case 'ז': return 'z'
    case 'ח': return 'ch'
    case 'ט': return 't'
    case 'י': return first || next === 'י' ? 'y' : 'i'
    case 'כ': return first ? 'k' : 'ch'
    case 'ך': return 'ch'
    case 'ל': return 'l'
    case 'מ': case 'ם': return 'm'
    case 'נ': case 'ן': return 'n'
    case 'ס': return 's'
    case 'פ': return first ? 'p' : 'f'
    case 'ף': return 'f'
    case 'צ': case 'ץ': return 'tz'
    case 'ק': return 'k'
    case 'ר': return 'r'
    case 'ש': return 'sh'
    case 'ת': return 't'
    default: return ''
  }
}

/** Points and marks to their plain form: maqaf a hyphen, paseq a bar, sof pasuq a colon, gershayim
 *  a double quote, the Yiddish ligatures their two letters; every other point is dropped. */
function plain(text: string): string {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    // Hebrew presentation forms (a letter with its dagesh in one): back to letter + marks.
    if (cp >= 0xFB1D && cp <= 0xFB4F) { out += plain(ch.normalize('NFKD')); continue }
    if (cp === 0x05BE) out += '-'
    else if (cp === 0x05C0) out += '|'
    else if (cp === 0x05C3) out += ':'
    else if (cp === 0x05F4) out += '"'
    else if (cp === 0x05F0) out += 'וו'
    else if (cp === 0x05F1) out += 'וי'
    else if (cp === 0x05F2) out += 'יי'
    else if (cp === 0x05F3) out += '׳'
    else if (cp >= 0x05D0 && cp <= 0x05EA) out += ch
    else if (cp >= 0x0590 && cp <= 0x05FF) continue
    else out += ch
  }
  return out
}

/** Hebrew letters to readable Latin, each Hebrew word capitalised; everything else as it is. Never leaves Hebrew. */
export function transliterateHebrew(text: string): string {
  const s = [...plain(text)]
  let out = ''
  let i = 0
  while (i < s.length) {
    if (!LETTER.test(s[i])) {
      // A geresh with no letter before it has nothing to change.
      out += s[i] === '׳' ? "'" : s[i]
      i++
      continue
    }
    const letters: string[] = []
    const geresh: boolean[] = []
    while (i < s.length && LETTER.test(s[i])) {
      letters.push(s[i])
      const marked = i + 1 < s.length && GERESH.has(s[i + 1]) && s[i] in WITH_GERESH
      geresh.push(marked)
      i += marked ? 2 : 1
    }
    let word = ''
    letters.forEach((c, k) => {
      word += geresh[k] ? WITH_GERESH[c] : letter(c, k === 0, k === letters.length - 1, letters[k + 1])
    })
    if (!word) word = 'a'
    out += word[0].toUpperCase() + word.slice(1)
  }
  return out
}

const byNfc = new WeakMap<object, Map<string, string>>()
function lookup(text: string, translations: Readonly<Record<string, string>>): string | undefined {
  const exact = Object.prototype.hasOwnProperty.call(translations, text) ? translations[text] : undefined
  if (exact !== undefined) return exact
  let index = byNfc.get(translations)
  if (!index) {
    index = new Map(Object.entries(translations).map(([k, v]) => [k.normalize('NFC'), v]))
    byNfc.set(translations, index)
  }
  return index.get(text.normalize('NFC'))
}

/** The name the iPod shows for this text: unchanged with no Hebrew; else its English, else its transliteration. */
export function ipodName(text: string, translations: Readonly<Record<string, string>>): string {
  if (!text || !hasHebrew(text)) return text
  const english = lookup(text, translations)?.trim()
  if (english) return hasHebrew(english) ? transliterateHebrew(english) : english
  return transliterateHebrew(text)
}

const NAME_FIELDS = ['title', 'artist', 'albumArtist', 'album', 'sortTitle', 'sortArtist', 'sortAlbumArtist', 'sortAlbum'] as const

/**
 * The song list's rows with every Hebrew name swapped (ipodName). A row that needs no change is
 * handed on as it is; one that does is a copy. The rows handed in are never written to.
 */
export function namesForIpodDatabase<T extends Record<string, unknown>>(tracks: readonly T[], translations: Readonly<Record<string, string>>): T[] {
  return tracks.map((t) => {
    let copy: Record<string, unknown> | null = null
    for (const f of NAME_FIELDS) {
      const v = t[f]
      if (typeof v !== 'string' || !hasHebrew(v)) continue
      copy ??= { ...t }
      copy[f] = ipodName(v, translations)
    }
    return (copy ?? t) as T
  })
}

/** The translations file in `dir`: {} when it's missing; {} and one line when it can't be read. */
export async function readIpodNameTranslations(dir: string, warn: (msg: string) => void = (m) => console.warn(m)): Promise<Record<string, string>> {
  let raw: string
  try {
    raw = await readFile(join(dir, IPOD_NAME_TRANSLATIONS_FILE), 'utf-8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') warn(`[ipod-names] ${IPOD_NAME_TRANSLATIONS_FILE} unreadable (${(err as Error)?.message ?? err}); Hebrew names are spelled out in Latin instead`)
    return {}
  }
  let doc: unknown
  try { doc = JSON.parse(raw) } catch (err) {
    warn(`[ipod-names] ${IPOD_NAME_TRANSLATIONS_FILE} is not JSON (${(err as Error)?.message ?? err}); Hebrew names are spelled out in Latin instead`)
    return {}
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(doc as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim()
  }
  return out
}
