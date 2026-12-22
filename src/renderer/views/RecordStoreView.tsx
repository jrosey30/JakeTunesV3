/**
 * The Record Store (Brief 273; the picture Jake approved 2026-12-22): records
 * ChatGPT picks every Friday. A front table of six with the reason for each,
 * then the rest in Jake's own bins, then Past weeks. homemini decides what is
 * in it (common/record-store-doc.ts); nothing here downloads until Save.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { useLibrary } from '../context/LibraryContext'
import { getPreviewSnapshot, subscribePreview, togglePreview } from '../previewPlayer'
import { PlayIcon, PauseIcon, CloseIcon } from '../components/TransportIcons'
import UndoToast from '../components/UndoToast'
import AlbumSaveButton from './DownloadStore/AlbumSaveButton'
import OfferButtons from './DownloadStore/OfferButtons'
import { enqueue, getQueue, queueKey, subscribeQueue, trackQueryId, type QResult } from './DownloadStore/downloadQueue'
import { albumSaveButton } from '../../common/shop-save-button'
import { SHOP_WORDS } from '../../common/shop-names'
import { libraryMarks, ownedAlbum, ownsSong } from '../../common/shop-search'
import { nameKey } from '../../common/fold-text'
import { layOut, storeLine, weekWords, withoutRecord, type StorePage, type StoreRecord } from '../../common/record-store-doc'
import '../styles/record-store.css'

/** The store as last seen, so coming back to it paints at once. */
let kept: StorePage | null = null

const songJob = (r: StoreRecord): QResult => ({
  kind: 'query', source: 'qobuz', mediaType: 'track', id: trackQueryId(r.artist, r.title),
  desc: `${r.title} — ${r.artist}`, artist: r.artist, title: r.title, askedArtist: r.artist,
})

/** Save for a song: the button follows its download, like Save album's. */
function SongSaveButton({ record }: { record: StoreRecord }): JSX.Element {
  const queue = useSyncExternalStore(subscribeQueue, getQueue)
  const job = songJob(record)
  const item = queue.find((q) => q.key === queueKey(job))
  const b = albumSaveButton(item?.status)
  return (
    <>
      <button type="button" className="rs-save" disabled={!b.clickable} title={b.failed ? (item?.primary || 'Try again') : 'Save to your library'}
        onClick={() => enqueue(job, { askAgain: true })}>
        {item && item.status !== 'canceled' ? b.label : SHOP_WORDS.save}
      </button>
      {b.failed && <OfferButtons jobKey={item?.key} compact className="rs-offer" />}
    </>
  )
}

