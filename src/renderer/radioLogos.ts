/**
 * The Radio stations' logos (2026-12-13; Jake: "put the logos in"), bundled
 * with the app like its other pictures (assets/musicman-avatar.png): one SVG
 * per station on the phone's dial, named `<channel>-<homemini station id>`.
 * The one place a station id is matched to its logo. homemini's own `logo` on
 * a station, when it sends one, wins (components/RadioStationLogo.tsx); a
 * station with neither keeps its name in the dial's type.
 * src/main/__tests__/radio-logos.test.ts checks every station has one, no id
 * is extra, and each file is a plain drawing (no script, no outside link, no
 * embedded picture).
 */
import type { RadioStationInfo } from '../common/jaketunes-radio'
import top100Logo from './assets/radio-logos/01-top100.svg'
import plaidLogo from './assets/radio-logos/02-plaid.svg'
import classicRockLogo from './assets/radio-logos/03-classic-rock.svg'
import deepCutsLogo from './assets/radio-logos/04-deep-cuts.svg'
import axLogo from './assets/radio-logos/05-ax.svg'
import y2kLogo from './assets/radio-logos/06-y2k.svg'
import indieSleazeLogo from './assets/radio-logos/07-indie-sleaze.svg'
import punkLogo from './assets/radio-logos/08-punk.svg'
import twelveInchLogo from './assets/radio-logos/09-twelve-inch.svg'
import oneHitWonderLogo from './assets/radio-logos/10-one-hit-wonder.svg'
import rocksurgenceLogo from './assets/radio-logos/11-rocksurgence.svg'
import randomLogo from './assets/radio-logos/12-random.svg'
import justificationLogo from './assets/radio-logos/13-justification.svg'
import wfanLogo from './assets/station-logos/wfan.png'
import winsLogo from './assets/station-logos/wins.png'
import wepnLogo from './assets/station-logos/wepn.png'

const LOGOS: Readonly<Record<string, string>> = {
  'top100': top100Logo,
  'plaid': plaidLogo,
  'classic-rock': classicRockLogo,
  'deep-cuts': deepCutsLogo,
  'ax': axLogo,
  'y2k': y2kLogo,
  'indie-sleaze': indieSleazeLogo,
  'punk': punkLogo,
  'twelve-inch': twelveInchLogo,
  'one-hit-wonder': oneHitWonderLogo,
  'rocksurgence': rocksurgenceLogo,
  'random': randomLogo,
  'justification': justificationLogo,
}

/** The real stations' own logos, the phone's (its StationLogos); the Mets have none, so their name stands in. */
const LIVE_LOGOS: Readonly<Record<string, string>> = { 'live-wfan': wfanLogo, 'live-wins': winsLogo, 'live-wepn': wepnLogo }

/** The bundled logo for a station id (homemini's, or a real station's), or null. */
export function bundledRadioLogo(stationId: string | null | undefined): string | null {
  return stationId ? LOGOS[stationId] ?? LIVE_LOGOS[stationId] ?? null : null
}

/** What a station wears: homemini's `logo` when it sends one, else the
 *  bundled one, else null (its name stands in). */
export function radioLogoSrc(station: Pick<RadioStationInfo, 'id' | 'logo'>): string | null {
  return station.logo ?? bundledRadioLogo(station.id)
}
