/**
 * The iPod menu (2026-12-13, common/ipod-menu.ts). Jake: "move ipod section
 * under radio. just call it iPod. and from there it is an interactive menu that
 * brings you to each ipod playlist as we know them today".
 *
 * Drawn as an iPod mini's own screen (the grey LCD of components/IpodDrawing.tsx,
 * in pix Chicago): a title bar that says iPod, then one row per iPod list, in
 * the order the old iPODS section had, each with its arrow. The Top 1000 is
 * not here: it keeps its own sidebar row.
 *
 * ↑/↓ move the highlight and stop at the ends, Return or → opens, as the click
 * wheel does; the mouse moves the same highlight. Keys go through the keyboard
 * host (hooks/useKeyboard.ts), never a listener of this page's own. Opening an
 * iPod is a normal navigation, so Back (the pill, ⌘[, or ← / Delete / Escape on
 * the iPod's page, hooks/useIpodMenuBack.ts) comes back here, on that iPod.
 */
import { useEffect, useState } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { useKeyLayer } from '../hooks/useKeyboard'
import { focusStateOf } from '../keyboard'
import { eventKeyName } from '../../common/keymap'
import { ipodMenuKey, ipodMenuRows, menuHighlight } from '../../common/ipod-menu'
import { lastMenuIpod, rememberMenuIpod, useKnownIpods, type KnownIpodRow } from '../ipodMenu'
import type { SmartPlaylistId } from '../types'
import '../styles/ipod-menu.css'

function Arrow() {
  return (
    <svg className="ipod-menu-arrow" width="7" height="11" viewBox="0 0 7 11" aria-hidden="true">
      <path d="M1.5 1.5 5.5 5.5 1.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

export default function IpodMenuView() {
  const { dispatch } = useLibrary()
  const rows = ipodMenuRows(useKnownIpods())
  const [at, setAt] = useState(() => menuHighlight(rows, lastMenuIpod()))
  // The list can arrive after the first frame (homemini's answer): keep the highlight on a row.
  useEffect(() => { setAt((i) => (rows.length ? Math.min(i, rows.length - 1) : 0)) }, [rows.length])

  const open = (row: KnownIpodRow | undefined): void => {
    if (!row) return
    rememberMenuIpod(row.device)
    if (row.everything) { dispatch({ type: 'SET_VIEW', view: 'songs' }); return }
    dispatch({ type: 'VIEW_SMART_PLAYLIST', id: row.playlistId as SmartPlaylistId })
  }

  useKeyLayer('ipod-menu', rows.length > 0, (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    if (focusStateOf(e.target) !== 'none') return
    const k = ipodMenuKey(eventKeyName(e), at, rows.length)
    if (k.kind === 'none') return
    e.preventDefault()
    if (k.kind === 'move') setAt(k.at)
    else open(rows[k.at])
    return true
  })

  return (
    <div className="ipod-menu-page">
      <section className="ipod-menu-screen" aria-label="iPod">
        <header className="ipod-menu-titlebar">
          <span className="ipod-menu-play" aria-hidden="true" />
          <h1 className="ipod-menu-title">iPod</h1>
          <span className="ipod-menu-battery" aria-hidden="true"><span /></span>
        </header>
        <ul className="ipod-menu-rows" role="listbox" aria-label="iPods">
          {rows.map((row, i) => (
            <li
              key={row.device}
              role="option"
              aria-selected={i === at}
              className={`ipod-menu-row${i === at ? ' ipod-menu-row--on' : ''}`}
              onMouseEnter={() => setAt(i)}
              onClick={() => open(row)}
            >
              <span className="ipod-menu-name">{row.name}</span>
              <Arrow />
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
