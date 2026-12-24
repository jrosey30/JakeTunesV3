/**
 * YOUR TEN (Brief 275, built 2026-12-24 to Jake's approved drawing; favourites since 2026-10-18,
 * ten since 2026-11-26): Jake's ranked artists as a wall of pictures across the top of the
 * Artists page, synced both ways with the phone through homemini (renderer/syncedPicks.ts).
 * Seven columns by two rows: #1 takes four cells, #2 two, #3 to #10 one each; a narrow page gets
 * four columns with #1 and #2 four cells each (styles/synced-picks.css). The number and the name
 * sit over the bottom of each picture on a dark fade; names wrap, never cut. The pictures are
 * artist-photo.ts portraits via artist-image://, an initials tile when there is none (never album
 * art). Click → the artist page; right-click → Replace… / Remove / Move Left / Move Right; an
 * empty slot is a quiet tile that opens the picker (library artists not already on the wall).
 */
import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import ContextMenu, { type MenuEntry } from './ContextMenu'
import PicksPicker, { type PickerItem } from './PicksPicker'
import { sessionArtistImages, hashColor, initials } from '../utils/artistPortrait'
import { canonicalArtist } from '../utils/artistAlias'
import { artistImageUrl } from '../artistPageModel'
import { setNotice } from '../activity'
import { useFavoriteArtists, saveFavoriteArtists, picksStatusLine, picksEditable } from '../syncedPicks'
import {
  clearSlot, countWord, favoriteArtistKey, moveSlot, placeInSlot, FAVORITE_ARTIST_SLOT_COUNT,
  type FavoriteSlot,
} from '../../common/synced-picks'
import '../styles/synced-picks.css'

export interface FavoriteCandidate {
  name: string
  albums: number
  songs: number
}

interface Props {
  /** The library's artists (ArtistsView's canonical cards). */
  artists: FavoriteCandidate[]
  onOpenArtist: (name: string) => void
}

