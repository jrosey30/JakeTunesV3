/**
 * Whose cover the sidebar's bottom-left square wears (2026-12-16; Jake: "can
 * we also get the bottom left to actually be the song playing if on radio?").
 * The radio plays beside the library's own player, which keeps its paused song,
 * so the square went on showing that song's album under another one's sound.
 *
 * Radio on: the song on the air, as the library has it (a star or an edit made
 * since shows), or as the station sent it when this Mac's library doesn't have
 * it. Tuning: nothing yet. Radio off, or a station that would not come in: the
 * library's song, as before.
 */
export interface PanelRadio<R> { status: 'off' | 'tuning' | 'on' | 'unreachable' | 'nothing'; track: R | null }

export function coverPanelSong<T extends { id: number }, R extends { id: number }>(
  radio: PanelRadio<R>, tracks: readonly T[], parked: T | null,
): { song: T | R | null; radioOn: boolean } {
  if (radio.status !== 'on' && radio.status !== 'tuning') return { song: parked, radioOn: false }
  const row = radio.status === 'on' ? radio.track : null
  if (!row) return { song: null, radioOn: true }
  return { song: tracks.find((t) => t.id === row.id) ?? row, radioOn: true }
}
