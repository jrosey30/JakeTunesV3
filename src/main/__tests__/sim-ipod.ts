/**
 * A SIMULATED iPod for tests (Brief 270): a temp folder laid out like an iPod's disk. Nothing
 * here is a real device and nothing here proves a real device works.
 *
 * `treeSnapshot` is the write spy: every file and folder under the simulated iPod with its
 * size, sha256, mtime and inode. Comparing two snapshots catches a create, an overwrite (even
 * with the same bytes: the mtime or inode moves) and a delete.
 */
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { mkdir, readFile, readdir, lstat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const FIXTURES = new URL('../../../core/tests/fixtures/devices/', import.meta.url)

export interface SimIpodOpts {
  /** SysInfo text, or null for an iPod whose SysInfo is empty (the nano, the Video). */
  sysInfo?: string | null
  /** Which public song-list fixture is its iTunesDB; null = no song list at all (wiped). */
  fixture?: 'original' | 'punkpod' | 'y2kpod' | 'indiesleaze' | 'ibandcamp' | 'gen1' | null
  /** Songs to lay down as files: relative paths under the iPod. */
  files?: Record<string, string>
}

export async function makeSimIpod(root: string, opts: SimIpodOpts = {}): Promise<string> {
  await mkdir(join(root, 'iPod_Control', 'iTunes'), { recursive: true })
  await mkdir(join(root, 'iPod_Control', 'Device'), { recursive: true })
  await mkdir(join(root, 'iPod_Control', 'Music', 'F00'), { recursive: true })
  if (opts.sysInfo !== null && opts.sysInfo !== undefined) await writeFile(join(root, 'iPod_Control', 'Device', 'SysInfo'), opts.sysInfo)
  else if (opts.sysInfo === null) await writeFile(join(root, 'iPod_Control', 'Device', 'SysInfo'), '')
  if (opts.fixture !== null) {
    const gz = await readFile(new URL(`${opts.fixture ?? 'original'}/iTunesDB.gz`, FIXTURES))
    await writeFile(join(root, 'iPod_Control', 'iTunes', 'iTunesDB'), gunzipSync(gz))
  }
  for (const [rel, text] of Object.entries(opts.files ?? { 'iPod_Control/Music/F00/SIM1.m4a': 'simulated song one' })) {
    await mkdir(join(root, rel, '..'), { recursive: true })
    await writeFile(join(root, rel), text)
  }
  return root
}

export const SYSINFO = {
  mini1g: 'BoardHwName: iPod Q22\npszSerialNumber: SIMMINI1G01\nModelNumStr: M9160\nFirewireGuid: 0x000A27001A2B3C4D\nvisibleBuildID: 0x01418000 (1.4.1)\n',
  mini2g: 'BoardHwName: iPod Q22B\npszSerialNumber: SIMMINI2G01\nModelNumStr: M9803\nFirewireGuid: 0x000A27001A2B3C4E\nvisibleBuildID: 0x01418000 (1.4.1)\n',
  third: 'BoardHwName: iPod Q14\npszSerialNumber: SIM3G000001\nModelNumStr: M8976\nFirewireGuid: 0x000A27001A2B3C4F\nvisibleBuildID: 0x02308000 (2.3)\n',
  first: 'BoardHwName: iPod P68 Prod\npszSerialNumber: SIM1G000001\nModelNumStr: M8541\nFirewireGuid: 0x000A27001A2B3C50\nvisibleBuildID: 0x01508000 (1.5)\n',
  nano2gNamed: 'ModelNumStr: MA477\npszSerialNumber: SIMNANO2G01\n',
  classic: 'ModelNumStr: MB029\npszSerialNumber: SIMCLASSIC1\n',
  fourth: 'BoardHwName: iPod Q21\npszSerialNumber: SIM4G000001\nModelNumStr: M9282\n',
  photo: 'ModelNumStr: MA079\npszSerialNumber: SIMPHOTO001\n',
  nano1g: 'ModelNumStr: MA350\npszSerialNumber: SIMNANO1G01\n',
}

export type TreeSnapshot = Record<string, string>

export async function treeSnapshot(root: string): Promise<TreeSnapshot> {
  const out: TreeSnapshot = {}
  const walk = async (dir: string, rel: string): Promise<void> => {
    let names: string[]
    try { names = (await readdir(dir)).sort() } catch { out[rel || '.'] = 'MISSING'; return }
    const st = await lstat(dir)
    out[rel || '.'] = `dir mtime=${st.mtimeMs} ino=${st.ino} [${names.join(',')}]`
    for (const n of names) {
      const p = join(dir, n)
      const s = await lstat(p)
      if (s.isDirectory()) await walk(p, rel ? `${rel}/${n}` : n)
      else out[rel ? `${rel}/${n}` : n] = `file size=${s.size} mtime=${s.mtimeMs} ino=${s.ino} sha256=${createHash('sha256').update(await readFile(p)).digest('hex')}`
    }
  }
  await walk(root, '')
  return out
}

/** What changed between two snapshots: created, overwritten or deleted paths. Empty = untouched. */
export function treeChanges(before: TreeSnapshot, after: TreeSnapshot): string[] {
  const out: string[] = []
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!(k in before)) out.push(`created ${k}`)
    else if (!(k in after)) out.push(`deleted ${k}`)
    else if (before[k] !== after[k]) out.push(`changed ${k}`)
  }
  return out.sort()
}
