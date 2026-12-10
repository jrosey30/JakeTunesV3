// Brief 270: keep a copy, on this Mac, of everything on the plugged-in iPod except its music.
// READS the iPod. WRITES only to this Mac.
//
//   node --experimental-strip-types scripts/ipod-backup.mts
//
// It copies the iPod's iPod_Control folder (song list, play counts, covers, device files) into
// a new dated folder under ~/JakeTunes-brief-270/backups, leaves out iPod_Control/Music (the
// songs themselves, which are on this Mac already), then reads both sides again and compares
// every file. It prints where the copy is. Nothing on the iPod is opened for writing.
//
// This is the "before" picture for a first test sync: what the iPod held when it last worked.
// Putting a copy BACK on an iPod is a write, is not done here, and needs Jake's go-ahead.
//
// JT_IPOD_MOUNTS (folders, ':' between them) and JT_IPOD_BACKUP_ROOT exist for the test that
// runs this on a simulated iPod.
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'

const override = process.env.JT_IPOD_MOUNTS
const mounts: string[] = []
if (override) mounts.push(...override.split(':').filter(Boolean))
else {
  for (const name of await readdir('/Volumes').catch(() => [])) {
    const m = join('/Volumes', name)
    if (await stat(join(m, 'iPod_Control')).then((s) => s.isDirectory(), () => false)) mounts.push(m)
  }
}
if (mounts.length === 0) { console.log('No iPod disk is mounted. Nothing was copied.'); process.exit(0) }
if (mounts.length > 1) { console.log('More than one iPod is mounted. Plug in one at a time. Nothing was copied.'); process.exit(1) }
const mount = mounts[0]
const source = join(mount, 'iPod_Control')

const sha = async (p: string): Promise<string> => createHash('sha256').update(await readFile(p)).digest('hex')
/** Every file under iPod_Control except the Music folder, as paths relative to it. */
async function files(dir: string, out: string[] = []): Promise<string[]> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) { if (!(dir === source && e.name === 'Music')) await files(p, out) }
    else if (e.isFile()) out.push(relative(source, p))
  }
  return out.sort()
}

const list = await files(source)
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
const root = process.env.JT_IPOD_BACKUP_ROOT ?? join(homedir(), 'JakeTunes-brief-270', 'backups')
const dest = join(root, `ipod-${stamp}`)
await mkdir(dest, { recursive: true })

const manifest: Array<{ path: string; bytes: number; sha256: string }> = []
let total = 0
for (const rel of list) {
  const from = join(source, rel)
  const to = join(dest, 'iPod_Control', rel)
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to)
  const bytes = (await stat(to)).size
  manifest.push({ path: rel, bytes, sha256: await sha(to) })
  total += bytes
}
await writeFile(join(dest, 'manifest.json'), JSON.stringify({ made: new Date().toISOString(), leftOut: 'iPod_Control/Music', files: manifest }, null, 1))

// Read the iPod again and compare: a copy that differs from its source is not a backup.
let differ = 0
for (const f of manifest) if ((await sha(join(source, f.path)).catch(() => null)) !== f.sha256) differ++
const now = await files(source)
if (differ > 0 || now.length !== list.length) {
  console.log(`The copy does NOT match the iPod (${differ} files differ, ${now.length} files now and ${list.length} copied). Do not rely on it: ${dest}`)
  process.exit(1)
}
console.log(`Copied and compared ${manifest.length} files (${(total / 1e6).toFixed(1)} MB). The music folder was left out.`)
console.log(`The copy is in: ${dest}`)
console.log('Nothing on the iPod was changed.')
