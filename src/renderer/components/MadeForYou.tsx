/**
 * DAILY MIXES on Home: the same mixes the phone lists, from homemini (GET /api/mixes via the
 * get-mobile-mixes IPC), resolved to this Mac's own files. "Make me a vibe" → POST /api/mixes/vibe.
 *
 * They are playlists (Brief 281). Jake, 2026-12-30: "its time to retire mixtapes as we know them
 * as the end all form for daily mixes. they need to be playlists. nothing else changes." So a mix
 * plays, skips and shuffles like one, and its page saves it as one (MixDetailView). From
 * 2026-10-22 until then this row drew them as cassettes with the tape rules. The tapes he made or
 * kept are in the sidebar's MIXTAPES.
 *
 * ⚠️ TWIN: JakeTunesMobile ios/JakeTunesMobile/DailyMixes.swift and MixesSection.swift (On Repeat
 *   is a playlist already, so its mix is left out on both).
 */
import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { vibeFailureLine } from '../../common/vibe-failure'
import { createPortal } from 'react-dom'
import { useLibrary } from '../context/LibraryContext'
import { useAudio } from '../hooks/useAudio'
import { useHomeItemMenus } from './HomeItemMenus'
import MixArtwork from './MixArtwork'
import Card from './Card'
import { isDailyMix, openMix, withDayOfMixes, type VibeMix as Mix } from '../utils/activeMix'
import type { Track } from '../types'
import '../styles/home-madeforyou.css'
import { noteStart } from '../listening'

// Cache-first paint across Home revisits (mirrors iOS MixesSection seeding from cache).
let sessionMixes: Mix[] | null = null
const AGAIN_MS = 10 * 60_000
const RETRY_MS = 60_000

const VIBE_PRESETS = ['Chill', 'Hype', 'Late night', 'Focus', 'Throwback', 'Sunny', 'Moody', 'Workout']

