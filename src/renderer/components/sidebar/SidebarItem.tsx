import { ReactNode, useState, useCallback } from 'react'
import { setAlbumDragPayload } from '../../utils/trackDrag'

interface Props {
  label: string
  icon?: ReactNode
  selected?: boolean
  indicator?: string
  highlight?: string          // amber/orange row background color
  onClick: () => void
  /** Optional second gesture (playlist rows: play from the top). The
   *  single click still runs first — double-click never replaces it. */
  onDoubleClick?: () => void
  droppable?: boolean
  onDrop?: (trackIds: number[]) => void
  /** 4.4.0: extra className on the row — used for the WJLR Picks
   *  featured-section treatment. */
  className?: string
  /** Small right-aligned count (an iPod's list: "812"). */
  badge?: string
  /** A quieter second part after the label ("Top 1000" on the Original's row). */
  detail?: string
  /** Wrap a long name onto a second line instead of cutting it off (iPod rows:
   *  Jake's iPod names must never clip). */
  wrap?: boolean
  /** A persistent trailing control on the row (its own click, never the
   *  row's). The Download row's door to the Downloads panel: always shown;
   *  `badge` inside it only while there is something to count. */
  door?: { onClick: () => void; title: string; icon: ReactNode; badge?: string; /** The count is of failures: drawn red. */ alert?: boolean }
  /** 2026-09-02: make the row a DRAG SOURCE carrying this whole list —
   *  a playlist dragged onto another playlist brings every song. */
  dragTrackIds?: number[]
}

export default function SidebarItem({ label, icon, selected, indicator, highlight, onClick, onDoubleClick, droppable, onDrop, className, badge, detail, wrap, door, dragTrackIds }: Props) {
  const [dragOver, setDragOver] = useState(false)

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (!droppable) return
    if (e.dataTransfer.types.includes('application/jaketunes-tracks')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setDragOver(true)
    }
  }, [droppable])

  const handleDragLeave = useCallback(() => {
    setDragOver(false)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    setDragOver(false)
    if (!droppable || !onDrop) return
    e.preventDefault()
    const raw = e.dataTransfer.getData('application/jaketunes-tracks')
    if (!raw) return
    try {
      const ids: number[] = JSON.parse(raw)
      if (Array.isArray(ids) && ids.length > 0) {
        onDrop(ids)
      }
    } catch { /* ignore bad data */ }
  }, [droppable, onDrop])

  const cls = [
    'sidebar-item',
    selected ? 'sidebar-item--selected' : '',
    highlight ? 'sidebar-item--highlight' : '',
    highlight && selected ? 'sidebar-item--highlight-selected' : '',
    dragOver ? 'sidebar-item--dragover' : '',
    wrap ? 'sidebar-item--wrap' : '',
    className || '',
  ].filter(Boolean).join(' ')

  const highlightStyle = highlight
    ? selected
      ? { background: '#fff', color: highlight } as React.CSSProperties
      : { background: `linear-gradient(180deg, ${highlight}, ${highlight}dd)`, color: '#fff' } as React.CSSProperties
    : undefined

  return (
    <li
      className={cls}
      style={highlightStyle}
      onClick={onClick}
      onDoubleClick={onDoubleClick ? () => { window.getSelection()?.removeAllRanges(); onDoubleClick() } : undefined}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      draggable={!!dragTrackIds && dragTrackIds.length > 0}
      onDragStart={dragTrackIds && dragTrackIds.length > 0 ? (e) => setAlbumDragPayload(e, dragTrackIds) : undefined}
    >
      {icon && <span className="sidebar-item-icon">{icon}</span>}
      <span className="sidebar-item-label"><span className="sidebar-item-name">{label}{detail && <span className="sidebar-item-detail"> · {detail}</span>}</span></span>
      {badge && <span className="sidebar-item-badge">{badge}</span>}
      {door && (
        <button type="button" className={`sidebar-item-door${door.badge ? ' sidebar-item-door--counted' : ''}`} title={door.title} aria-label={door.title} onClick={(e) => { e.stopPropagation(); door.onClick() }}>
          {door.badge && <span className={`sidebar-item-badge sidebar-item-door-badge${door.alert ? ' sidebar-item-door-badge--alert' : ''}`}>{door.badge}</span>}
          <span className="sidebar-item-door-icon" aria-hidden="true">{door.icon}</span>
        </button>
      )}
    </li>
  )
}
