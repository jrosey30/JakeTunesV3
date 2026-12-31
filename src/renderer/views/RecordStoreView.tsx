/**
 * The Record Store (Brief 273; restocked every morning, Brief 279, the drawing
 * Jake approved 2026-12-30). One list: what came today with the reason for each,
 * the rest of each iPod's (what he saves there goes on that iPod too), the albums
 * and songs of the days before, then the back room. Every record has Save and "Not for
 * me" on it. A click on an album opens its songs, a sample on each.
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
import { saveNote, storeLayout, storeLine, trackLength, tracksLine, weekWords, without, type ShownRecord, type StorePage, type StoreRecord, type StoreTrack, type StoreTracksAnswer } from '../../common/record-store-doc'
import '../styles/activity-sheet.css'
import '../styles/record-store.css'

/** The store as last seen, so coming back to it paints at once, and what was turned down since. */
let kept: StorePage | null = null
const away = new Set<string>()

const songJob = (r: StoreRecord): QResult => ({
  kind: 'query', source: 'qobuz', mediaType: 'track', id: trackQueryId(r.artist, r.title),
  desc: `${r.title} — ${r.artist}`, artist: r.artist, title: r.title, askedArtist: r.artist,
})

/** Saved on this Mac since it opened: for these this Mac's own library speaks first, before homemini has heard. */
const savedHere = new Set<string>()
/** homemini hears of every Save: the record leaves the shelves the next morning, and an iPod's pick goes on that iPod. */
const tellSaved = (r: StoreRecord): void => { savedHere.add(r.id); void window.electronAPI.recordStoreSaved?.(r.id).catch(() => false) }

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

type Look = 'big' | 'tile' | 'row'
interface CardProps {
  record: ShownRecord
  /** big: with the reason. tile: in a grid. row: in an iPod's group. */
  look: Look
  /** A tile among both kinds says which it is. */
  typed?: boolean
  /** How many of its songs this Mac's library has. */
  here: number
  onNotForMe: (r: StoreRecord) => void
  /** Opens it bigger: an album's songs, a small record's reason. */
  onOpen?: (r: StoreRecord) => void
}

const kindLine = (r: StoreRecord, withType: boolean): string => [withType ? r.type : '', r.year ? String(r.year) : '', r.genre ?? ''].filter(Boolean).join(' · ')

