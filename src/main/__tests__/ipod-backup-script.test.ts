/**
 * scripts/ipod-backup.mts on a simulated iPod (Brief 270): every file but the music is copied
 * and matches, the music is left out, and nothing on the iPod it reads is changed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from './temp-dirs.ts'
import { SYSINFO, makeSimIpod, treeChanges, treeSnapshot } from './sim-ipod.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SCRIPT = join(ROOT, 'scripts', 'ipod-backup.mts')
const run = (mounts: string, backups: string) =>
  spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', SCRIPT], { env: { ...process.env, JT_IPOD_MOUNTS: mounts, JT_IPOD_BACKUP_ROOT: backups }, encoding: 'utf-8' })

test('the copy holds every file but the music, each the same bytes, and the iPod is untouched', async () => {
  const mount = await makeSimIpod(join(await tempDir('backup-script-'), 'SIM'), { sysInfo: SYSINFO.mini2g, fixture: 'punkpod', files: { 'iPod_Control/Music/F00/song.m4a': 'made-up audio' } })
  writeFileSync(join(mount, 'iPod_Control', 'iTunes', 'Play Counts'), 'made-up plays')
  const backups = await tempDir('backup-script-out-')
  const before = await treeSnapshot(mount)
  const r = run(mount, backups)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /Copied and compared \d+ files[\s\S]*Nothing on the iPod was changed\./)
  assert.deepEqual(treeChanges(before, await treeSnapshot(mount)), [])
  const [folder] = readdirSync(backups)
  const copy = join(backups, folder, 'iPod_Control')
  for (const rel of ['iTunes/iTunesDB', 'iTunes/Play Counts', 'Device/SysInfo']) {
    assert.deepEqual(readFileSync(join(copy, rel)), readFileSync(join(mount, 'iPod_Control', rel)), rel)
  }
  assert.equal(readdirSync(copy).includes('Music'), false, 'the music was left out')
  const manifest = JSON.parse(readFileSync(join(backups, folder, 'manifest.json'), 'utf-8')) as { files: Array<{ path: string }> }
  assert.deepEqual(manifest.files.map((f) => f.path).sort(), ['Device/SysInfo', 'iTunes/Play Counts', 'iTunes/iTunesDB'])
})

test('two iPods at once: nothing is copied', async () => {
  const a = await makeSimIpod(join(await tempDir('backup-script-'), 'A'), { sysInfo: SYSINFO.mini2g, fixture: 'punkpod' })
  const b = await makeSimIpod(join(await tempDir('backup-script-'), 'B'), { sysInfo: SYSINFO.mini2g, fixture: 'punkpod' })
  const backups = await tempDir('backup-script-out-')
  const r = run(`${a}:${b}`, backups)
  assert.equal(r.status, 1)
  assert.deepEqual(readdirSync(backups), [])
})

test('every write in the script is aimed at the copy, never at the iPod', () => {
  const src = readFileSync(SCRIPT, 'utf-8')
  assert.doesNotMatch(src, /appendFile|createWriteStream|\brename\b|\bunlink\b|\brm\b\(|utimes|chmod|truncate/)
  for (const m of src.matchAll(/await (mkdir|writeFile)\(([^,)]+)/g)) assert.match(m[2], /^(dest|dirname\(to|join\(dest)/, m[0])
  for (const m of src.matchAll(/await copyFile\(([^,]+), ([^)]+)\)/g)) assert.deepEqual([m[1], m[2]], ['from', 'to'])
})
