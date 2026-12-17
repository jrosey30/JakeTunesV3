import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { libraryAudioUrl } from '../../common/library-audio-url'
import type { SampleCatalog } from '../../common/sample-credit'
import { withFileVersion } from '../audio/audioUrlVersion'
import AlbumArtImage from '../components/AlbumArtImage'
import { useLibrary } from '../context/LibraryContext'
import { useNavArrivalKind } from '../context/NavArrivalContext'
import { usePlayback } from '../context/PlaybackContext'
import { useKeyLayer } from '../hooks/useKeyboard'
import { useRegularLibraryTracks } from '../hooks/useRegularLibraryTracks'
import { useScrollPersistence } from '../hooks/useScrollPersistence'
import { jtRadio } from '../jtRadio'
import { invalidateRecsCache } from '../listen-to-the-list/store'
import { prefillQueryFor } from '../listen-to-the-list/ltlDownload'
import { getPreviewSnapshot, playPreview, seekPreview, setSamplePreviewVolume, stopPreview, subscribePreview } from '../previewPlayer'
import { discoverSamples, filterSamples, modes, studyFor, type Mode, type Original, type SamplingSong } from '../samples/discovery'
import PassageShow, { RecordIntro } from '../samples/PassageShow'
import { locatePassage, type MatchedPassage, type StorePreview } from '../samples/passage'
import { SampleProblem } from '../samples/previewSource'
import { listeningCue } from '../samples/score'
import { stamp } from '../samples/passageTimeline'
import { recordingKey } from '../samples/identity'
import type { ItunesSuggestion, Track } from '../types'
import { albumKeyOf } from '../utils/albumKey'
import { enqueue, getQueue, queueKey, retry, subscribeQueue, trackQueryId, type QResult } from './DownloadStore/downloadQueue'
import { openQobuzSearch } from './QobuzStore/qobuzOpen'
import '../styles/samples.css'

const Breakdown = lazy(() => import('../samples/SampleBreakdown'))
const playing = () => getPreviewSnapshot().playingId
const empty: SampleCatalog = { credits: [], checked: 0 }

// A single return position for Back from Qobuz, never a retained Track.
const initial = { mode: 'New to me' as Mode, query: '', selected: '', original: '', pressing: null as number | null }
let last = initial

function useDiscoveries(tracks: Track[]) {
  const [catalog, setCatalog] = useState(empty)
  const [failed, setFailed] = useState(false)
  const [rows, setRows] = useState<SamplingSong[] | null>(null)
  useEffect(() => {
    let live = true
    let timer: number
    async function refresh() {
      try {
        const next = await window.electronAPI.getSampleCatalog()
        if (live && next) setCatalog(old => {
          const credits = JSON.stringify(old.credits) === JSON.stringify(next.credits) ? old.credits : next.credits
          return old.checked === next.checked && credits === old.credits ? old : { checked: next.checked, credits }
        })
        if (live) setFailed(!next)
      } catch { if (live) setFailed(true) }
      if (live) timer = window.setTimeout(refresh, 30_000)
    }
    void refresh()
    return () => { live = false; window.clearTimeout(timer) }
  }, [])
  useEffect(() => {
    const work = new AbortController()
    void discoverSamples(tracks, catalog.credits, work.signal).then(result => {
      if (!work.signal.aborted) setRows(result)
    }).catch(() => { if (!work.signal.aborted) { setFailed(true); setRows(previous => previous ?? []) } })
    return () => work.abort()
  }, [tracks, catalog.credits])
  return { rows, checked: catalog.checked, failed }
}

function Sleeve({ track, art, hero }: { track?: Track; art?: string; hero?: boolean }) {
  const { state } = useLibrary()
  const hash = track && state.artworkMap[albumKeyOf(track)]
  return <span className="samples-cover" aria-hidden="true">
    {hash ? <AlbumArtImage hash={hash} alt="" priority={hero} size={hero ? 600 : 300} onError={e => { e.currentTarget.hidden = true }} /> :
      art && <img key={art} alt="" src={art} onError={e => { e.currentTarget.hidden = true }} />}
  </span>
}

function stopSamples() {
  if (playing()?.startsWith('samples/')) stopPreview()
}

function SampleTransport() {
  const { state: { volume } } = usePlayback()
  useLayoutEffect(() => setSamplePreviewVolume(volume), [volume])
  useKeyLayer('samples-preview', true, e => {
    if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !playing()?.startsWith('samples/')) return
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input, textarea, select'))) return
    e.preventDefault()
    if (!e.repeat) stopSamples()
  })
  return null
}

