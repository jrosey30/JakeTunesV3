/**
 * The Genres page: "Browse" is the original column browser (GenresView,
 * untouched — it's on the do-not-touch list), "Icebergs" is the genre
 * iceberg (2026-10-11, Jake chose the Genres page as its home).
 *
 * 2026-12-13 (Jake: "slowly phase out the traditional genres page and phase in icebergs as the
 * genre page. it should always be called genres in the side bar"): Icebergs opens first and is the
 * first tab; Browse stays as the second until the usage log shows it unused (dx.nav to 'genres'
 * with mode 'browse'), then it goes. The sidebar keeps the name Genres.
 */
import { useState } from 'react'
import GenresView from './GenresView'
import GenreIcebergView from './GenreIcebergView'
import { usage } from '../usageLog'

type Mode = 'browse' | 'icebergs'
let lastMode: Mode = 'icebergs'

export default function GenresPage(): JSX.Element {
  const [mode, setMode] = useState<Mode>(lastMode)
  // Logged so the Friday read can tell when Browse goes unused (then it is removed).
  const pick = (m: Mode): void => { lastMode = m; setMode(m); usage('action', 'genres.tab', { detail: { tab: m } }) }
  return (
    <div className="genres-page">
      <div className="genres-page__toggle" role="tablist" aria-label="Genres">
        {(['icebergs', 'browse'] as Mode[]).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} className={`genres-page__tab${mode === m ? ' genres-page__tab--on' : ''}`} onClick={() => pick(m)}>
            {m === 'browse' ? 'Browse' : 'Icebergs'}
          </button>
        ))}
      </div>
      <div className="genres-page__body">{mode === 'browse' ? <GenresView /> : <GenreIcebergView />}</div>
    </div>
  )
}
