// Real-size fixtures for the save bench and the renderer rig: a COPY of a library.json, as-is
// (~15k songs), and scaled to 30k / 50k by repeating its songs with fresh ids, paths and
// fingerprints (so every identity check treats them as different songs). Read-only on the source;
// everything lands in tools/save-bench/.out/fixtures (gitignored — it is a real library, never committed).
//   node tools/save-bench/make-fixtures.mjs <library.json>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const src = process.argv[2]
if (!src) { console.error('usage: make-fixtures.mjs <library.json>'); process.exit(2) }
const out = join(dirname(fileURLToPath(import.meta.url)), '.out', 'fixtures')
mkdirSync(out, { recursive: true })
const lib = JSON.parse(readFileSync(src, 'utf-8'))
const base = lib.tracks
const maxId = base.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0)
const scaled = (n) => {
  const tracks = []
  for (let k = 0; tracks.length < n; k++) {
    for (const t of base) {
      if (tracks.length >= n) break
      tracks.push(k === 0 ? t : { ...t, id: (Number(t.id) || 0) + k * (maxId + 1), path: t.path ? `${t.path}~${k}` : t.path, audioFingerprint: t.audioFingerprint ? `${t.audioFingerprint}~${k}` : t.audioFingerprint })
    }
  }
  return tracks
}
const write = (name, tracks) => { writeFileSync(join(out, name), JSON.stringify({ tracks, playlists: lib.playlists || [] }, null, 2)); console.log(`${name}: ${tracks.length} songs`) }
write('library-15k.json', base)
write('library-30k.json', scaled(30000))
write('library-50k.json', scaled(50000))
