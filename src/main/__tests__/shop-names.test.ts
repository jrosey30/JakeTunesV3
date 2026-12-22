/**
 * One name for each thing (Jake approved the Record Shop picture, 2026-11-24;
 * the Record Shop page gave way to the Qobuz and Bandcamp windows on
 * 2026-12-13): the sidebar's STORE is Qobuz, Bandcamp and Downloads, and no
 * screen says a retired name ("Listen List", "The Racks", "Bandcamp Store",
 * "Get all", "your list", "Add by link").
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { RETIRED_SHOP_NAMES, STORE_ROWS, LIST_MARK, retiredNamesIn } from '../../common/shop-names.ts'
import { markLine } from '../../common/shop-search.ts'

const SRC = join(import.meta.dirname, '..', '..')
const src = (p: string): string => readFileSync(join(SRC, p), 'utf-8')

/** The code with its comments taken out; strings and JSX text stay. */
function withoutComments(code: string): string {
  let out = ''
  let i = 0
  const n = code.length
  while (i < n) {
    const c = code[i]
    const d = code[i + 1]
    if (c === '/' && d === '/') { while (i < n && code[i] !== '\n') i++; continue }
    if (c === '/' && d === '*') { const end = code.indexOf('*/', i + 2); i = end < 0 ? n : end + 2; continue }
    if (c === '"' || c === "'" || c === '`') {
      // A string, kept whole (a quote or a line end closes a plain one).
      let j = i + 1
      while (j < n && code[j] !== c && (c === '`' || code[j] !== '\n')) j += code[j] === '\\' ? 2 : 1
      out += code.slice(i, j + 1)
      i = j + 1
      continue
    }
    out += c
    i++
  }
  return out
}

function filesUnder(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name !== '__tests__' && name !== '_archive') out.push(...filesUnder(p)); continue }
    if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p)
  }
  return out
}

describe('the retired names', () => {
  it('are found as whole words, with their case', () => {
    assert.deepEqual(retiredNamesIn('Add it to the Listen List'), ['Listen List'])
    assert.deepEqual(retiredNamesIn('Listen to the List'), ['Listen to the List'])
    assert.deepEqual(retiredNamesIn('already on your list.'), ['your list'])
    assert.deepEqual(retiredNamesIn('On Your List'), ['your list'], 'any case')
    assert.deepEqual(retiredNamesIn('LISTEN LIST'), ['Listen List'], 'any case')
    assert.deepEqual(retiredNamesIn('For You · The Racks'), ['The Racks'])
    assert.deepEqual(retiredNamesIn('Bandcamp Store'), ['Bandcamp Store'])
    assert.deepEqual(retiredNamesIn('Get all'), ['Get all'])
    assert.deepEqual(retiredNamesIn('Add by link'), ['Add by link'], 'the Qobuz window says Download')
  })
  it('leave the words that only look like them alone', () => {
    assert.deepEqual(retiredNamesIn('On your Listening List'), [])
    assert.deepEqual(retiredNamesIn('12 fixed by your lists'), [])
    assert.deepEqual(retiredNamesIn('Listen to this'), [])
    assert.deepEqual(retiredNamesIn('Bandcamp'), [])
    assert.deepEqual(retiredNamesIn('Get allergies'), [])
  })
  it('the list mark says the list by its name', () => {
    assert.equal(LIST_MARK, 'On your Listening List')
    assert.equal(markLine({ owned: null, listed: true }), LIST_MARK)
  })
})

describe('no screen says a retired name', () => {
  // The main process too: its dialogs and notices are words Jake reads (and its logs are read by people).
  const files = [...filesUnder(join(SRC, 'renderer')), ...filesUnder(join(SRC, 'common')), ...filesUnder(join(SRC, 'main')), ...filesUnder(join(SRC, 'preload'))]
    .filter((p) => !p.endsWith(join('common', 'shop-names.ts')))
  it('reads the renderer, the shared words, main and the preload (comments are not read)', () => {
    assert.ok(files.some((p) => p.endsWith(join('main', 'imessage-capture.ts'))), 'main is read')
    assert.ok(files.length > 400, `only ${files.length} files`)
    assert.equal(retiredNamesIn(withoutComments('// the Listen List\n/* The Racks */\nconst a = 1')).length, 0)
    assert.deepEqual(retiredNamesIn(withoutComments('const a = "the Listen List" // ok')), ['Listen List'])
    assert.deepEqual(retiredNamesIn(withoutComments('<h1>The Racks</h1>')), ['The Racks'])
    assert.deepEqual(retiredNamesIn(withoutComments("const u = 'https://x.y/' + `Get all ${n}`")), ['Get all'])
  })
  it('in any of them', () => {
    const hits: string[] = []
    for (const p of files) {
      const lines = withoutComments(readFileSync(p, 'utf-8')).split('\n')
      // goAnywhere's `also:` is what people may type to find a page (an old
      // name included), never words a screen shows; the match is any case now.
      lines.forEach((line, i) => { for (const name of retiredNamesIn(line.replace(/\balso: '[^']*'/g, ''))) hits.push(`${relative(SRC, p)}:${i + 1} says “${name}”`) })
    }
    assert.deepEqual(hits, [], `retired names (common/shop-names.ts): ${RETIRED_SHOP_NAMES.join(', ')}`)
  })
})

describe('STORE is the Record Store, Qobuz, Bandcamp and Downloads (Jake, 2026-12-13 and 12-22)', () => {
  const sidebar = src('renderer/components/sidebar/Sidebar.tsx')
  const store = sidebar.slice(sidebar.indexOf("['store', ("), sidebar.indexOf(')],', sidebar.indexOf("['store', (")))
  it('the rows are STORE_ROWS, in order, and nothing else', () => {
    assert.deepEqual([...STORE_ROWS], ['Record Store', 'Qobuz', 'Bandcamp', 'Downloads'])
    assert.ok(store.length > 0, 'the STORE section is found')
    const labels = [...withoutComments(store).matchAll(/<SidebarItem\s+label=\{?([^\n}]+)\}?/g)].map((m) => m[1].trim())
    assert.deepEqual(labels, ['STORE_ROWS[0]', 'STORE_ROWS[1]', 'STORE_ROWS[2]', 'STORE_ROWS[3]'])
  })
  it('Qobuz and Bandcamp each open their own page and are lit only there', () => {
    assert.match(store, /selected=\{state\.currentView === 'qobuz'\}\s*onClick=\{\(\) => dispatch\(\{ type: 'SET_VIEW', view: 'qobuz' \}\)\}/)
    assert.match(store, /selected=\{state\.currentView === 'bandcamp'\}\s*onClick=\{\(\) => dispatch\(\{ type: 'SET_VIEW', view: 'bandcamp' \}\)\}/)
    assert.doesNotMatch(withoutComments(store), /'discovery'|requestDiscoveryTab|Record Shop/)
  })
})

describe('the Record Shop page is gone', () => {
  it('no page, no tabs, no shared search box', () => {
    for (const gone of ['renderer/views/DiscoveryView.tsx', 'renderer/views/discoveryTab.ts', 'renderer/views/DownloadStore/DownloadView.tsx', 'renderer/views/DownloadStore/shopQuery.ts']) {
      assert.equal(existsSync(join(SRC, gone)), false, gone)
    }
  })
})
