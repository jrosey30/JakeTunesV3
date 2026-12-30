/**
 * The Record Store (Brief 273; the picture Jake approved 2026-12-22): records
 * ChatGPT picks every Friday. A front table of six with the reason for each,
 * then a shelf for each iPod (what he saves there goes on that iPod too), then the
 * rest in Jake's own bins (click one for its reason), then Past weeks.
 * homemini decides what is in it (common/record-store-doc.ts); nothing here downloads until Save.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { useEscape } from '../hooks/useKeyboard'
import { useLibrary } from '../context/LibraryContext'
import { getPreviewSnapshot, subscribePreview, togglePreview } from '../previewPlayer'
import { PlayIcon, PauseIcon, CloseIcon } from '../components/TransportIcons'
import UndoToast from '../components/UndoToast'
import AlbumSaveButton from './DownloadStore/AlbumSaveButton'
import OfferButtons from './DownloadStore/OfferButtons'
import { enqueue, getQueue, queueKey, subscribeQueue, trackQueryId, type QResult } from './DownloadStore/downloadQueue'
import { albumSaveButton } from '../../common/shop-save-button'
import { SHOP_WORDS } from '../../common/shop-names'
import { countOwned, isOwned } from '../../common/store-owned'
import { layOut, storeLine, weekWords, without, type StorePage, type StoreRecord } from '../../common/record-store-doc'
import '../styles/activity-sheet.css'
import '../styles/record-store.css'
import { noteAct } from '../listening'

/** The store as last seen, so coming back to it paints at once, and what was turned down since. */
let kept: StorePage | null = null
const away = new Set<string>()

const songJob = (r: StoreRecord): QResult => ({
  kind: 'query', source: 'qobuz', mediaType: 'track', id: trackQueryId(r.artist, r.title),
  desc: `${r.title} — ${r.artist}`, artist: r.artist, title: r.title, askedArtist: r.artist,
})

/** An iPod's pick goes on that iPod: homemini's to do, once the song is in the library. */
const tellSaved = (r: StoreRecord): void => {
  noteAct('save', [r.id], { from: 'store' })
  if (r.ipodId) void window.electronAPI.recordStoreSaved?.(r.id).catch(() => false)
}

/** Save for a song: the button follows its download, like Save album's. */
function SongSaveButton({ record, onSave }: { record: StoreRecord; onSave: () => void }): JSX.Element {
  const queue = useSyncExternalStore(subscribeQueue, getQueue)
  const job = songJob(record)
  const item = queue.find((q) => q.key === queueKey(job))
  const b = albumSaveButton(item?.status)
  return (
    <>
      <button type="button" className="rs-save" disabled={!b.clickable} title={b.failed ? (item?.primary || 'Try again') : 'Save to your library'}
        onClick={() => { onSave(); enqueue(job, { askAgain: true }) }}>
        {item && item.status !== 'canceled' ? b.label : SHOP_WORDS.save}
      </button>
      {b.failed && <OfferButtons jobKey={item?.key} compact className="rs-offer" />}
    </>
  )
}

interface CardProps {
  record: StoreRecord
  big?: boolean
  /** How many of its songs are in the library. */
  have: number
  onNotForMe: (r: StoreRecord) => void
  /** A small record opens bigger, with the reason. */
  onOpen?: (r: StoreRecord) => void
}

