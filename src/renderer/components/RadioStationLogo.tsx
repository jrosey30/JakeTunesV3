/**
 * A Radio station's logo (2026-12-13; Jake: "station should appear in the now
 * playing pill", then "put the logos in"). One slot, two sizes: big in the
 * receiver's display window, a 32 px mark at the toolbar pill's left. The
 * picture is renderer/radioLogos.ts's (bundled, or homemini's `logo` when it
 * sends one); a station with neither shows its name in the dial's type.
 */
import type { RadioStationInfo } from '../../common/jaketunes-radio'
import { radioLogoSrc } from '../radioLogos'
import '../styles/jt-radio-logo.css'

export default function RadioStationLogo({ station, size }: { station: Pick<RadioStationInfo, 'id' | 'name' | 'logo'>; size: 'display' | 'mark' }): JSX.Element {
  const cls = `jt-station-logo jt-station-logo--${size}`
  const src = radioLogoSrc(station)
  return src
    ? <img className={`${cls} jt-station-logo--image`} src={src} alt={station.name} draggable={false} />
    : <span className={cls}>{station.name}</span>
}
