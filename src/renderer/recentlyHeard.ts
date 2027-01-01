/**
 * Watches the player for a song that was really listened to (common/recently-heard.ts). App mounts
 * it once. Like useListeningContext it reads playback, writes none of it and draws nothing.
 */
import { useEffect, useRef } from 'react'
import { usePlayback } from './context/PlaybackContext'
import { lookForHeard, NO_WATCH } from '../common/recently-heard'
import { noteHeardHere } from './playsElsewhere'

export function useRecentlyHeard(): void {
  const { state: pb } = usePlayback()
  const watch = useRef(NO_WATCH)
  useEffect(() => {
    const id = pb.nowPlaying?.id ?? null
    const r = lookForHeard(watch.current, { id, playing: pb.isPlaying, pos: pb.position, dur: pb.duration })
    watch.current = r.watch
    if (r.now && id !== null) noteHeardHere(id)
  }, [pb.nowPlaying?.id, pb.isPlaying, pb.position, pb.duration])
}