// Use the same single-track identity and scheduler as the Listening List.
// The preview is never a file to import. Only the explicit Add button enqueues.
function AddOriginal({ original, info }: { original: Original; info?: ItunesSuggestion }) {
  const { artist, title, key } = original
  const queue = useSyncExternalStore(subscribeQueue, getQueue)
  const match = info && recordingKey(info.artist, info.song) === key ? info : undefined
  const request: QResult = {
    kind: 'query', source: 'qobuz', mediaType: 'track', id: trackQueryId(artist, title),
    artist, title, askedArtist: artist, desc: title + ' — ' + artist,
    album: match?.album, releaseYear: match?.releaseYear,
    durationMs: match?.durationSecs ? Math.round(match.durationSecs * 1000) : undefined,
    cleanedSource: match?.explicitness === 'cleaned', explicitSource: match?.explicitness === 'explicit',
  }
  const job = queue.find(q => q.key === queueKey(request))
  const busy = job?.status === 'queued' || job?.status === 'downloading'
  const done = job?.status === 'done' && ((job.imported ?? 0) > 0 || (job.dupes ?? 0) > 0)
  const failed = job?.status === 'failed' || (job?.status === 'done' && !done)
  return <>
    <button className="samples-add" disabled={busy || done} onClick={() => {
      if (job && failed) retry(job.key, { askAgain: true })
      else enqueue(request, { askAgain: true })
    }}>{done ? (job.imported ? 'Added' : 'In library') : busy ? (job.status === 'queued' ? 'Queued' : 'Adding…') :
      failed ? 'Retry add' : '+ Add to Library'}</button>
    {failed && <small role="alert">{job.primary || job.error || 'Nothing was imported.'}</small>}
  </>
}

function Progress({ stage }: { stage: string }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <>{stage}{seconds > 0 && <span aria-hidden="true"> {seconds}s</span>}</>
}