function Card({ record: r, look, typed, here, onNotForMe, onOpen }: CardProps): JSX.Element {
  const mine = savedHere.has(r.id)
  const have = Math.max(r.have ?? 0, mine ? here : 0)
  const owned = r.owned === true || (mine && isOwned(r.type, here, r.trackCount))
  const queue = useSyncExternalStore(subscribeQueue, getQueue)
  // His phone is getting it, and nothing on this Mac is.
  const elsewhere = r.save === 'saving' && !mine && !queue.some((q) => q.key === queueKey(songJob(r)))
  const preview = useSyncExternalStore(subscribePreview, getPreviewSnapshot)
  const playing = preview.playingId === r.id
  const sample = r.sampleTitle || r.title
  const big = look === 'big'
  const openTitle = r.type === 'album' ? 'Its songs' : 'Why it’s here'
  return (
    <article className={`rs-card rs-card--${look}`} aria-label={`${r.title} by ${r.artist}`}>
      <div className="rs-art">
        <span className="rs-art-none" aria-hidden="true">♪</span>
        {r.artUrl && <img src={r.artUrl} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
        {onOpen && <button type="button" className="rs-open" aria-label={`About ${r.title}`} title={openTitle} onClick={() => onOpen(r)} />}
        {r.previewUrl && (
          <button type="button" className="rs-play" aria-label={playing ? 'Stop' : `Play 30 seconds of ${sample}`} title={playing ? 'Stop' : `Play 30 seconds of ${sample}`}
            onClick={() => togglePreview(r.id, r.previewUrl!, sample, r.sampleArtist || r.artist)}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        )}
      </div>
      <div className="rs-words">
        {look !== 'row' && <div className="rs-kind">{kindLine(r, big || !!typed)}</div>}
        {big && r.forIpod && <div><span className="rs-for">For {r.forIpod}</span></div>}
        <h3 className="rs-title">{onOpen ? <button type="button" className="rs-title-open" title={openTitle} onClick={() => onOpen(r)}>{r.title}</button> : r.title}</h3>
        <div className="rs-artist">{r.artist}</div>
        {look === 'row' && <div className="rs-kind">{kindLine(r, true)}</div>}
        {big && r.why && <p className="rs-why">{r.why}</p>}
        {!owned && have > 0 && !!r.trackCount && <div className="rs-have">You have {have} of {r.trackCount}</div>}
        {!owned && !mine && !!saveNote(r.save) && <div className="rs-note">{saveNote(r.save)}</div>}
        {onOpen && r.type === 'album' && <button type="button" className="rs-songs" onClick={() => onOpen(r)}>{r.trackCount ? `${r.trackCount} songs` : 'Songs'} ›</button>}
        {look !== 'row' && <Buttons record={r} owned={owned} elsewhere={elsewhere} wide={big} onNotForMe={onNotForMe} />}
      </div>
      {look === 'row' && <Buttons record={r} owned={owned} elsewhere={elsewhere} onNotForMe={onNotForMe} />}
    </article>
  )
}

/** Save and "Not for me", or what became of it. */
function Buttons({ record: r, owned, elsewhere, wide, onNotForMe }: { record: StoreRecord; owned: boolean; elsewhere: boolean; wide?: boolean; onNotForMe: (r: StoreRecord) => void }): JSX.Element {
  return (
    <div className="rs-buttons">
      {owned
        ? <span className="rs-owned">In your library</span>
        : elsewhere
          ? <span className="rs-owned">Saving…</span>
          : r.type === 'album'
            ? <AlbumSaveButton artist={r.artist} album={r.title} surface="for-you" className="rs-save" offerClassName="rs-offer" onSave={() => tellSaved(r)} />
            : <SongSaveButton record={r} onSave={() => tellSaved(r)} />}
      {!owned && (wide
        ? <button type="button" className="rs-nope" onClick={() => onNotForMe(r)}>Not for me</button>
        : <button type="button" className="rs-nope rs-nope--x" aria-label="Not for me" title="Not for me" onClick={() => onNotForMe(r)}><CloseIcon /></button>)}
    </div>
  )
}

/** An album's songs, a sample on each. Asked for when the sheet opens; nothing plays until a click. */
function Songs({ record: r }: { record: StoreRecord }): JSX.Element {
  const [answer, setAnswer] = useState<StoreTracksAnswer | null>(null)
  const [asks, setAsks] = useState(0)
  const preview = useSyncExternalStore(subscribePreview, getPreviewSnapshot)
  const shown = useRef(false)
  const ask = (): Promise<StoreTracksAnswer> => (window.electronAPI.recordStoreTracks?.(r.id) ?? Promise.resolve<StoreTracksAnswer>({ ok: false, why: 'away' }))
    .catch((): StoreTracksAnswer => ({ ok: false, why: 'away' }))
  useEffect(() => {
    shown.current = true
    setAnswer(null)
    void ask().then((a) => { if (shown.current) setAnswer(a) })
    return () => { shown.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ask` is this record's, and `asks` asks again
  }, [r.id, asks])
  /** A row's play button: homemini's link as given. One past its time is asked for again first. */
  const press = (id: string, t: StoreTrack): void => {
    const artist = r.sampleArtist || r.artist
    const stale = !!answer?.ok && answer.until !== undefined && Date.now() >= answer.until
    if (!stale || preview.playingId === id) { togglePreview(id, t.previewUrl!, t.title, artist, true); return }
    void ask().then((a) => {
      if (!shown.current) return
      setAnswer(a)
      const now = a.ok ? a.tracks.find((x) => x.n === t.n && (x.disc ?? 1) === (t.disc ?? 1)) : undefined
      if (now?.previewUrl) togglePreview(id, now.previewUrl, now.title, artist, true)
    })
  }
  const tracks = answer?.ok ? answer.tracks : []
  const discs = new Set(tracks.map((t) => t.disc ?? 1)).size > 1
  return (
    <section className="rs-songlist" aria-label="Songs">
      <div className="rs-songlist-head">
        <h4>Songs</h4>
        {tracks.length > 0 && <span>{tracksLine(tracks)}</span>}
      </div>
      {!answer && <p className="rs-songlist-note">Getting the songs…</p>}
      {answer && !answer.ok && answer.why === 'away' && (
        <p className="rs-songlist-note">Couldn’t get the songs just now. <button type="button" className="rs-link" onClick={() => setAsks((n) => n + 1)}>Try again</button></p>
      )}
      {answer && ((answer.ok && tracks.length === 0) || (!answer.ok && answer.why === 'none')) && <p className="rs-songlist-note">No song list for this one.</p>}
      {tracks.length > 0 && (
        <ol className="rs-tracks">
          {tracks.map((t, i) => {
            const id = `${r.id}#${t.disc ?? 1}.${t.n}`
            const playing = preview.playingId === id
            return (
              <li key={id} className={playing ? 'rs-track rs-track--playing' : 'rs-track'}>
                {discs && (i === 0 || (tracks[i - 1].disc ?? 1) !== (t.disc ?? 1)) && <div className="rs-disc">Disc {t.disc ?? 1}</div>}
                <div className="rs-track-row">
                  {t.previewUrl
                    ? <button type="button" className="rs-track-play" aria-label={playing ? 'Stop' : `Play 30 seconds of ${t.title}`} title={playing ? 'Stop' : `Play 30 seconds of ${t.title}`}
                        onClick={() => press(id, t)}>{playing ? <PauseIcon /> : <PlayIcon />}</button>
                    : <span className="rs-track-play rs-track-play--none" aria-hidden="true" />}
                  <span className="rs-track-n">{t.n}</span>
                  <span className="rs-track-title">{t.title}</span>
                  <span className="rs-track-len">{trackLength(t.seconds)}</span>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

/** One record, bigger: the reason, and an album's songs. */
function RecordSheet({ onClose, ...card }: Omit<CardProps, 'look' | 'onOpen'> & { onClose: () => void }): JSX.Element {
  useEscape('record-store-record', true, onClose)
  return createPortal(
    <div className="activity-sheet-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="activity-sheet rs-sheet" role="dialog" aria-modal="true" aria-label={card.record.title}>
        <Card {...card} look="big" />
        {card.record.type === 'album' && <Songs record={card.record} />}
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
    void window.electronAPI.recordStoreNotForMe?.(r.id, no).catch(() => false)
  }
  const notForMe = (r: StoreRecord): void => { setOpen(null); say(r, true); setGone(r) }
  const undo = (r: StoreRecord): void => {
    say(r, false)
    // An answer that came in between was without it.
    void window.electronAPI.recordStoreRefresh?.().catch(() => null).then((fresh) => { if (fresh) show(fresh) })
  }

  // This Mac's own library, for what was saved here a moment ago; homemini says the rest.
  const here = useMemo(() => countOwned(lib.tracks, all ? [...all.records, ...all.ipods.flatMap((p) => p.records), ...all.past.flatMap((p) => p.records)] : []), [all, lib.tracks])
  const card = (r: ShownRecord, look: Look, typed?: boolean): JSX.Element => (
    <Card key={r.id} record={r} look={look} typed={typed} here={here.get(r.id) ?? 0} onNotForMe={notForMe} onOpen={look === 'big' && r.type === 'song' ? undefined : setOpen} />
  )
  const l = useMemo(() => (page ? storeLayout(page) : null), [page])
  const back = page?.past ?? []
  const inBack = past && back.length > 0
  const left = l ? l.fresh.length + l.albums.length + l.songs.length + l.ipods.length : 0
  const swap = (): void => { setPast(!inBack); pageRef.current?.scrollTo(0, 0) }

  return (
    <div className="rs-page" ref={pageRef}>
      <header className="rs-head">
        <h1>{inBack ? 'The back room' : 'Record Store'}</h1>
        <div className="rs-line">
          <span>{inBack ? 'Earlier days, newest first.' : page ? storeLine(page) : ''}</span>
          {back.length > 0 && <button type="button" className="rs-link" onClick={swap}>{inBack ? 'Back to the store' : `The back room (${l?.back ?? 0})`}</button>}
        </div>
      </header>

      {inBack ? back.map((p) => (
        <section key={p.week} className="rs-part">
          <h2>{weekWords(p.week)} <i>{p.records.length}</i></h2>
          <div className="rs-grid">{p.records.map((r) => card(r, 'tile', true))}</div>
        </section>
      )) : l && (
        <>
          {l.fresh.length > 0 && (
            <section className="rs-part" aria-label={l.title}>
              <h2>{l.title} <i>{l.fresh.length}</i></h2>
              <div className="rs-today">{l.fresh.map((r) => card(r, 'big'))}</div>
            </section>
          )}
          {l.ipods.length > 0 && (
            <section className="rs-part" aria-label="For your iPods">
              <h2>For your iPods <i>{l.ipods.reduce((n, p) => n + p.records.length, 0)}</i></h2>
              <div className="rs-ipods">
                {l.ipods.map((p) => (
                  <div key={p.id} className="rs-ipod">
                    <h3 className="rs-ipod-name">{p.name}</h3>
                    {p.records.map((r) => card(r, 'row'))}
                  </div>
                ))}
              </div>
            </section>
          )}
          {l.albums.length > 0 && (
            <section className="rs-part" aria-label="Albums">
              <h2>Albums <i>{l.albums.length}</i></h2>
              <div className="rs-grid">{l.albums.map((r) => card(r, 'tile'))}</div>
            </section>
          )}
          {l.songs.length > 0 && (
            <section className="rs-part" aria-label="Songs">
              <h2>Songs <i>{l.songs.length}</i></h2>
              <div className="rs-grid">{l.songs.map((r) => card(r, 'tile'))}</div>
            </section>
          )}
        </>
      )}
      {!inBack && left === 0 && answered && (
        <p className="rs-empty">{!page ? 'homemini isn’t answering, so the store can’t open right now.' : page.week ? 'That’s all of them. New records come every morning.' : 'The first records come in the morning.'}</p>
      )}
      {open && <RecordSheet record={open} here={here.get(open.id) ?? 0} onNotForMe={notForMe} onClose={() => setOpen(null)} />}
      {/* Outside the page: a scrolling container holds a "fixed" child to itself, a page away. */}
      {gone && createPortal(<UndoToast key={gone.id} message={`“${gone.title}” won’t show again.`} onUndo={() => undo(gone)} onDismiss={() => setGone(null)} />, document.body)}
    </div>
  )
}
