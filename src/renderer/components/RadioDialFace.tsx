import type { JSX } from 'react'
import { dialPosition, dialRow, dialTicks } from '../../common/radio-dial.ts'
import type { RadioPreset } from '../../common/jaketunes-radio.ts'

const TICKS = dialTicks()
/** Where a tick starts and ends, in hundredths of the glass: a station's reaches toward its number. */
const SPAN = { above: [39, 54], below: [46, 61], none: [46, 54] } as const

/**
 * What is printed on the glass of the Radio page's dial, and its needle. The numbers take turns
 * above and below the ticks, and the needle runs between the two rows, so it never crosses one.
 */
export default function RadioDialFace({ presets, needle, scanning, shown }: {
  presets: readonly RadioPreset[]
  /** 0…1 across the glass. */
  needle: number
  scanning: boolean
  /** The place whose number is lit; null for none. */
  shown: number | null
}): JSX.Element {
  return (
    <>
      <svg className="jt-rx-scale" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        {TICKS.map((t, i) => {
          const [y1, y2] = SPAN[t.row ?? 'none']
          return <line key={i} x1={t.pos * 1000} x2={t.pos * 1000} y1={y1} y2={y2} className={t.row ? 'jt-rx-tick jt-rx-tick--major' : 'jt-rx-tick'} />
        })}
      </svg>
      {presets.map((p) => (
        <span
          key={p.channel}
          className={`jt-rx-mark jt-rx-mark--${dialRow(p.place)}${p.served ? '' : ' jt-rx-mark--dim'}${p.place === shown ? ' jt-rx-mark--on' : ''}`}
          style={{ left: `${dialPosition(p.place) * 100}%` }}
        >
          {p.number}
        </span>
      ))}
      <div className={`jt-rx-needle${scanning ? ' jt-rx-needle--scanning' : ''}`} style={{ left: `${needle * 100}%` }} />
      <div className="jt-rx-glass" />
    </>
  )
}
