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
 *
 * On Jake's iPod photo (2026-12-13; Jake: "put the screen on this image and
 * really blend it in so it looks like its on that ipod. and make it bigger and
 * take up more space"): when this Mac has the photo (main/ipod-menu-photo.ts,
 * never in the repo), the page shows it as tall as it fits, and the same menu
 * is drawn into its LCD, placed by percentages of the photo (common/ipod-menu.ts
 * lcdBox) so it scales with it, in the LCD's own colours. Five or so rows show,
 * as on the iPod; more scroll inside the screen with the highlight kept in view.
 * No photo: the drawn screen above.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useLibrary } from '../context/LibraryContext'
import { useKeyLayer } from '../hooks/useKeyboard'
import { focusStateOf } from '../keyboard'
import { eventKeyName } from '../../common/keymap'
import { ipodMenuKey, ipodMenuRows, keepInView, lcdBox, menuHighlight } from '../../common/ipod-menu'
import { lastMenuIpod, rememberMenuIpod, useKnownIpods, type KnownIpodRow } from '../ipodMenu'
import { useIpodMenuPhoto } from '../ipodMenuPhoto'
import type { SmartPlaylistId } from '../types'
import '../styles/ipod-menu.css'

function Arrow() {
  return (
    <svg className="ipod-menu-arrow" width="7" height="11" viewBox="0 0 7 11" aria-hidden="true">
      <path d="M1.5 1.5 5.5 5.5 1.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

const LCD = lcdBox()
/** The screen's place on the photo; the corner in the photo's own width (its container). */
const ON_PHOTO: CSSProperties = { left: LCD.left, top: LCD.top, width: LCD.width, height: LCD.height, borderRadius: `${LCD.radiusCqw}cqw` }

export default function IpodMenuView() {
  const { dispatch } = useLibrary()
  const photo = useIpodMenuPhoto()
  const listRef = useRef<HTMLUListElement>(null)
  const rows = ipodMenuRows(useKnownIpods())
  const [at, setAt] = useState(() => menuHighlight(rows, lastMenuIpod()))
  // The list can arrive after the first frame (homemini's answer): keep the highlight on a row.
  useEffect(() => { setAt((i) => (rows.length ? Math.min(i, rows.length - 1) : 0)) }, [rows.length])

  // The highlighted row stays whole inside the screen (the list scrolls, never the page).
  useLayoutEffect(() => {
    const list = listRef.current
    const li = list?.children[at] as HTMLElement | undefined
    if (!list || !li) return
    const next = keepInView({ rowTop: li.offsetTop, rowHeight: li.offsetHeight, scrollTop: list.scrollTop, viewHeight: list.clientHeight })
    if (next !== list.scrollTop) list.scrollTop = next
  }, [at, photo, rows.length])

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

  // Still asking this Mac for the photo (one IPC, once a session): nothing yet, so the
  // drawn screen never flashes before the photo.
  if (photo === undefined) return <div className="ipod-menu-page" />

  const screen = (
    <section className={`ipod-menu-screen${photo ? ' ipod-menu-screen--on-photo' : ''}`} style={photo ? ON_PHOTO : undefined} aria-label="iPod">
      <header className="ipod-menu-titlebar">
        <span className="ipod-menu-play" aria-hidden="true" />
        <h1 className="ipod-menu-title">iPod</h1>
        <span className="ipod-menu-battery" aria-hidden="true"><span /></span>
      </header>
      <ul className="ipod-menu-rows" role="listbox" aria-label="iPods" ref={listRef}>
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
  )

  return photo ? (
    <div className="ipod-menu-page ipod-menu-page--photo">
      <div className="ipod-photo">
        <img className="ipod-photo-img" src={photo} alt="" draggable={false} />
        {screen}
      </div>
    </div>
  ) : (
    <div className="ipod-menu-page">{screen}</div>
  )
}
