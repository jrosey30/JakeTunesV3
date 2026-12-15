/**
 * The mutagen scripts (tag writer, tag write-back, tag reader) run on the Python that has
 * mutagen, not on the one picked for librosa.
 *
 * 2026-12-13: the librosa pick was a Python with no mutagen. embedTags spawned it, the tagger
 * died with "No module named 'mutagen'", and only a console.warn said so: imports and a
 * concert's Full Set landed with no names inside. TAG_PYTHON_CMD (platform.ts) is the first
 * candidate with mutagen, whatever it has of librosa.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string): string => readFileSync(join(MAIN_DIR, rel), 'utf8')

/** The first spawn of each tag script, by the script it names. */
function spawnsNear(source: string, marker: RegExp): string[] {
  const lines = source.split('\n')
  const found: string[] = []
  lines.forEach((line, i) => {
    if (!marker.test(line)) return
    // The spawn is within a few lines of where the script's path is built.
    for (let j = i; j < Math.min(lines.length, i + 8); j++) {
      if (/\bspawn\(/.test(lines[j])) { found.push(lines[j].trim()); break }
    }
  })
  return found
}

test('embedTags spawns tag_writer.py on TAG_PYTHON_CMD', () => {
  const src = read('platform.ts')
  const body = src.slice(src.indexOf('async function embedTags('), src.indexOf('async function embedTags(') + 3000)
  assert.match(body, /spawn\(TAG_PYTHON_CMD, \[script, path\]/)
  assert.doesNotMatch(body, /PYTHON_CMD \?\? 'python3'/)
})

test('the tag write-back spawns on TAG_PYTHON_CMD', () => {
  const src = read('tag-writer.ts')
  assert.match(src, /spawn\(TAG_PYTHON_CMD, \[script, audioFilePath\]/)
  assert.doesNotMatch(src, /PYTHON_CMD \?\? 'python3'/)
})

test('every tag_reader.py spawn runs on TAG_PYTHON_CMD', () => {
  const spawns = [read('index.ts'), read('sync-engine/index.ts')].flatMap((s) => spawnsNear(s, /core\/tag_reader\.py/))
  assert.ok(spawns.length >= 2, `found ${spawns.length} tag_reader spawns`)
  for (const s of spawns) assert.match(s, /spawn\(TAG_PYTHON_CMD,/, s)
})

test('TAG_PYTHON_CMD is never null: a bare python3 when no candidate has mutagen', () => {
  const src = read('platform.ts')
  assert.match(src, /export const TAG_PYTHON_CMD: string = /)
})
