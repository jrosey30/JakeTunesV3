import { useMemo, useState } from 'react'
import type { Track } from '../types'
import { cueProblem, type RecordCue, type Study } from './score'

function Picker({ library, pick }: { library: Track[]; pick: (track: Track) => void }) {
  const [query, setQuery] = useState('')
  const matches = useMemo(() => {
    const words = query.toLowerCase().trim().split(/\s+/)
    const rows: Track[] = []
    for (const t of library) {
      if (!t.path || t.audioMissing) continue
      const text = (t.title + ' ' + t.artist + ' ' + t.album).toLowerCase()
      if (words.every(w => text.includes(w))) rows.push(t)
      if (rows.length === 8) break
    }
    return rows
  }, [library, query])
  return <div className="sb-picker">
    <input type="search" autoFocus placeholder="Search by song, artist or album" aria-label="Search library"
      value={query} onChange={e => setQuery(e.target.value)} />
    {matches.map(t => <button key={t.id} onClick={() => pick(t)}>
      <b>{t.title}</b> · {t.artist} · {t.album} {t.year || ''} · #{t.id}
    </button>)}
    {!matches.length && <p>No playable matches in your library.</p>}
  </div>
}

export function CueEditor({ initial, library, apply, cancel }: {
  initial: Study; library: Track[]; apply: (study: Study) => void; cancel?: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [picker, setPicker] = useState(-1)
  const { power, records, bpm } = draft
  const patch = (i: number, next: Partial<RecordCue>) => setDraft(old => ({
    ...old, records: old.records.map((cue, n) => i === n ? { ...cue, ...next } : cue),
  }))
  const problems = records.map(c => c.track ? cueProblem(c, c.track.duration / 1000) : null)
  const hasSample = records.slice(1).some(c => c.track)
  return <div className="sb-editor">
    <div className="sb-fields">
      <h2>{power ? 'Match the records' : 'Build a breakdown'}</h2>
      <label>Tempo <input aria-label="BPM" type="number" min={50} max={200} disabled={power}
        value={bpm || ''} onChange={e => setDraft({ ...draft, bpm: Number(e.target.value) })} /> BPM</label>
    </div>
    <p>{power ? 'Adjust the start in seconds to line up a different pressing. Unmatched records are left out.' :
      'Pick up to three records. Each clip splits into four equal cuts. Type A, B, C or D for each two-beat step, or a dash for silence.'}</p>
    {records.map((c, i) => <section key={i}>
      <div className="sb-fields">
        <div>
          <small>{i === 0 ? 'Original' : power ? c.title + ' · ' + c.artist : 'Sample ' + i}</small>
          {c.track && <strong>{c.track.title} · {c.track.artist}</strong>}
        </div>
        {i > 0 && <>
          {c.track && <button onClick={() => patch(i, { track: null })}>Remove</button>}
          <button onClick={() => setPicker(i === picker ? -1 : i)}>
            {picker === i ? 'Cancel search' : c.track ? 'Change' : 'Choose song'}</button>
        </>}
      </div>
      {i === picker && <Picker library={library} pick={track => { patch(i, { track }); setPicker(-1) }} />}
      {c.track && <div className="sb-timing">
        <label>Start (s) <input type="number" min="0" step="0.01" value={Number.isFinite(c.start) ? c.start : ''}
          onChange={e => patch(i, { start: e.target.valueAsNumber })} /></label>
        {!power && <label>Length (s) <input type="number" min="0.5" max="16" step="0.01"
          value={Number.isFinite(c.seconds) ? c.seconds : ''} onChange={e => patch(i, { seconds: e.target.valueAsNumber })} /></label>}
        {!power && i > 0 && <label>Pattern <input type="text" maxLength={8} value={c.pattern} spellCheck={false}
          onChange={e => patch(i, { pattern: e.target.value.toUpperCase() })} /></label>}
      </div>}
      {problems[i] && <p role="alert">{problems[i]}</p>}
    </section>)}
    <div className="sb-fields">
      <span>Edits last until you close this window.</span>
      {cancel && <button onClick={cancel}>Cancel</button>}
      <button className="sb-action" disabled={problems.some(Boolean) || bpm < 50 || bpm > 200 || (!power && !hasSample)}
        onClick={() => apply(draft)}>Build breakdown</button>
    </div>
  </div>
}
