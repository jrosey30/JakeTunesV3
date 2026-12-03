/**
 * Re-entering a page whose subject lives in a module store: put the subject back
 * BEFORE the page's SET_VIEW, so the page opens on that concert / mixtape /
 * iPod playlist / mix. One rule for Back / Forward (NavigationContext) and for
 * the page a relaunch reopens (App.tsx), so the two can't drift apart
 * (Project Fluidity P0-4, 2026-12-02).
 */
import { detailSubjectFor, type NavLocation } from './nav-history'
import { setConcertKey } from './concertNav'
import { setMixtapeId } from './mixtapes'
import { setOpenIpodPlaylistKey } from './ipodPlaylists'
import { reopenMix } from './utils/activeMix'

/**
 * Puts `t`'s subject back into its store. Returns the location to dispatch: `t`
 * itself, or `t` without its subject when that subject can't be put back (a mix
 * this session never opened), so restoreActionFor falls back to the list page.
 */
export function enterSubjectOf(t: NavLocation): NavLocation {
  const subject = detailSubjectFor(t)
  if (!subject) return t
  switch (subject.store) {
    case 'concert': setConcertKey(subject.key); return t
    case 'mixtape': setMixtapeId(subject.key); return t
    case 'ipod-playlist': setOpenIpodPlaylistKey(subject.key); return t
    case 'mix': return reopenMix(subject.key) ? t : { ...t, detailKey: null }
  }
}
