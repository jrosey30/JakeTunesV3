/**
 * The one iPod Classic JakeTunes is being tried on (Brief 270 F).
 *
 * As shipped, every Classic is refused: nothing has shown yet that a Classic reads the song
 * list JakeTunes writes. To find out on Jake's own Classic, this Mac may hold one file, outside
 * the repo, that names that one iPod by its 16-digit ID number:
 *
 *   ~/.config/jaketunes/classic-validation
 *
 * With the file naming the Classic that is plugged in, that iPod alone is let through set-up
 * and the everyday Sync, and its song list is signed. Full Sync stays kept from it, as do the
 * Classic's limits. Any other Classic, and this one on a Mac without the file, is refused
 * exactly as before. No environment variable, setting or merge turns this on: only the file,
 * read each time it is needed. A file that is missing, unreadable or not exactly one ID number
 * is "off". So is anything at the path that is not an ordinary small file (a pipe would never
 * finish reading, and every iPod's sync waits on this answer).
 */
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { firewireGuid16 } from '../common/ipod-signing-key.ts'

export const CLASSIC_TRIAL_FILE = join(homedir(), '.config', 'jaketunes', 'classic-validation')

/** The ID number of the Classic on trial, upper case, or null when there is none. Never throws. */
export async function readClassicTrial(file: string = CLASSIC_TRIAL_FILE): Promise<string | null> {
  try {
    const s = await stat(file)
    if (!s.isFile() || s.size > 4096) return null
    const text = (await readFile(file, 'utf-8')).trim()
    const id = firewireGuid16(text)
    // Sixteen zeros is what a failed read looks like, not an iPod's ID number.
    return id && !/^0+$/.test(id) ? id : null
  } catch {
    return null
  }
}
