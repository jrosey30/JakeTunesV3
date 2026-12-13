/**
 * JakeTunes Radio and the rest of the app (2026-12-13). Mounted once in
 * MainContent, so the radio keeps playing on any page. Draws nothing.
 *
 * - The radio plays at Jake's volume (the slider; mute is 0).
 * - Leaving the radio: the library starting to play (Play, a double-click, a
 *   media key, DJ Mode), a Record Shop preview or a concert snippet turns the
 *   radio off. Tuning in pauses the library first (views/RadioView.tsx), so the
 *   two never sound together.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { usePlayback } from '../context/PlaybackContext'
import { jtRadio } from '../jtRadio'
import { subscribePreview, getPreviewSnapshot } from '../previewPlayer'
import { subscribeSnippet, snippetPlaying } from '../concertSnippet'

const previewPlaying = (): string | null => getPreviewSnapshot().playingId

export default function JakeTunesRadioBridge(): null {
  const { state } = usePlayback()

  useEffect(() => { jtRadio.setVolume(state.volume) }, [state.volume])

  const nowId = state.nowPlaying?.id ?? null
  const last = useRef({ playing: state.isPlaying, id: nowId })
  useEffect(() => {
    const was = last.current
    last.current = { playing: state.isPlaying, id: nowId }
    if (state.isPlaying && (!was.playing || was.id !== nowId)) jtRadio.stop()
  }, [state.isPlaying, nowId])

  const preview = useSyncExternalStore(subscribePreview, previewPlaying)
  const snippet = useSyncExternalStore(subscribeSnippet, snippetPlaying)
  useEffect(() => { if (preview !== null || snippet !== null) jtRadio.stop() }, [preview, snippet])

  return null
}