function Comparison({ row, original, onStudy }: {
  row: SamplingSong; original: Original; onStudy: (cue?: MatchedPassage['match']) => void
}) {
  const { dispatch } = useLibrary()
  const { song } = row
  const { artist, title, key, owned, evidence } = original
  const local = owned[0]
  const guide = listeningCue(song, original)
  const at = (seconds: number) => stamp(seconds).split('.')[0]
  const id = useSyncExternalStore(subscribePreview, playing)
  const [info, setInfo] = useState<ItunesSuggestion>()
  const [notice, setNotice] = useState('')
  const [looking, setLooking] = useState('')
  const [saved, setSaved] = useState('')
  const attempt = useRef(0)
  const first = 'samples/song/' + song.id
  const second = 'samples/original/' + key
  const storeUrl = useRef('')
  const [storeOnly, setStoreOnly] = useState<StorePreview>()
  const previewing = storeOnly && id === second
  const guided = recordingKey(song.artist, song.title) === recordingKey('Kanye West', 'Power')
  const canMix = guided ? row.originals.some(o => o.owned.length === 1) : owned.length === 1
  const [found, setFound] = useState<MatchedPassage | null>(null)
  const [watching, setWatching] = useState(false)
  const [autoStart, setAutoStart] = useState(true)
  const [checking, setChecking] = useState('')
  const work = useRef<AbortController | null>(null)
  const cue = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (watching) panel.current?.scrollIntoView({ block: 'nearest' })
    else if (notice || checking) cue.current?.scrollIntoView({ block: 'nearest' })
  }, [watching, notice, checking])

  // Only ask for the original the listener is looking at. A search result
  // for another song by the right artist is not its artwork or its preview.
  useEffect(() => {
    if (local) return
    let live = true
    const timer = window.setTimeout(() => {
      void window.electronAPI.searchItunes(artist + ' ' + title).then(r => {
        if (!live || !r.ok) return
        const exact = r.results.filter(s => recordingKey(s.artist, s.song) === key)
        setInfo(exact.find(s => s.previewUrl) ?? exact[0])
      }).catch(() => { /* Artwork is optional and never gates playback. */ })
    }, 300)
    return () => { live = false; window.clearTimeout(timer) }
  }, [artist, title, key, local])

  function releaseClip() {
    if (storeUrl.current) URL.revokeObjectURL(storeUrl.current)
    storeUrl.current = ''
  }
  useEffect(() => () => { work.current?.abort(); attempt.current++; stopSamples(); releaseClip() }, [])

  function cancelCheck() {
    work.current?.abort()
    work.current = null
    setChecking('')
  }

  async function compare() {
    if (work.current) { cancelCheck(); return }
    if (previewing) { stopSamples(); return }
    attempt.current++
    setLooking('')
    setNotice('')
    stopSamples()
    releaseClip()
    setStoreOnly(undefined)
    if (found) { setAutoStart(true); setWatching(true); return }
    const previous = playing()
    const controller = new AbortController()
    work.current = controller
    const { signal } = controller
    const timer = window.setTimeout(() => {
      if (work.current === controller) {
        cancelCheck()
        setNotice('Matching took too long. Try again.')
      }
    }, 45000)
    setChecking('Starting the sample player…')
    try {
      const result = await locatePassage(song, original, signal, note => {
        if (!signal.aborted) setChecking(note)
      })
      signal.throwIfAborted()
      if (result && 'storePreview' in result) {
        storeUrl.current = URL.createObjectURL(result.storePreview)
        setStoreOnly(result)
        if (playing() === previous) {
          playPreview(second, storeUrl.current, title, artist, () => setNotice('The preview couldn’t play. Try Find on Qobuz.'))
        }
      } else if (result) {
        setFound(result)
        // Always show the result, but never play over a newer preview.
        setAutoStart(playing() === previous)
        setWatching(true)
      } else {
        setNotice(guided && canMix
          ? 'No automatic match. Hear breakdown uses approximate cues from the video.'
          : 'No reliable match in these recordings. You can still play them separately.')
      }
    } catch (error) {
      if (!signal.aborted) setNotice(error instanceof SampleProblem ? error.message : 'Couldn’t compare these recordings. Try again.')
    } finally {
      window.clearTimeout(timer)
      if (work.current === controller) cancelCheck()
    }
  }
  const hear = async (which: string, track?: Track, offset = 0) => {
    cancelCheck()
    const token = ++attempt.current
    setNotice('')
    if (playing() === which || looking === which) { stopSamples(); setLooking(''); return }
    const previous = playing()
    setLooking(which)
    try {
      let url: string | null = null
      if (track) {
        const root = await window.electronAPI.getMusicLibraryPath()
        const path = libraryAudioUrl(root, track.path)
        if (path) url = withFileVersion(path, track.path)
      } else if (storeUrl.current) {
        url = storeUrl.current
      } else if (info?.previewUrl) {
        url = info.previewUrl
      } else {
        const result = await window.electronAPI.refreshDeezerPreview(artist, title)
        if (result.ok && result.previewUrl) url = result.previewUrl
      }
      if (token !== attempt.current || (playing() && playing() !== previous)) return
      if (!url) { stopSamples(); setNotice(track ? 'Audio unavailable.' : 'No preview available. Try Qobuz.'); return }
      playPreview(which, url, track?.title ?? title, track?.artist ?? artist, () => {
        if (token === attempt.current) setNotice(track ? 'Playback failed for this recording.' : 'The preview couldn’t play. Try Find on Qobuz.')
      })
      if (track && offset > 0) seekPreview(offset)
    } catch { if (token === attempt.current) setNotice('Could not load the recording.') }
    finally { if (token === attempt.current) setLooking('') }
  }

  const save = async () => {
    setSaved('Saving…')
    try {
      const result = await window.electronAPI.addRecommendation({
        kind: 'track', artist, song: title, source: 'user', note: 'Sampled in “' + song.title + '” by ' + song.artist,
      })
      if (!result.ok) throw new Error('save failed')
      invalidateRecsCache()
      setSaved(result.savedLocally ? 'Saved locally' : result.deduped ? 'Already on list' : 'On Listening List')
    } catch {
      setSaved('')
      setNotice('Could not save to the Listening List. Try again.')
    }
  }

  const play = (which: string, track?: Track, offset?: number) => <button className="samples-play" aria-pressed={id === which}
    onClick={() => void hear(which, track, offset)}>
    {looking !== which && <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path fill="currentColor" d={id === which ? 'M1 1h8v8H1z' : 'M1 0L10 5L1 10z'} />
    </svg>} {looking === which ? 'Cancel' : id === which ? 'Stop' : !track ? 'Preview' :
      offset !== undefined ? 'Play from ' + at(offset) : 'Play'}
  </button>
  const ownRecord = { title: song.title, artist: song.artist, year: song.year, album: song.album, bpm: song.bpm,
    duration: song.duration, sleeve: <Sleeve track={song} hero /> }
  const originalRecord = { title, artist, year: local?.year || info?.releaseYear,
    album: local?.album || info?.album, bpm: local?.bpm, duration: local?.duration,
    sleeve: <Sleeve track={local} hero art={info?.artworkUrl} /> }
  return <>
    {watching && found ? <div ref={panel}><PassageShow result={found} autoStart={autoStart} close={() => { setWatching(false); setNotice('') }}
      song={ownRecord} original={originalRecord}
    /></div> : <>
    <RecordIntro song={ownRecord} original={originalRecord} songId={first} sourceId={second} store={storeOnly} />
    <div className="samples-pair">
      <div>
        {ownRecord.sleeve}
        <div><h3>Your song</h3>
          <strong>{song.title}</strong><span>{song.artist}{song.album && ' · ' + song.album}</span></div>
        {play(first, song, guide?.songStart)}
      </div>
      <div className="samples-link" aria-hidden="true">→</div>
      <div>
        {originalRecord.sleeve}
        <div><h3>{local ? 'Original in library' : 'Original'}</h3>
          <strong>{title}</strong><span>{artist}{local?.album && ' · ' + local.album}</span></div>
        {play(second, local, local ? guide?.sourceStart : undefined)}
      </div>
    </div>
    <div className="samples-cue" ref={cue}>
      <button className="samples-hear" onClick={() => void compare()}>
        {!checking && <svg width="16" height="15" viewBox="0 0 16 15" aria-hidden="true">
          <path stroke="currentColor" strokeWidth="2" d="M1 5v5M4.5 2v11M8 0v15M11.5 3v9M15 5v5" />
        </svg>}{checking ? 'Cancel' : previewing ? 'Stop preview' : 'Hear the sample'}
      </button>
      <small role="status" className={notice ? 'samples-notice' : undefined}>
        {checking ? <Progress stage={checking} /> : notice || (storeOnly ?
          <><b>{previewing ? 'Playing the Record Store preview' : 'Record Store preview only'}</b>
            <br />No matching passage in the previews.{guide &&
              (' Listen around ' + at(guide.sourceStart) + ' in the full original and ' + at(guide.songStart) + ' in your song.')}</> :
          guide ?
          'Listening guide · Original ≈ ' + at(guide.sourceStart) + ' → Your song ≈ ' + at(guide.songStart) :
          'Hear the original passage, then the same part in your song.')}
      </small>
    </div>
    </>}
    <div className="samples-actions">
      {!local && <AddOriginal original={original} info={info} />}
      {!local && <button disabled={!!saved} onClick={() => void save()}>{saved || '+ Listening List'}</button>}
      <button onClick={() => openQobuzSearch(prefillQueryFor(artist, title), dispatch)}>Find on Qobuz</button>
      {canMix && <button onClick={() => {
        cancelCheck()
        attempt.current++
        setLooking('')
        stopSamples()
        jtRadio.stop()
        onStudy(found && !found.preview ? found.match : undefined)
      }}>{guided ? 'Hear breakdown' : 'Edit loops'}</button>}
      <button onClick={() => void window.electronAPI.openExternalUrl(evidence).then(r => {
        if (!r.ok) setNotice('Could not open the sample credit.')
      }).catch(() => setNotice('Could not open the sample credit.'))}>View credit <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
        <path fill="none" stroke="currentColor" strokeWidth="1.5" d="M1 9L9 1M2 1H9V8" />
      </svg></button>
    </div>
    {watching && <div role="status">{notice || (found?.preview ? 'Original timing is relative to the preview.' : '')}</div>}
  </>
}