function Card({ record: r, big, owned, onNotForMe }: { record: StoreRecord; big?: boolean; owned: boolean; onNotForMe: (r: StoreRecord) => void }): JSX.Element {
  const preview = useSyncExternalStore(subscribePreview, getPreviewSnapshot)
  const playing = preview.playingId === r.id
  const sample = r.sampleTitle || r.title
  return (
    <article className={big ? 'rs-card rs-card--big' : 'rs-card'} aria-label={`${r.title} by ${r.artist}`}>
      <div className="rs-art">
        <span className="rs-art-none" aria-hidden="true">♪</span>
        {r.artUrl && <img src={r.artUrl} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
        {r.previewUrl && (
          <button type="button" className="rs-play" aria-label={playing ? 'Stop' : `Play 30 seconds of ${sample}`} title={playing ? 'Stop' : `Play 30 seconds of ${sample}`}
            onClick={() => togglePreview(r.id, r.previewUrl!, sample, r.artist)}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        )}
      </div>
      <div className="rs-words">
        <div className="rs-kind">{r.type}{r.year ? ` · ${r.year}` : ''}</div>
        <h3 className="rs-title">{r.title}</h3>
        <div className="rs-artist">{r.artist}</div>
        {big && r.why && <p className="rs-why">{r.why}</p>}
        <div className="rs-buttons">
          {owned
            ? <span className="rs-owned">In your library ✓</span>
            : r.type === 'album'
              ? <AlbumSaveButton artist={r.artist} album={r.title} surface="for-you" className="rs-save" offerClassName="rs-offer" />
              : <SongSaveButton record={r} />}
          {!owned && (big
            ? <button type="button" className="rs-nope" onClick={() => onNotForMe(r)}>Not for me</button>
            : <button type="button" className="rs-nope rs-nope--x" aria-label="Not for me" title="Not for me" onClick={() => onNotForMe(r)}><CloseIcon /></button>)}
        </div>
      </div>
    </article>
  )
}

export default function RecordStoreView(): JSX.Element {
  const { state: lib } = useLibrary()
  const [page, setPage] = useState<StorePage | null>(kept)
  const [answered, setAnswered] = useState(kept !== null)
  const [past, setPast] = useState(false)
  const [gone, setGone] = useState<StoreRecord | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  /** Turned down here while homemini's answer was on its way: it must not bring them back. */
  const away = useRef(new Set<string>())
  const pageRef = useRef<HTMLDivElement>(null)
  useScrollPersistence('record-store', pageRef)

  const show = (p: StorePage): void => {
    kept = [...away.current].reduce(withoutRecord, p)
    setPage(kept)
  }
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

  const reload = async (): Promise<void> => {
    const fresh = await window.electronAPI.recordStoreRefresh?.().catch(() => null)
    if (fresh) show(fresh)
  }
  const notForMe = (r: StoreRecord): void => {
    const before = page
    away.current.add(r.id)
    if (page) show(page)
    setSaid(null)
    setGone(r)
    void window.electronAPI.recordStoreNotForMe?.(r.id, true).catch(() => false).then((ok) => {
      if (ok !== false) return
      away.current.delete(r.id)
      setGone(null)
      if (before) show(before)
      setSaid('homemini isn’t answering, so that wasn’t saved.')
    })
  }
  const undo = (r: StoreRecord): void => {
    void window.electronAPI.recordStoreNotForMe?.(r.id, false).catch(() => false).then((ok) => {
      if (ok === false) { setSaid('homemini isn’t answering, so that wasn’t undone.'); return }
      away.current.delete(r.id)
      void reload()
    })
  }

  // Only the store's own artists are looked at: a whole library's marks take a tenth of a second.
  const owned = useMemo(() => {
    const all = page ? [...page.records, ...page.past.flatMap((p) => p.records)] : []
    const wanted = new Set(all.map((r) => nameKey(r.artist, '')))
    const ours = new Map<string, boolean>()
    const has = (name: string | undefined): boolean => {
      if (!name) return false
      let yes = ours.get(name)
      if (yes === undefined) { yes = wanted.has(nameKey(name, '')); ours.set(name, yes) }
      return yes
    }
    const marks = libraryMarks(lib.tracks.filter((t) => has(t.artist) || has(t.albumArtist)))
    return new Set(all.filter((r) => (r.type === 'song' ? ownsSong(marks, r.artist, r.title) : (ownedAlbum(marks, r.artist, r.title)?.have ?? 0) >= 4)).map((r) => r.id))
  }, [page, lib.tracks])

  const card = (r: StoreRecord, big?: boolean): JSX.Element => <Card key={r.id} record={r} big={big} owned={owned.has(r.id)} onNotForMe={notForMe} />
  const { front, bins } = layOut(page?.records ?? [])
  const inPast = past && !!page?.past.length

  return (
    <div className="rs-page" ref={pageRef}>
      <header className="rs-head">
        <h1>{inPast ? 'Past weeks' : 'Record Store'}</h1>
        <div className="rs-line">
          {!inPast && page?.week && <span>{storeLine(page)}</span>}
          {!!page?.past.length && (
            <button type="button" className="rs-link" onClick={() => { setPast(!inPast); pageRef.current?.scrollTo(0, 0) }}>{inPast ? 'Back to the store' : 'Past weeks'}</button>
          )}
        </div>
        {!inPast && page?.late && <p className="rs-note">New records haven’t arrived yet.</p>}
        {said && <p className="rs-note" role="status">{said}</p>}
      </header>

      {inPast ? page!.past.map((p) => (
        <section key={p.week} className="rs-bin">
          <h2>{weekWords(p.week)}</h2>
          <div className="rs-row">{p.records.map((r) => card(r))}</div>
        </section>
      )) : (
        <>
          {front.length > 0 && <section className="rs-front" aria-label="The front table">{front.map((r) => card(r, true))}</section>}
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
          {front.length === 0 && answered && (
            <p className="rs-empty">{!page ? 'homemini isn’t answering, so the store can’t open right now.' : page.week ? 'That’s all of them. New records come on Friday.' : 'The first records come on Friday.'}</p>
          )}
        </>
      )}
      {gone && <UndoToast key={gone.id} message={`“${gone.title}” won’t show again.`} onUndo={() => undo(gone)} onDismiss={() => setGone(null)} />}
    </div>
  )
}
