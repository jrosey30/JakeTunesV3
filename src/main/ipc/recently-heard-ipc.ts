/**
 * When a song was last heard on this Mac (common/recently-heard.ts), kept across launches.
 *   'recently-heard:get'        → { ok, heard }
 *   'recently-heard:note' (id)  → { ok }   written behind, newest 300
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { REFUSED_SENDER, type IpcRegistrar } from '../ipc-register.ts'
import { writeJsonAtomic } from '../atomic-write.ts'
import { suppressListeningWrites } from '../dev-review.ts'
import { quietWarn } from '../flight-recorder'
import { isSongId } from '../../common/song-id.ts'
import { parseHeard, withHeard, type Heard } from '../../common/recently-heard.ts'

export const HEARD_FILE = 'recently-heard.json'

export function registerRecentlyHeardIpc(ipc: IpcRegistrar, stateDir: string): void {
  const path = join(stateDir, HEARD_FILE)
  let heard: Heard | null = null
  let chain: Promise<void> = Promise.resolve()
  const load = async (): Promise<Heard> => {
    if (!heard) {
      // Missing or torn: start again. It is only a list of times.
      const onDisk = await readFile(path, 'utf-8').then((t) => parseHeard(JSON.parse(t))).catch(() => ({}))
      heard ??= onDisk
    }
    return heard
  }
  ipc.handle('recently-heard:get', async () => ({ ok: true, heard: await load() }), { refuse: REFUSED_SENDER })
  ipc.handle('recently-heard:note', async (_e, id: unknown) => {
    if (!isSongId(id)) return { ok: false }
    if (suppressListeningWrites()) return { ok: true, suppressed: 'dev-review' }
    await load()
    heard = withHeard(heard!, id, Date.now())
    chain = chain.then(() => writeJsonAtomic(path, { version: 1, heard }))
      .catch((err: unknown) => quietWarn('recently-heard:save', '[recently-heard] save failed:', err instanceof Error ? err.message : err))
    return { ok: true }
  }, { refuse: REFUSED_SENDER })
}
