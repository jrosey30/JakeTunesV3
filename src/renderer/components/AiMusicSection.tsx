/**
 * Preferences › AI: recordings with real evidence of AI (common/ai-music.ts). Play to hear one, Why?
 * for the reasons and their sources, Keep takes it off the list for good (every Mac), Delete is the same delete as everywhere, asked first.
 * This is the only place it shows: no badge, no message.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { useAudio } from '../hooks/useAudio'
import { noteStart } from '../listening'
import {
  AI_MUSIC_AWAY, AI_MUSIC_HEADING, AI_MUSIC_INTRO, AI_MUSIC_NOT_SAVED, AI_MUSIC_WHY_WORDS, aiMusicKeptLine, aiMusicReasons, aiMusicStatus, type AiMusicFlag, type AiMusicList,
} from '../../common/ai-music'
import type { Track } from '../types'
import DeleteSongsDialog from './DeleteSongsDialog'
import '../styles/ai-music.css'

export default function AiMusicSection(): JSX.Element {
  const { state: lib } = useLibrary()
  const { playTrack } = useAudio()
  const [list, setList] = useState<AiMusicList | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [showKept, setShowKept] = useState(false)
  const [deleting, setDeleting] = useState<number | null>(null)
  const [why, setWhy] = useState<number | null>(null)

  const [saving, setSaving] = useState(false)
  const asked = useRef(0)

  const load = useCallback(async () => {
    const mine = ++asked.current
    const r = await window.electronAPI.aiMusicGet?.().catch(() => null)
    if (mine !== asked.current) return   // a newer answer is on its way
    if (r?.ok && r.list) { setList(r.list); setNote(null) } else setNote(AI_MUSIC_AWAY)
  }, [])
  useEffect(() => { void load() }, [load])

  // A song that has left the library leaves the list with it.
  const byId = useMemo(() => {
    const ids = new Set([...(list?.flagged.map((f) => f.id) ?? []), ...(list?.kept ?? [])])
    return new Map(lib.tracks.filter((t) => ids.has(t.id)).map((t): [number, Track] => [t.id, t]))
  }, [list, lib.tracks])
  const flagged = useMemo(() => (list?.flagged ?? []).filter((f) => byId.has(f.id)), [list, byId])
  const kept = useMemo(() => (list?.kept ?? []).filter((id) => byId.has(id)), [list, byId])

  // One at a time, and never the second click of a double one: the next song has slid under it by then.
  const keep = useCallback(async (clicks: number, id: number, yes: boolean) => {
    if (clicks > 1) return
    setSaving(true)
    const r = await window.electronAPI.aiMusicKeep?.({ id, keep: yes }).catch(() => null)
    if (r?.ok) await load()
    else setNote(AI_MUSIC_NOT_SAVED)
    setSaving(false)
  }, [load])

  const play = (t: Track): void => {
    noteStart(t, { sel: 'song', from: 'suggestions' })
    playTrack(t, [t], 0, undefined, true)
  }

  const row = (t: Track, f: AiMusicFlag | null, actions: JSX.Element): JSX.Element => (
    <li key={t.id} className="ai-music-row">
      <button type="button" className="imp-btn ai-music-btn" onClick={() => play(t)}>Play</button>
      <div className="ai-music-text">
        <div className="ai-music-title">{t.title}</div>
        <div className="ai-music-sub">{[t.artist, t.album !== t.title ? t.album : ''].filter(Boolean).join(' · ')}</div>
        {f && (
          <div className="ai-music-sub">
            {AI_MUSIC_WHY_WORDS[f.why]}.{' '}
            <button type="button" className="ai-music-link" aria-expanded={why === f.id} onClick={() => setWhy((w) => (w === f.id ? null : f.id))}>{why === f.id ? 'Hide' : 'Why?'}</button>
          </div>
        )}
        {f && why === f.id && (
          <ul className="ai-music-reasons">
            {aiMusicReasons(f).map((r) => (
              <li key={r.text}>{r.text}{r.url && <>{' '}<button type="button" className="ai-music-link" onClick={() => void window.electronAPI.openExternalUrl(r.url!)}>{r.source}</button></>}</li>
            ))}
          </ul>
        )}
      </div>
      {actions}
    </li>
  )

  return (
    <section className="ai-music" aria-label={AI_MUSIC_HEADING}>
      <div className="ai-music-heading">{AI_MUSIC_HEADING}</div>
      <p className="imp-help">{AI_MUSIC_INTRO}</p>
      {list && <p className="ai-music-status">{aiMusicStatus(flagged.length, list, list.flagged.length - flagged.length)}</p>}
      {note && <p className="imp-help" role="status">{note}</p>}
      {flagged.length > 0 && (
        <ul className="ai-music-list">
          {flagged.map((f) => row(byId.get(f.id)!, f, (
            <div className="ai-music-actions">
              <button type="button" className="imp-btn ai-music-btn" disabled={saving} onClick={(e) => void keep(e.detail, f.id, true)}>Keep</button>
              <button type="button" className="imp-btn ai-music-btn" disabled={saving} onClick={(e) => { if (e.detail <= 1) setDeleting(f.id) }}>Delete…</button>
            </div>
          )))}
        </ul>
      )}
      {kept.length > 0 && (
        <p className="imp-help">
          {aiMusicKeptLine(kept.length)}.{' '}
          <button type="button" className="ai-music-link" onClick={() => setShowKept((v) => !v)}>{showKept ? 'Hide' : 'Show'}</button>
        </p>
      )}
      {showKept && kept.length > 0 && (
        <ul className="ai-music-list">
          {kept.map((id) => row(byId.get(id)!, null, (
            <div className="ai-music-actions">
              <button type="button" className="imp-btn ai-music-btn" disabled={saving} onClick={(e) => void keep(e.detail, id, false)}>Put Back</button>
            </div>
          )))}
        </ul>
      )}
      {deleting !== null && <DeleteSongsDialog ids={[deleting]} onClose={() => setDeleting(null)} />}
    </section>
  )
}
