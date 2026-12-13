/**
 * The playlists on one iPod, on that iPod's page (2026-12-13). Jake: "sub
 * playlists need a new way of appearing on the ipod page subtly but easy to
 * find". They used to fold out under the iPod's sidebar row (2026-11-14), which
 * left with the iPODS section (common/ipod-menu.ts).
 *
 * One quiet line under the page's header: small names with thin dots between
 * them, in the order the iPod shows them (the defaults, On-The-Go, then the
 * rest as homemini serves them; common/ipod-menu.ts ipodSubPlaylists). A name
 * opens that playlist's page (views/IpodPlaylistView.tsx). Songs dropped on one
 * of Jake's own are asked about as everywhere else (ipodPlaylistAdd.ts). "New
 * Playlist…" at the end makes one of his own on this iPod. No playlists: no line.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLibrary } from '../context/LibraryContext'
import {
  createIpodPlaylist, rememberIpod, setOpenIpodPlaylist, useIpodDefaults, useIpodPlaylists,
} from '../ipodPlaylists'
import { askToAddToIpodPlaylist } from '../ipodPlaylistAdd'
import { checkPlaylistName } from '../../common/ipod-playlists-view'
import { ipodSubPlaylists } from '../../common/ipod-menu'
import { TRACK_DRAG_TYPE } from '../utils/trackDrag'
import { setNotice } from '../activity'
import type { KnownIpodRow } from '../ipodMenu'
import '../styles/ipod-menu.css'

export default function IpodPlaylistLine({ ipod }: { ipod: KnownIpodRow }) {
  const { state: lib, dispatch } = useLibrary()
  const { device, ipodName, setName, ipodIds } = ipod
  const stored = useIpodPlaylists(device, ipodName)
  const defaults = useIpodDefaults(device, lib.tracks, ipodIds, setName, true)
  const defaultNames = useMemo(() => defaults.map((d) => d.name), [defaults])
  // The playlist page and "Add to iPod Playlist" check a new name against these.
  useEffect(() => { rememberIpod({ device, ipodName, setName, ipodIds, defaultNames }) }, [device, ipodName, setName, ipodIds, defaultNames])
  const items = useMemo(() => ipodSubPlaylists(defaults, stored.rows), [defaults, stored.rows])

  const [naming, setNaming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (naming !== null) inputRef.current?.focus() }, [naming])

  const show = (id: string): void => {
    setOpenIpodPlaylist(device, id)
    dispatch({ type: 'SET_VIEW', view: 'ipod-playlist' })
  }
  const create = async (): Promise<void> => {
    if (naming === null) return
    const check = checkPlaylistName(naming, ipodName, { defaults: defaultNames, others: stored.rows.map((p) => p.name) })
    if (!check.ok) { setError(check.error); return }
    setNaming(null)
    setError(null)
    const r = await createIpodPlaylist({ device, ipodName, name: check.name, trackIds: [], defaults: defaultNames })
    if (!r.ok) { setNotice(r.error, { kind: 'error', durationMs: 5000 }); return }
    show(r.id)
  }

  if (!items.length) return null

  return (
    <nav className="ipod-playlist-line" aria-label={`Playlists on ${ipodName}`}>
      {items.map((p, i) => {
        const own = stored.rows.find((s) => s.id === p.id && s.source === 'jake')
        return (
          <span key={p.id} className="ipod-playlist-line-item">
            {i > 0 && <span className="ipod-playlist-line-dot" aria-hidden="true">·</span>}
            <button
              type="button"
              className={`ipod-playlist-line-name${p.waiting ? ' ipod-playlist-line-name--waiting' : ''}${p.held ? ' ipod-playlist-line-name--held' : ''}`}
              title={p.held ? 'Needs an answer' : undefined}
              onClick={() => show(p.id)}
              onDragOver={own ? (e) => { if (e.dataTransfer.types.includes(TRACK_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } } : undefined}
              onDrop={own ? (e) => {
                e.preventDefault()
                let ids: number[] = []
                try { ids = (JSON.parse(e.dataTransfer.getData(TRACK_DRAG_TYPE)) as unknown[]).map(Number).filter((n) => Number.isInteger(n)) } catch { ids = [] }
                if (ids.length) void askToAddToIpodPlaylist({ device, ipodName, ipodIds, playlist: own, trackIds: ids, library: lib.tracks })
              } : undefined}
            >
              {p.name}
            </button>
          </span>
        )
      })}
      <span className="ipod-playlist-line-item">
        <span className="ipod-playlist-line-dot" aria-hidden="true">·</span>
        {naming === null ? (
          <button type="button" className="ipod-playlist-line-name ipod-playlist-line-new" onClick={() => { setNaming(''); setError(null) }}>
            New Playlist…
          </button>
        ) : (
          <input
            ref={inputRef}
            className="ipod-playlist-line-input"
            aria-label={`New playlist on ${ipodName}`}
            placeholder="Name"
            value={naming}
            maxLength={80}
            onChange={(e) => { setNaming(e.target.value); setError(null) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); void create() }
              // Escape only cancels the name: not the page's Back, not the search.
              if (e.key === 'Escape') { e.stopPropagation(); setNaming(null); setError(null) }
            }}
            onBlur={() => { if (!naming.trim()) { setNaming(null); setError(null) } }}
          />
        )}
      </span>
      {error && <span className="ipod-playlist-line-error" role="alert">{error}</span>}
    </nav>
  )
}
