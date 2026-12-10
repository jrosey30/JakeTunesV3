import { useEffect, useState } from 'react'
import { UNKNOWN_IPOD } from '../../common/sync-progress-model'

/** The id of the iPod plugged in now: UNKNOWN_IPOD = one with no id, null = none, undefined = not asked yet. */
export function usePluggedIpodId(): string | null | undefined {
  const [id, setId] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let seq = 0
    const ask = (): void => {
      const mine = ++seq
      const answer = (next: string | null): void => { if (mine === seq) setId(next) }
      const asked = window.electronAPI.getIpodDevice?.()
      if (!asked) { answer(null); return }
      asked
        .then((r) => answer(r.ok && !r.mounted ? null : r.identity?.status === 'known' ? r.identity.device.id : UNKNOWN_IPOD))
        .catch(() => answer(UNKNOWN_IPOD))
    }
    ask()
    const off = window.electronAPI.onIpodDeviceChanged?.(ask)
    const offVolumes = window.electronAPI.onIpodVolumesChanged?.(ask)   // a fast swap: no eject is ever seen
    window.addEventListener('jaketunes-ipod-mounted', ask)
    window.addEventListener('jaketunes-ipod-ejected', ask)
    return () => {
      seq = -1
      off?.()
      offVolumes?.()
      window.removeEventListener('jaketunes-ipod-mounted', ask)
      window.removeEventListener('jaketunes-ipod-ejected', ask)
    }
  }, [])
  return id
}