function Card({ record: r, big, have, onNotForMe, onOpen }: CardProps): JSX.Element {
  const owned = isOwned(r.type, have, r.trackCount)
  const preview = useSyncExternalStore(subscribePreview, getPreviewSnapshot)
  const playing = preview.playingId === r.id
  const sample = r.sampleTitle || r.title
  return (
    <article className={big ? 'rs-card rs-card--big' : 'rs-card'} aria-label={`${r.title} by ${r.artist}`}>
      <div className="rs-art">
        <span className="rs-art-none" aria-hidden="true">♪</span>
        {r.artUrl && <img src={r.artUrl} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
        {onOpen && <button type="button" className="rs-open" aria-label={`About ${r.title}`} title="Why it’s here" onClick={() => onOpen(r)} />}
        {r.previewUrl && (
          <button type="button" className="rs-play" aria-label={playing ? 'Stop' : `Play 30 seconds of ${sample}`} title={playing ? 'Stop' : `Play 30 seconds of ${sample}`}
            onClick={() => togglePreview(r.id, r.previewUrl!, sample, r.sampleArtist || r.artist)}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        )}
      </div>
      <div className="rs-words">
        <div className="rs-kind">{r.type}{r.year ? ` · ${r.year}` : ''}</div>
        <h3 className="rs-title">{onOpen ? <button type="button" className="rs-title-open" title="Why it’s here" onClick={() => onOpen(r)}>{r.title}</button> : r.title}</h3>
        <div className="rs-artist">{r.artist}</div>
        {big && r.why && <p className="rs-why">{r.why}</p>}
        {!owned && have > 0 && !!r.trackCount && <div className="rs-have">You have {have} of {r.trackCount}</div>}
        <div className="rs-buttons">
          {owned
            ? <span className="rs-owned">In your library</span>
            : r.type === 'album'
              ? <AlbumSaveButton artist={r.artist} album={r.title} surface="for-you" className="rs-save" offerClassName="rs-offer" onSave={() => tellSaved(r)} />
              : <SongSaveButton record={r} onSave={() => tellSaved(r)} />}
          {!owned && (big
            ? <button type="button" className="rs-nope" onClick={() => onNotForMe(r)}>Not for me</button>
            : <button type="button" className="rs-nope rs-nope--x" aria-label="Not for me" title="Not for me" onClick={() => onNotForMe(r)}><CloseIcon /></button>)}
        </div>
      </div>
    </article>
  )
}

/** One record, bigger, with the reason. */
function RecordSheet({ onClose, ...card }: Omit<CardProps, 'big' | 'onOpen'> & { onClose: () => void }): JSX.Element {
  useEscape('record-store-record', true, onClose)
  return createPortal(
    <div className="activity-sheet-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="activity-sheet rs-sheet" role="dialog" aria-modal="true" aria-label={card.record.title}>
        <Card {...card} big />
        <div className="activity-sheet-actions"><button type="button" className="activity-btn activity-btn--ghost" autoFocus onClick={onClose}>Close</button></div>
      </div>
    </div>, document.body)
}

export default function RecordStoreView(): JSX.Element {
  const { state: lib } = useLibrary()
  const [all, setAll] = useState<StorePage | null>(kept)
  const [turnedDown, setTurnedDown] = useState(0)
  const [answered, setAnswered] = useState(kept !== null)
  const [past, setPast] = useState(false)
  const [gone, setGone] = useState<StoreRecord | null>(null)
  const [open, setOpen] = useState<StoreRecord | null>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  useScrollPersistence('record-store', pageRef)

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `away` changes with turnedDown
  const page = useMemo(() => all && without(all, (id) => away.has(id)), [all, turnedDown])

  const show = (p: StorePage): void => { kept = p; setAll(p) }
  useEffect(() => {
    let left = false
    void (async () => {
      if (!kept) {
        const c = await window.electronAPI.recordStoreCached?.().catch(() => null)
        if (left) return
        if (c && !kept) show(c)
      }
      const fresh = await window.electronAPI.recordStoreRefresh?.().catch(() => null)
      if (left) return
      if (fresh) show(fresh)
      setAnswered(true)
    })()
    return () => { left = true }
  }, [])

  // On this Mac's disk at the click; homemini hears it when it answers.
  const say = (r: StoreRecord, no: boolean): void => {
    if (no) away.add(r.id)
    else away.delete(r.id)
    setTurnedDown((n) => n + 1)
    noteAct('reject', [r.id], { from: 'store', ...(no ? {} : { undo: true }) })
    void window.electronAPI.recordStoreNotForMe?.(r.id, no).catch(() => false)
  }
  const notForMe = (r: StoreRecord): void => { setOpen(null); say(r, true); setGone(r) }
  const undo = (r: StoreRecord): void => {
    say(r, false)
    // An answer that came in between was without it.
    void window.electronAPI.recordStoreRefresh?.().catch(() => null).then((fresh) => { if (fresh) show(fresh) })
  }

  const have = useMemo(() => countOwned(lib.tracks, all ? [...all.records, ...all.ipods.flatMap((p) => p.records), ...all.past.flatMap((p) => p.records)] : []), [all, lib.tracks])
  const has = (r: StoreRecord): number => have.get(r.id) ?? 0
  // The back room is what he hasn't got.
  const back = (page?.past ?? []).map((p) => ({ ...p, records: p.records.filter((r) => !isOwned(r.type, has(r), r.trackCount)) })).filter((p) => p.records.length > 0)

  const card = (r: StoreRecord, big?: boolean): JSX.Element => <Card key={r.id} record={r} big={big} have={has(r)} onNotForMe={notForMe} onOpen={big ? undefined : setOpen} />
  const { front, bins } = layOut(page?.records ?? [])
  const inPast = past && back.length > 0

  return (
    <div className="rs-page" ref={pageRef}>
      <header className="rs-head">
        <h1>{inPast ? 'Past weeks' : 'Record Store'}</h1>
        <div className="rs-line">
          {!inPast && page?.week && <span>{storeLine(page)}</span>}
          {back.length > 0 && (
            <button type="button" className="rs-link" onClick={() => { setPast(!inPast); pageRef.current?.scrollTo(0, 0) }}>{inPast ? 'Back to the store' : 'Past weeks'}</button>
          )}
        </div>
        {!inPast && page?.late && <p className="rs-note">New records haven’t arrived yet.</p>}
      </header>

      {inPast ? back.map((p) => (
        <section key={p.week} className="rs-bin">
          <h2>{weekWords(p.week)}</h2>
          <div className="rs-row">{p.records.map((r) => card(r))}</div>
        </section>
      )) : (
        <>
          {front.length > 0 && <section className="rs-front" aria-label="The front table">{front.map((r) => card(r, true))}</section>}
          {!!page?.ipods.length && (
            <div className="rs-bins rs-ipods">
              {page.ipods.map((p) => (
                <section key={p.id} className="rs-bin">
                  <h2>For {p.name}</h2>
                  <div className="rs-row">{p.records.map((r) => card(r))}</div>
                </section>
              ))}
            </div>
          )}
          {bins.length > 0 && (
            <div className="rs-bins">
              {bins.map((b) => (
                <section key={b.id} className="rs-bin">
                  <h2>{b.label}</h2>
                  <div className="rs-row">{b.records.map((r) => card(r))}</div>
                </section>
              ))}
            </div>
          )}
          {!page?.records.length && !page?.ipods.length && answered && (
            <p className="rs-empty">{!page ? 'homemini isn’t answering, so the store can’t open right now.' : page.week ? 'That’s all of them. New records come on Friday.' : 'The first records come on Friday.'}</p>
          )}
        </>
      )}
      {open && <RecordSheet record={open} have={has(open)} onNotForMe={notForMe} onClose={() => setOpen(null)} />}
      {/* Outside the page: a scrolling container holds a "fixed" child to itself, a page away. */}
      {gone && createPortal(<UndoToast key={gone.id} message={`“${gone.title}” won’t show again.`} onUndo={() => undo(gone)} onDismiss={() => setGone(null)} />, document.body)}
    </div>
  )
}
