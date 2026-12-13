/**
 * JakeTunes Radio, the live instance (2026-12-13). The player is
 * jtRadioEngine.ts; this wires it to the window: homemini through the
 * 'jt-radio:*' IPC (main/ipc/jaketunes-radio-ipc.ts), plain <audio> elements on
 * the same ipod-audio:// path the library plays from (a song not on this Mac
 * streams from homemini, lossless), and the window's clock.
 *
 * The radio page (views/RadioView.tsx) tunes and turns it off; the bridge
 * (components/JakeTunesRadioBridge.tsx) follows Jake's volume and turns it off
 * when the library starts playing.
 */
import { useSyncExternalStore } from 'react'
import { createRadioEngine, type RadioAudio, type RadioSnapshot } from './jtRadioEngine.ts'

let musicRoot: string | null = null

export const jtRadio = createRadioEngine({
  fetchStation: async (id) => (await window.electronAPI.jtRadioStation?.(id)) ?? { ok: false, reason: 'unreachable' },
  makeAudio: () => new Audio() as unknown as RadioAudio,
  urlFor: async (row) => {
    if (!row.path) return null
    if (musicRoot === null) musicRoot = await window.electronAPI.getMusicLibraryPath().catch(() => '')
    return 'ipod-audio://' + encodeURIComponent((musicRoot || '') + row.path.replace(/:/g, '/'))
  },
  now: () => Date.now(),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (h) => window.clearTimeout(h),
})

export function useJtRadio(): RadioSnapshot {
  return useSyncExternalStore(jtRadio.subscribe, jtRadio.snapshot)
}
