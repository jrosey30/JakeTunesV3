// The REAL main-process modules, type-stripped into .out/js so the benches run them under
// Electron 30's own runtime (Node 20.16 / V8 12.4) via ELECTRON_RUN_AS_NODE. Only the TypeScript
// annotations are blanked (node:module stripTypeScriptTypes — what `node --experimental-strip-types`
// does at load time) and relative imports are flattened to ./<name>.mjs. Run with Node 22+.
// (From the Project Fluidity audit's bench, Dr. Claude/268-fluidity/work/state-cache/build.mjs.)
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = join(here, '..', '..')
const OUT = join(here, '.out', 'js')
const files = [
  // the save as it was (before.mjs replays index.ts's old saveLibraryImpl over these)
  'src/main/state-cache.ts', 'src/main/save-verify.ts', 'src/main/fs-durability.ts',
  'src/main/library-deletions.ts', 'src/main/save-guards.ts', 'src/common/library-shrink.ts',
  'src/main/library-digest.ts', 'src/main/staged-recovery.ts', 'src/main/atomic-write.ts',
  'src/main/library-save-base.ts', 'src/main/phone-import-guard.ts', 'src/main/track-tombstones.ts',
  'src/main/track-id-high-water.ts', 'src/main/hub-companion.ts', 'src/main/backup-core.ts',
  'src/main/atomic-publish.ts',
  // the save as it is (Project Fluidity Step 3)
  'src/common/library-file.ts', 'src/main/library-save.ts', 'src/main/library-save-ops.ts',
  'src/main/library-save-worker.ts', 'src/main/library-save-worker-client.ts',
]
mkdirSync(OUT, { recursive: true })
const manifest = []
for (const f of files) {
  const src = readFileSync(join(ROOT, f), 'utf-8')
  let js = stripTypeScriptTypes(src, { mode: 'strip' })
  js = js.replace(/from\s+'(\.\.?\/[^']+?)(\.ts)?'/g, (_m, p) => `from './${basename(p)}.mjs'`)
  writeFileSync(join(OUT, basename(f).replace(/\.ts$/, '.mjs')), js)
  manifest.push(`${createHash('sha256').update(src).digest('hex').slice(0, 16)}  ${f}`)
}
writeFileSync(join(OUT, 'MANIFEST.txt'), manifest.join('\n') + '\n')
console.log(`built ${files.length} modules into ${OUT}`)