export default function MadeForYou() {
  const { state: lib, dispatch } = useLibrary()
  const { playTrack } = useAudio()
  // The Home's one menu host (HomeItemMenus).
  const menus = useHomeItemMenus()

  // Resolve backend track ids → the desktop's own Track objects (local files).
  const byId = useMemo(() => new Map(lib.tracks.map(t => [t.id, t])), [lib.tracks])
  const resolve = useCallback((ids: number[]): Track[] =>
    ids.map(id => byId.get(id)).filter((t): t is Track => !!t), [byId])

  const [mixes, setMixes] = useState<Mix[]>(sessionMixes || [])
  const [loading, setLoading] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [building, setBuilding] = useState(false)
  // Why the last vibe failed — said in the sheet, never silent (2026-11-03).
  const [vibeError, setVibeError] = useState<string | null>(null)
  const [custom, setCustom] = useState('')

  const loadMixes = useCallback(async () => {
    let got = false
    setLoading(true)
    try {
      const res = await window.electronAPI.getMobileMixes?.()
      if (res?.ok && res.mixes) {
        const built = res.mixes
          .map(m => ({ id: m.id, title: m.title, subtitle: m.subtitle, tracks: resolve(m.trackIds) }))
          .filter(m => isDailyMix(m) && m.tracks.length > 0)
        if (built.length) {
          got = true
          setMixes(prev => {
            const next = withDayOfMixes(prev, built)
            const same = next.length === prev.length && next.every((m, i) => m.id === prev[i].id)
            return (sessionMixes = same ? prev : next)
          })
        }
      }
    } catch { /* homemini away: what is here stays, and it is asked again */ }
    setLoading(false)
    return got
  }, [resolve])

  // Cache-first paint, then ask. Asked again when he comes back to the app and on a timer, so a
  // Home left open overnight has the new day's mixes, and one failed ask is not the last word.
  const load = useRef(loadMixes)
  load.current = loadMixes
  const ready = lib.tracks.length > 0
  useEffect(() => {
    if (!ready) return
    let timer = 0, askedAt = 0, stopped = false
    const ask = async (): Promise<void> => {
      window.clearTimeout(timer)
      askedAt = Date.now()
      const got = await load.current()
      if (!stopped) timer = window.setTimeout(() => { void ask() }, got ? AGAIN_MS : RETRY_MS)
    }
    const onFocus = (): void => { if (Date.now() - askedAt > RETRY_MS) void ask() }
    void ask()
    window.addEventListener('focus', onFocus)
    return () => { stopped = true; window.clearTimeout(timer); window.removeEventListener('focus', onFocus) }
  }, [ready])

  // Like any playlist, from the top.
  const playMix = useCallback((m: Mix) => {
    if (!m.tracks.length) return
    noteStart(m.tracks[0], { sel: 'mix', selId: m.id, from: 'home' })
    playTrack(m.tracks[0], m.tracks, 0, undefined, true)
  }, [playTrack])

  const pickVibe = useCallback(async (vibe: string) => {
    if (building) return
    setBuilding(true)
    setVibeError(null)
    try {
      const res = await window.electronAPI.getMobileVibeMix?.(vibe)
      if (res?.ok && res.mix) {
        const tracks = resolve(res.mix.trackIds)
        if (tracks.length) {
          const m: Mix = { id: res.mix.id, title: res.mix.title, subtitle: res.mix.subtitle, tracks }
          setMixes(prev => [m, ...prev.filter(p => p.id !== m.id)])
          setSheetOpen(false); setCustom('')
          playMix(m)
          return
        }
        setVibeError(vibeFailureLine('none-here'))
        return
      }
      setVibeError(vibeFailureLine(res?.error))
    } catch {
      // keep the sheet open for a retry, and say so
      setVibeError(vibeFailureLine(undefined))
    } finally { setBuilding(false) }
  }, [building, resolve, playMix])

  if (lib.tracks.length === 0) return null
  // Don't leave a hollow "Daily Mixes" chapter when the backend is down
  // or the day's mixes haven't arrived — the header with nothing under
  // it made Home look unfinished.
  if (!loading && mixes.length === 0) return null

  return (
    <section className="home-section home-mixes">
      <div className="home-section-header">
        <h2 className="home-section-title">Daily Mixes</h2>
        <button type="button" className="home-mixes-vibe-btn" onClick={() => { setVibeError(null); setSheetOpen(true) }} disabled={building}>
          <span className="home-mixes-spark" aria-hidden="true">✦</span> Make me a vibe
        </button>
      </div>

      {/* V7 — click opens, ▶ plays (components/Card.tsx); right-click is the playlist menu;
          drag carries its songs in order. */}
      {mixes.length > 0 && (
        <div className="home-mixes-row">
          {mixes.map((m) => {
            const open = (): void => { openMix(m, lib.currentView); dispatch({ type: 'SET_VIEW', view: 'mix-detail' }) }
            return (
              <Card
                key={m.id}
                kind="mix"
                name={m.title}
                className="home-mix-cell home-mix-card"
                artClassName="home-mix-art"
                onOpen={open}
                onPlay={() => playMix(m)}
                onMenu={(e) => menus?.openPlaylistMenu(e, m.title, m.tracks, open)}
                // Drag the mix — its songs in the mix's order — onto Up Next
                // or a playlist, like any run of library songs (2026-10-20).
                dragIds={() => m.tracks.map((t) => t.id)}
                title={m.subtitle ? `${m.title} — ${m.subtitle}` : `${m.title} · ${m.tracks.length} songs`}
                art={<>
                  <MixArtwork tracks={m.tracks} />
                  <div className="home-mix-scrim" aria-hidden="true" />
                  <div className="home-mix-title">{m.title}</div>
                </>}
              />
            )
          })}
        </div>
      )}
      {loading && mixes.length === 0 && (
        <div className="home-mixes-loading">Making today’s mixes…</div>
      )}

      {sheetOpen && createPortal(
        <div className="home-vibe-backdrop" onClick={() => !building && setSheetOpen(false)}>
          <div className="home-vibe-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label="Make me a vibe">
            <div className="home-vibe-title">What are you in the mood for?</div>
            <div className="home-vibe-chips">
              {VIBE_PRESETS.map(p => (
                <button key={p} className="home-vibe-chip" disabled={building} onClick={() => void pickVibe(p)}>{p}</button>
              ))}
            </div>
            <div className="home-vibe-custom">
              <input
                className="home-vibe-input"
                placeholder="or describe a vibe…"
                value={custom}
                disabled={building}
                onChange={e => setCustom(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && custom.trim()) void pickVibe(custom.trim()) }}
                autoFocus
              />
              <button
                className="home-vibe-go"
                disabled={building || !custom.trim()}
                onClick={() => custom.trim() && void pickVibe(custom.trim())}
              >Go</button>
            </div>
            {building
              ? <div className="home-vibe-building">Building your set…</div>
              : (
                <>
                  {vibeError && <div className="home-vibe-error" role="status">{vibeError}</div>}
                  <button className="home-vibe-cancel" onClick={() => setSheetOpen(false)}>Cancel</button>
                </>
              )}
          </div>
        </div>,
        document.body,
      )}
    </section>
  )
}
