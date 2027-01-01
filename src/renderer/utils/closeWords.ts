/**
 * Search that forgives a typo (2027-01-01, the Fuse.js brief).
 *
 * Fuse corrects the WORD, not the list: the words of the songs on screen are
 * its dictionary, a typed word found nowhere becomes the closest one there, and
 * the ordinary search runs again. Matching whole rows with it instead put
 * "Hollow Hand" under "metalica" and a hundred strangers under "quene".
 *
 * It is asked only when a search found nothing. So every search that finds
 * something today finds the same, an exact match can't be outranked, and the
 * dictionary is not built until someone misspells something (about 50 ms for
 * 15,000 songs, then 5 to 15 ms a word, on the renderer's thread: the filters are
 * synchronous, so Fuse's worker would have changed every one of them).
 */
import Fuse from 'fuse.js'
import { normalize } from './searchIndex.ts'

interface Words { count: Map<string, number>; fuse: Fuse<string> }

/** Shorter words are left alone: three letters are one typo from half the dictionary. */
const MIN_LETTERS = 4

export function buildWords(folded: Iterable<string>): Words {
  const count = new Map<string, number>()
  for (const text of folded) for (const w of text.split(/\s/)) if (w) count.set(w, (count.get(w) ?? 0) + 1)
  const fuse = new Fuse([...count.keys()].filter((w) => w.length >= MIN_LETTERS), {
    threshold: 0.34, ignoreLocation: true, ignoreFieldNorm: true, includeScore: true,
  })
  return { count, fuse }
}

const sorted = (w: string): string => [...w].sort().join('')
/** Every letter of `a` is in `b`, in order: letters were left out. */
function within(a: string, b: string): boolean {
  let i = 0
  for (const c of b) if (c === a[i]) i++
  return i === a.length
}

/** The word most likely meant, or null. */
export function closestWord(typed: string, words: Words): string | null {
  if (typed.length < MIN_LETTERS || /\d/.test(typed)) return null
  let best: { word: string; rank: number[] } | null = null
  for (const { item, score = 1 } of words.fuse.search(typed)) {
    const errors = Math.round(score * typed.length), apart = Math.abs(item.length - typed.length)
    if (item[0] !== typed[0] || apart > 2) continue
    // Letters swapped, left out or doubled are how people misspell; another letter is often another word.
    const slip = sorted(item) === sorted(typed) || within(typed, item) || within(item, typed)
    if (!slip && (typed.length === MIN_LETTERS || (errors > 1 && typed.length < 8))) continue
    const rank = [slip ? 0 : 1, errors, apart, -(words.count.get(item) ?? 0)]
    const order = best ? rank.map((n, i) => n - best!.rank[i]).find((d) => d !== 0) ?? 0 : -1
    if (order < 0) best = { word: item, rank }
  }
  return best?.word ?? null
}

/** The query with each unknown word put right, or null when there is nothing to put right. */
export function correctQuery(folded: string, words: Words): string | null {
  const known = [...words.count.keys()]
  let changed = false
  const out = folded.split(' ').filter(Boolean).map((w) => {
    if (known.some((k) => k.includes(w))) return w
    const close = closestWord(w, words)
    if (!close) return w
    changed = true
    return close
  })
  return changed ? out.join(' ') : null
}

const foldedOf = new WeakMap<object, { text: string; folded: string }>()
function fold(item: object, text: string): string {
  const kept = foldedOf.get(item)
  if (kept && kept.text === text) return kept.folded
  // Line by line: a field's end never runs into the next one's start.
  const folded = text.split('\n').map(normalize).join('\n')
  foldedOf.set(item, { text, folded })
  return folded
}
const wordsOf = new WeakMap<object, Words>()

/**
 * A page's filter. `parts` must all be somewhere in the row's text, as typed or without
 * accents and apostrophes ("beyonce" finds Beyoncé); only when no row has them, with the
 * misspelled words put right. The rows keep their order.
 */
export function filterRows<T extends object>(rows: readonly T[], parts: readonly string[], textOf: (row: T) => string): T[] {
  const typed = parts.map((p) => p.toLowerCase())
  const plain = parts.map((p) => normalize(p))
  const canFold = plain.every((p) => p !== '')
  const found = rows.filter((r) => {
    const text = textOf(r), low = text.toLowerCase()
    if (typed.every((p) => low.includes(p))) return true
    if (!canFold) return false
    const f = fold(r, text)
    return plain.every((p) => f.includes(p))
  })
  if (found.length > 0 || !canFold || rows.length === 0) return found
  let words = wordsOf.get(rows)
  if (!words) { words = buildWords(rows.map((r) => fold(r, textOf(r)))); wordsOf.set(rows, words) }
  const fixed = correctQuery(plain.join(' '), words)?.split(' ')
  return fixed ? rows.filter((r) => { const f = fold(r, textOf(r)); return fixed.every((p) => f.includes(p)) }) : found
}
