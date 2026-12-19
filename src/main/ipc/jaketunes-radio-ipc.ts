/**
 * JakeTunes Radio IPC (2026-12-13). The client lives in
 * ../jaketunes-radio-client.ts; the station's rules in
 * ../../common/jaketunes-radio.ts.
 *
 *   'jt-radio:stations'      → { ok, stations } | { ok: false, reason }   the stations homemini serves
 *   'jt-radio:station' (id)  → { ok, doc } | { ok: false, reason }        that station's plan
 *   'jt-radio:voice' (key)   → its bytes | null                           a commercial's, station ID's or newscast's sound
 *
 * Asked only while the radio page is open or a station is on. Registered by
 * registerMobileReadsIpc, so main/index.ts does not grow.
 */
import type { IpcRegistrar } from '../ipc-register.ts'
import { REFUSED_SENDER } from '../ipc-register.ts'
import { quietWarn } from '../flight-recorder'
import { MOBILE_BACKEND_URL } from './recommendations-ipc.ts'
import { createJakeTunesRadioClient } from '../jaketunes-radio-client.ts'

export function registerJakeTunesRadioIpc(ipc: IpcRegistrar): void {
  const client = createJakeTunesRadioClient({
    baseUrl: MOBILE_BACKEND_URL.replace(/\/audio$/, ''),
    warn: (m: string) => quietWarn('jt-radio', m),
  })
  ipc.handle('jt-radio:stations', async () => client.stations(), { refuse: REFUSED_SENDER })
  ipc.handle('jt-radio:station', async (_e, id: unknown) => {
    if (typeof id !== 'string' || !id || id.length > 64) return { ok: false, reason: 'unknown' }
    return client.station(id)
  }, { refuse: REFUSED_SENDER })
  ipc.handle('jt-radio:voice', async (_e, key: unknown) => (typeof key === 'string' && key.length <= 80 ? client.voice(key) : null), { refuse: null })
}