function Originals({ row, full, selected, pressing, select }: {
  row: SamplingSong; full: SamplingSong; selected: string; pressing: number | null
  select: (key: string, pressing?: number) => void
}) {
  const [study, setStudy] = useState<ReturnType<typeof studyFor> | null>(null)
  const credit = row.originals.find(o => o.key === selected) ?? row.originals[0]
  const local = credit.owned.find(t => t.id === pressing) ?? credit.owned[0]
  const source = credit.owned.length > 1 ? { ...credit, owned: [local] } : credit
  const chosen = source === credit ? full : { ...full, originals: full.originals.map(o => o.key === credit.key ? source : o) }
  return <div className="samples-detail">
    {credit.owned.length > 1 && <label className="samples-edition">Original recording
      <select value={local.id} onChange={e => select(credit.key, Number(e.target.value))}>
        {credit.owned.map((t, i) => <option value={t.id} key={t.id}>{i + 1}. {[t.album || t.title, t.year].filter(Boolean).join(' · ')}</option>)}
      </select>
    </label>}
    <Comparison row={chosen} original={source} key={JSON.stringify([source.key, local?.id, local?.path, local?.audioFingerprint, row.song.audioFingerprint])} onStudy={cue => setStudy(studyFor(chosen, source.key, cue))} />
    <div className="samples-tracks">
      <h3>Original recordings · {row.originals.length}</h3>
      {row.originals.map((o, n) => <button key={o.key} aria-pressed={source.key === o.key} onClick={() => select(o.key)}>
        <small>{String(n + 1).padStart(2, '0')}</small>
        <span><b>{o.title}</b> · {o.artist}</span><small>{o.owned.length ? 'In library' : 'Discover'}</small>
      </button>)}
    </div>
    {study && createPortal(<Suspense fallback={<span>Opening breakdown…</span>}>
      <Breakdown track={row.song} study={study} onClose={() => setStudy(null)} />
    </Suspense>, document.body)}
  </div>
}

