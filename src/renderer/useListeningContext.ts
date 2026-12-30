/**
 * The watcher (Brief 278): App mounts it once. It reads playback state and writes none of it, holds no
 * React state, so it never draws anything again, and does arithmetic only. It lives outside the
 * protected player files, like fullsetResume.ts.
 */
import { useEffect, useRef } from 'react'
import { usePlayback } from './context/PlaybackContext'
import { finishListening, listeningOn, lookAtPlayer, whenListeningStarts } from './listening'

type Playback = ReturnType<typeof usePlayback>['state']
function look({ pb, fade }: { pb: Playback; fade: number }): void {
  lookAtPlayer({
    id: pb.nowPlaying?.id ?? null, playing: pb.isPlaying, pos: pb.position, dur: pb.duration,
    queue: pb.queue, index: pb.queueIndex, shuffle: pb.shuffle, repeat: pb.repeat, plays: pb.recentlyPlayed, crossfade: fade,
  })
}

export function useListeningContext(crossfade: { enabled: boolean; seconds: number }): void {
  const { state: pb } = usePlayback()
  const fade = crossfade.enabled ? crossfade.seconds : 0
  const seen = useRef({ pb, fade })
  seen.current = { pb, fade }
  useEffect(() => {
    if (!listeningOn()) return
    look({ pb, fade })
  }, [pb, fade])
  useEffect(() => whenListeningStarts(() => look(seen.current)), [])
  // Quitting (main waits for the fade), and a reload of the page.
  useEffect(() => {
    window.addEventListener('pagehide', finishListening)
    const off = window.electronAPI.onAppQuitFade?.(finishListening)
    return () => { window.removeEventListener('pagehide', finishListening); off?.() }
  }, [])
}