const plural = (n: number, w: string): string => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`

/** `from` is the state `next` was built from (see IslandAlbumsShelf commit). */
async function commit(next: FavoriteSlot[], from: { tailKnown?: boolean }): Promise<void> {
  const r = await saveFavoriteArtists(next, from.tailKnown === true)
  // A refused save (homemini's 400 sentence, or "not synced yet") — say it.
  if (!r.ok) setNotice(r.error, { kind: 'error' })
}

/** The widths asked of artist-image:// (2x of what is drawn): the two big tiles, a single cell, a picker row. */
const BIG_PHOTO = 640
const CELL_PHOTO = 360
const PICKER_PHOTO = 96

function Portrait({ name, slug, size }: { name: string; slug: string | null | undefined; size: number }): JSX.Element {
  return slug
    ? <img src={artistImageUrl(slug, size)} alt="" draggable={false} decoding="async" />
    : <div className="ag-ini" style={{ background: hashColor(name) }}>{initials(name.replace(/^the\s+/i, ''))}</div>
}

export default function FavoriteArtistsRow({ artists, onOpenArtist }: Props): JSX.Element {
  const picks = useFavoriteArtists()
  const values = picks.values
  const [menu, setMenu] = useState<{ x: number; y: number; slot: number } | null>(null)
  const [picking, setPicking] = useState<number | null>(null)
  const [photos, setPhotos] = useState<Map<string, string | null>>(() => new Map(sessionArtistImages))

  // nameKey of the canonical name → the library's card (the phone may spell
  // the artist differently: "beyonce", "The Beatles" vs "Beatles").
  const byKey = useMemo(() => {
    const m = new Map<string, FavoriteCandidate>()
    for (const a of artists) {
      const k = favoriteArtistKey(a.name)
      if (k && !m.has(k)) m.set(k, a)
    }
    return m
  }, [artists])
  const cardFor = (name: string): FavoriteCandidate | undefined =>
    byKey.get(favoriteArtistKey(canonicalArtist(name))) ?? byKey.get(favoriteArtistKey(name))

  // Portraits for the names (single-flight + 30-day cache live in main).
  useEffect(() => {
    let live = true
    for (const v of values) {
      if (!v) continue
      const name = cardFor(v)?.name ?? v
      if (sessionArtistImages.has(name)) continue
      window.electronAPI.getArtistImage(name).then((r) => (r.ok ? r.slug : null)).catch(() => null).then((slug) => {
        sessionArtistImages.set(name, slug)
        if (live) setPhotos((prev) => new Map(prev).set(name, slug))
      })
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, byKey])

  // Read-only until homemini's document has been seen once (picksEditable).
  const editable = picksEditable(picks)
  const choose = (slot: number): void => {
    if (editable) setPicking(slot)
    else setNotice('Offline — editing unlocks after the first sync.')
  }

  const menuItems = (slot: number): MenuEntry[] => {
    if (!values[slot]) return [{ label: 'Choose Artist…', disabled: !editable, onClick: () => setPicking(slot) }]
    return [
      { label: 'Replace…', disabled: !editable, onClick: () => setPicking(slot) },
      { label: 'Remove', disabled: !editable, onClick: () => { void commit(clearSlot(values, slot), picks) } },
      { separator: true },
      { label: 'Move Left', disabled: !editable || slot === 0, onClick: () => { void commit(moveSlot(values, slot, -1), picks) } },
      { label: 'Move Right', disabled: !editable || slot === FAVORITE_ARTIST_SLOT_COUNT - 1, onClick: () => { void commit(moveSlot(values, slot, 1), picks) } },
    ]
  }

  const candidates = useMemo((): Map<string, FavoriteCandidate> => {
    if (picking === null) return new Map()
    const occupied = new Set(values.filter((v, i): v is string => v !== null && i !== picking).map((v) => favoriteArtistKey(cardFor(v)?.name ?? v)))
    const out = new Map<string, FavoriteCandidate>()
    for (const [k, a] of byKey) if (!occupied.has(k) && a.name !== 'Unknown Artist') out.set(k, a)
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking, values, byKey])
  const pickerItems = useMemo((): PickerItem[] => [...candidates.entries()].map(([key, a]) => ({
    key,
    title: a.name,
    subtitle: [a.albums ? plural(a.albums, 'album') : '', plural(a.songs, 'song')].filter(Boolean).join(' · '),
    art: <Portrait name={a.name} slug={photos.get(a.name)} size={PICKER_PHOTO} />,
  })), [candidates, photos])

  const open = (slot: number): void => {
    const v = values[slot]
    if (!v) { choose(slot); return }
    const card = cardFor(v)
    if (card) onOpenArtist(card.name)
    else setNotice(`${v} isn't in this library`)
  }

  const status = picksStatusLine(picks)

  return (
    <section className="fav" aria-label="Favorite artists">
      <div className="fav-head">
        <h2 className="ag-lab">Your {countWord(FAVORITE_ARTIST_SLOT_COUNT)} <small>the same {countWord(FAVORITE_ARTIST_SLOT_COUNT)} as on your phone</small></h2>
        {status && <span className={`picks-status picks-status--${status.tone}`}>{status.text}</span>}
      </div>
      <div className="fav-wall-box">
        <div className="fav-wall">
          {values.map((v, i) => {
            const act = v ? () => open(i) : () => choose(i)
            const common = {
              role: 'button' as const,
              tabIndex: 0,
              onClick: act,
              onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() } },
              onContextMenu: (e: ReactMouseEvent) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, slot: i }) },
            }
            if (!v) {
              return (
                <div
                  key={i}
                  {...common}
                  className={`fav-tile fav-tile--n${i + 1} fav-tile--empty`}
                  title={`Favorite artist ${i + 1} — choose an artist`}
                  aria-label={`Empty favorite artist slot ${i + 1}. Choose an artist.`}
                >
                  <div className="fav-cap">
                    <span className="fav-num">{i + 1}</span>
                    <span className="fav-sub">Choose an artist</span>
                  </div>
                </div>
              )
            }
            const card = cardFor(v)
            const name = card?.name ?? v
            return (
              <div
                key={i}
                {...common}
                className={`fav-tile fav-tile--n${i + 1}${card ? '' : ' fav-tile--missing'}`}
                title={`${i + 1}. ${name}${card ? '' : ' (not in this library)'}`}
                aria-label={`Favorite artist number ${i + 1}: ${name}`}
              >
                <Portrait name={name} slug={photos.get(name)} size={i < 2 ? BIG_PHOTO : CELL_PHOTO} />
                <span className="fav-fade" aria-hidden="true" />
                <div className="fav-cap">
                  <span className="fav-num">{i + 1}</span>
                  <span className="fav-name">{name}</span>
                  {i < 2 && card && <span className="fav-sub">{plural(card.songs, 'song')}</span>}
                </div>
              </div>
            )
          })}
        </div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.slot)} onClose={() => setMenu(null)} />}
      {picking !== null && (
        <PicksPicker
          title={`Favorite artist #${picking + 1}`}
          sub={`Pick from the artists in your library. Your phone gets the same ${countWord(FAVORITE_ARTIST_SLOT_COUNT)}.`}
          placeholder="Search artists"
          items={pickerItems}
          emptyText="No artists in the library yet."
          shape="round"
          onClose={() => setPicking(null)}
          onPick={(key) => {
            const a = candidates.get(key)
            const slot = picking
            setPicking(null)
            if (a) void commit(placeInSlot(values, slot, a.name, favoriteArtistKey), picks)
          }}
        />
      )}
    </section>
  )
}
