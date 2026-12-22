/**
 * One name for each thing in the store (Jake approved the Record Shop picture
 * and the V7 plan's "One name for each thing", 2026-11-24). The phone says the
 * same words (the Mobile V3 plan's "Across both apps" section); a word changed
 * here is changed there too.
 *
 * 2026-12-13 (Jake): the Record Shop page and its tabs are gone. The sidebar's
 * STORE is Qobuz and Bandcamp (the real sites, in the embedded window) and
 * Downloads; the Listening List is its own page.
 *
 * 2026-12-22 (Jake): a new Record Store comes first in STORE, stocked by
 * ChatGPT every Friday (Brief 273, common/record-store-doc.ts).
 *
 * shop-names.test.ts reads every screen's words and fails on a retired name,
 * so a new button can't bring one back.
 */

/** The words the store says. */
export const SHOP_WORDS = {
  list: 'Listening List',
  save: 'Save',
  saveAlbum: 'Save album',
  downloads: 'Downloads',
  /** A refused save, album or song: Qobuz opens on a search for it, to pick another. */
  chooseAnother: 'Choose another…',
} as const

/** The sidebar's STORE section: these rows and no others. */
export const STORE_ROWS = ['Record Store', 'Qobuz', 'Bandcamp', SHOP_WORDS.downloads] as const

/** The mark on a result that is on the Listening List. */
export const LIST_MARK = `On your ${SHOP_WORDS.list}`

/**
 * Names the app never shows. Each was one of the shop's six names, or the
 * same action under another word.
 */
export const RETIRED_SHOP_NAMES = [
  'Listen List',
  'Listen to the List',
  'The Racks',
  'Bandcamp Store',
  'Get all',
  'your list',
  'Choose edition',
  'Choose version',
  'Add by link',
] as const

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The retired names in some words a person reads, as whole words in any case
 * ("On Your List" is "your list" in Title Case; "your lists" of playlists is
 * another thing; "Listen" alone is a verb).
 */
export function retiredNamesIn(words: string): string[] {
  // Case-insensitive: "On Your List" is the retired "your list" in Title Case.
  return RETIRED_SHOP_NAMES.filter((n) => new RegExp(`\\b${escape(n)}\\b`, 'i').test(words))
}