export default function SamplesView() {
  const { state } = useLibrary()
  const tracks = useRegularLibraryTracks(state.tracks)
  const arrival = useNavArrivalKind()
  const [page, setPage] = useState(arrival === 'return' ? last : initial)
  const { mode, selected, query } = page
  const { rows, checked, failed } = useDiscoveries(tracks)
  const list = useRef<HTMLDivElement>(null)
  useScrollPersistence('samples', list, arrival)
  const filtered = useMemo(() => filterSamples(rows ?? [], mode, query), [rows, mode, query])
  const active = filtered.find(r => r.key === selected) ?? filtered[0]
  const full = active && rows?.find(r => r.key === active.key)
  const original = active?.originals.find(o => o.key === page.original) ?? active?.originals[0]
  useEffect(() => {
    if (active && original) last = { ...page, selected: active.key, original: original.key }
    else if (rows) last = page
  }, [page, active, original, rows])
  const count = useMemo(() => new Set(filtered.flatMap(r => r.originals.map(o => o.key))).size, [filtered])
  const change = (mode: Mode, query: string) => {
    setPage({ ...initial, mode, query })
    if (list.current) list.current.scrollTop = 0
  }

  return <div className="samples-page">
    <SampleTransport />
    <div className="samples-bar">
      <h2>Samples</h2>
      <div role="group" aria-label="Which originals to show">{modes.map(m => <button key={m} aria-pressed={mode === m} onClick={() => change(m, query)}>{m}</button>)}</div>
      <input type="search" aria-label="Search songs and originals" value={query} placeholder="Song or artist"
        onChange={e => change(mode, e.target.value)} />
    </div>
    <div className="samples-body">
      <div className="samples-list" ref={list}>
        <h3>Your songs · {filtered.length}</h3>
        {filtered.map(r => <button key={r.key} aria-pressed={active.key === r.key}
          onClick={() => setPage({ ...initial, mode, query, selected: r.key })}>
          <Sleeve track={r.song} />
          <span><b>{r.song.title}</b>{r.song.artist}</span>
          <small>{r.originals.length}</small>
        </button>)}
      </div>
      {active && full ? <Originals key={JSON.stringify([active.song.id, active.song.path, mode])} row={active} full={full}
        selected={active.key === selected ? page.original : ''} pressing={active.key === selected ? page.pressing : null}
        select={(original, pressing) => setPage({ mode, query, selected: active.key, original, pressing: pressing ?? null })} /> :
        <div className="samples-empty">
          <b>{!rows ? 'Matching sample credits…' : query ? 'No matching songs' : rows.length ? 'No originals in this filter' : 'No sample credits matched yet'}</b>
          {rows && (rows.length || query ? <button onClick={() => change('All', '')}>Show all samples</button> :
            <p>Originals appear here as JakeTunes finds sample credits for the songs in your library.</p>)}
        </div>}
    </div>
    <footer>{count} {count === 1 ? 'original' : 'originals'} {mode === 'New to me' ? 'missing from your library' :
      mode === 'In library' ? 'in your library' : 'across your songs'} · {failed ? 'Showing available credits only' :
      checked + ' releases checked in the album cache'} · MusicBrainz, Wikidata and selected credits</footer>
  </div>
}
