import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useLibrary } from '../../context/LibraryContext'
import { getQueue, queueKey, subscribeQueue } from '../DownloadStore/downloadQueue'
import { libraryMarks, ownsSong } from '../../../common/shop-search'
import type { QobuzSong } from '../../../common/qobuz-page'

// The songs of the album the Qobuz window is on (Jake, 2026-12-15). It sits
// beside the page, never over it: the page is a native view and covers
// anything drawn on top. One click on a song downloads that song.

export function QobuzSongs({ albumId, onPick }: { albumId: string; onPick: (song: QobuzSong) => void }) {
  const queue = useSyncExternalStore(subscribeQueue, getQueue)
  const { state: lib } = useLibrary()
  const marks = useMemo(() => libraryMarks(lib.tracks), [lib.tracks])
  const [answer, setAnswer] = useState<{ songs?: QobuzSong[]; error?: string } | null>(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let live = true
    setAnswer(null)
    const failed = { error: 'Couldn’t load the songs.' }
    void (window.electronAPI.qobuzAlbumSongs?.(albumId) ?? Promise.resolve(null))
      .then((r) => { if (live) setAnswer(r?.ok && r.songs ? { songs: r.songs } : { error: r?.error || failed.error }) })
      .catch(() => { if (live) setAnswer(failed) })
    return () => { live = false }
  }, [albumId, tries])

  return (
    <aside className="qobuz-songs" aria-label="Songs on this album">
      {!answer ? <p className="qobuz-songs__line">Loading songs…</p> : answer.error ? (
        <p className="qobuz-songs__line">
          {answer.error}
          <button type="button" className="qobuz-line__fix" onClick={() => setTries((n) => n + 1)}>Try again</button>
        </p>
      ) : (
        <ol className="qobuz-songs__list">
          {answer.songs?.map((song) => {
            const status = queue.find((q) => q.key === queueKey({ source: 'qobuz', mediaType: 'track', id: song.id, desc: '' }))?.status
            const busy = status === 'queued' || status === 'downloading'
            const have = status === 'done' || ownsSong(marks, song.artist, song.title)
            const say = !song.playable ? 'Not available' : busy ? 'Downloading…' : have ? 'In your library' : status === 'failed' ? 'Failed, try again' : ''
            return (
              <li key={song.id}>
                <button type="button" className="qobuz-song" disabled={!song.playable || busy || status === 'done'} onClick={() => onPick(song)} title={say || `Download ${song.title}`}>
                  <span className="qobuz-song__n">{song.number}</span>
                  <span className="qobuz-song__what">
                    <span className="qobuz-song__title">{song.title}</span>
                    {say || song.guest ? <span className="qobuz-song__sub">{say || song.guest}</span> : null}
                  </span>
                  <span className="qobuz-song__length">{song.length}</span>
                  <span className={`qobuz-song__mark${have ? ' qobuz-song__mark--have' : ''}`} aria-hidden="true">{busy ? '…' : have ? '✓' : song.playable ? '↓' : ''}</span>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </aside>
  )
}
