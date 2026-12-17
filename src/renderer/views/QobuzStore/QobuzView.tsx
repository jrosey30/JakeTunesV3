import { useEffect, useState, useSyncExternalStore } from 'react'
import { useEmbeddedStore, StoreNavButtons, type EmbeddedStoreApi } from '../EmbeddedStore/useEmbeddedStore'
import { enqueue, getQueue, queueKey, subscribeQueue } from '../DownloadStore/downloadQueue'
import { openPreferences } from '../DownloadStore/credential-notice-store'
import { qobuzDownloadTarget, qobuzPageName, qobuzSongName, type QobuzSong } from '../../../common/qobuz-page'
import { QobuzSongs } from './QobuzSongs'
import '../BandcampStore/store-header.css'
import './qobuz-store.css'

// The Qobuz window (Jake, 2026-12-13): the real site in the same embedded
// window as Bandcamp, with one button in its header. Download reads the page
// the window is on at the moment of the click and queues that album, song or
// playlist by its Qobuz id; the job runs and shows in Downloads like any other.
// On any other page the button is off. On an album, Songs opens its songs beside
// the page to take just one (2026-12-15); it stays open from album to album. Jake signs in to Qobuz in the window
// himself; the download itself uses the account in Preferences → Music Sources.

const QOBUZ_API: EmbeddedStoreApi = {
  mount: (b) => window.electronAPI.qobuzMount?.(b),
  resize: (b) => window.electronAPI.qobuzResize?.(b),
  unmount: () => window.electronAPI.qobuzUnmount?.(),
  setVisible: (v) => window.electronAPI.qobuzSetVisible?.(v),
  navState: () => window.electronAPI.qobuzNavState?.(),
  goBack: () => window.electronAPI.qobuzGoBack?.(),
  goForward: () => window.electronAPI.qobuzGoForward?.(),
  onUrlChanged: (cb) => window.electronAPI.onQobuzUrlChanged?.(cb),
}

export default function QobuzView() {
  const store = useEmbeddedStore(QOBUZ_API)
  const target = qobuzDownloadTarget(store.url)
  const queue = useSyncExternalStore(subscribeQueue, getQueue)
  const job = target ? queue.find((q) => q.key === queueKey({ source: 'qobuz', mediaType: target.mediaType, id: target.id, desc: '' })) : undefined
  const busy = job?.status === 'queued' || job?.status === 'downloading'
  const done = job?.status === 'done'
  const label = busy ? 'Downloading…' : done ? 'In your library' : 'Download'
  // A line Jake has to act on (no Qobuz account); it goes when the page changes.
  const [notConnected, setNotConnected] = useState(false)
  useEffect(() => { setNotConnected(false) }, [store.url])
  const failed = job?.status === 'failed' ? (job.primary || 'Download failed') : null

  const albumId = target?.mediaType === 'album' ? target.id : null
  const [songsOpen, setSongsOpen] = useState(false)

  /** False when there is no Qobuz account, with the line that says so. */
  const connected = async (): Promise<boolean> => {
    const account = await window.electronAPI.streamripGetQobuz?.().catch(() => null)
    if (!account?.ok || account.configured) return true
    setNotConnected(true)
    return false
  }
  const toggleSongs = (): void => {
    if (!songsOpen) { setNotConnected(false); void connected() }
    setSongsOpen(!songsOpen)
  }
  const downloadSong = async (song: QobuzSong): Promise<void> => {
    setNotConnected(false)
    if (!await connected()) return
    enqueue({ kind: 'id', source: 'qobuz', mediaType: 'track', id: song.id, desc: qobuzSongName(song), artist: song.artist, title: song.title })
  }
  const download = async (): Promise<void> => {
    setNotConnected(false)
    // The page the window is on now, not the one last heard about.
    const now = await window.electronAPI.qobuzNavState?.()
    const target = qobuzDownloadTarget(now?.url ?? '')
    if (!target) return
    if (!await connected()) return
    enqueue({ kind: 'id', source: 'qobuz', mediaType: target.mediaType, id: target.id, desc: qobuzPageName(now?.title, target.mediaType) })
  }

  return (
    <div className="store-view-root" style={{ paddingBottom: store.deckLoaded ? 78 : 0 }}>
      <div className="store-library-header">
        <StoreNavButtons store={store} api={QOBUZ_API} />
        <button type="button" className="qobuz-download" onClick={() => void download()} disabled={!target || busy || done}>{label}</button>
        {albumId ? (
          <button type="button" className="qobuz-songs-toggle" aria-expanded={songsOpen} onClick={toggleSongs}>Songs</button>
        ) : null}
        {notConnected ? (
          <span className="qobuz-line">
            {'Qobuz isn’t connected.'}
            <button type="button" className="qobuz-line__fix" onClick={() => openPreferences('Music Sources')}>Open Music Sources</button>
          </span>
        ) : failed ? <span className="qobuz-line">{failed}</span> : null}
      </div>
      <div className="qobuz-body">
        <div ref={store.ref} className="store-view-embed" aria-label="Qobuz" />
        {songsOpen && albumId ? <QobuzSongs key={albumId} albumId={albumId} onPick={(song) => void downloadSong(song)} /> : null}
      </div>
    </div>
  )
}
