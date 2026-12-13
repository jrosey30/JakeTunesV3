/**
 * A Radio station's logo (2026-12-13; Jake: "station should appear in the now
 * playing pill"). One slot, two sizes: big in the receiver's display window,
 * a small mark in the toolbar pill. homemini's `logo` (an image address) when
 * the station has one; until then the station's name set in the dial's type.
 */
import type { RadioStationInfo } from '../../common/jaketunes-radio'
import '../styles/jt-radio-logo.css'

export default function RadioStationLogo({ station, size }: { station: Pick<RadioStationInfo, 'name' | 'logo'>; size: 'display' | 'mark' }): JSX.Element {
  const cls = `jt-station-logo jt-station-logo--${size}`
  return station.logo
    ? <img className={`${cls} jt-station-logo--image`} src={station.logo} alt={station.name} draggable={false} />
    : <span className={cls}>{station.name}</span>
}
