/**
 * Preferences › AI › AI Music (common/ai-music.ts): homemini's list of songs that sound AI-made.
 *   'ai-music:get'                 → { ok, list? }
 *   'ai-music:keep' ({ id, keep }) → { ok }
 * Deleting one is the library's own delete; it doesn't pass here.
 */
import { REFUSED_SENDER, type IpcRegistrar } from '../ipc-register.ts'
import { createAiMusicClient } from '../ai-music-client.ts'

export function registerAiMusicIpc(ipc: IpcRegistrar, baseUrl: string): void {
  const client = createAiMusicClient({ baseUrl })
  ipc.handle('ai-music:get', async () => client.list(), { refuse: REFUSED_SENDER })
  ipc.handle('ai-music:keep', async (_e, input: unknown) => {
    const i = input as { id?: unknown; keep?: unknown } | null
    return client.keep(i?.id, i?.keep)
  }, { refuse: REFUSED_SENDER })
}
