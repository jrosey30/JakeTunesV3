// Brief 122 — dedicated 30-second preview player for "Listen to the List".
//
// Deliberately SEPARATE from the Howler music engine (useAudio): previews
// must never touch the queue, now-playing, play-counts, crossfade, or any
// of the load-bearing playback machinery. This owns a single
// HTMLAudioElement and exposes a useSyncExternalStore-compatible snapshot
// so the now-playing pill (NowPlaying.tsx) can render the preview with the
// same iTunes scrubber the real player uses.
//
// Pausing/resuming the user's actual music around a preview is NOT done
// here (no hook access) — NowPlaying watches `playingId` transitions and
// calls togglePlayPause, since it already holds the useAudio handle.

export interface PreviewState {
  playingId: string | null
  title: string
  artist: string
  position: number
  duration: number
}

let state: PreviewState = { playingId: null, title: '', artist: '', position: 0, duration: 0 }
const listeners = new Set<() => void>()
let audio: HTMLAudioElement | null = null
let onFailure: (() => void) | undefined
let startTimer: ReturnType<typeof setTimeout> | undefined

function clearStartTimer(): void {
  clearTimeout(startTimer)
  startTimer = undefined
}

function failed(): void {
  const notify = onFailure
  stopPreview()
  notify?.()
}

function emit(): void {
  for (const l of listeners) l()
}

// New object only on real change → getSnapshot returns a stable reference
// between emits (required by useSyncExternalStore).
function setState(patch: Partial<PreviewState>): void {
  state = { ...state, ...patch }
  emit()
}

function ensureAudio(): HTMLAudioElement {
  if (audio) return audio
  const a = new Audio()
  a.addEventListener('timeupdate', () => setState({ position: a.currentTime }))
  a.addEventListener('loadedmetadata', () => setState({ duration: isFinite(a.duration) ? a.duration : 30 }))
  a.addEventListener('ended', () => stopPreview())
  a.addEventListener('error', () => {
    // 2026-09-01: "previews stopped playing again" recovered on restart
    // with no evidence — this handler was swallowing it. Name the failure
    // so the next occurrence is diagnosable from the console.
    const err = a.error
    console.warn(`[preview] media error code=${err?.code ?? '?'} msg=${err?.message || ''} src=${(a.src || '').slice(0, 90)}`)
    failed()
  })
  audio = a
  return a
}

/** A preview comes up from silence over this long (2026-12-12). Deezer's clips are
 *  cut from the middle of a song: about 30 ms of silence, then the music at full
 *  level mid-note, which pops ("a slight audio glitch before it does play
 *  correctly"; measured on three clips). */
export const PREVIEW_FADE_IN_MS = 200
let fade: ReturnType<typeof setInterval> | null = null
let sampleVolume = 0

/** Only the Samples page uses the preview element for full local songs. */
export function setSamplePreviewVolume(volume: number): void {
  sampleVolume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0
  if (audio && state.playingId?.startsWith('samples/')) {
    // A mute also takes effect immediately during the short opening fade.
    audio.volume = fade ? Math.min(audio.volume, sampleVolume) : sampleVolume
  }
}

function stopFade(): void {
  if (fade) { clearInterval(fade); fade = null }
}

/** Play from silence and bring the level up (eased), so the cut-in never pops. */
function startFadedIn(a: HTMLAudioElement, id: string): void {
  stopFade()
  a.volume = 0
  const t0 = Date.now()
  fade = setInterval(() => {
    const x = Math.min(1, (Date.now() - t0) / PREVIEW_FADE_IN_MS)
    a.volume = x * x * (id.startsWith('samples/') ? sampleVolume : 1)
    if (x >= 1) stopFade()
  }, 10)
  const owner = onFailure
  const same = () => state.playingId === id && onFailure === owner
  if (owner) startTimer = setTimeout(() => { if (same()) failed() }, 10_000)
  a.play().then(() => { if (same()) clearStartTimer() }, () => { if (same()) failed() })
}

export function subscribePreview(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function getPreviewSnapshot(): PreviewState {
  return state
}

export function playPreview(id: string, url: string, title: string, artist: string, onError?: () => void): void {
  const a = ensureAudio()
  clearStartTimer()
  onFailure = onError
  setState({ playingId: id, title, artist, position: 0, duration: 0 })
  // Deezer preview URLs are SIGNED + TIME-LIMITED — the ones cached on
  // discovery cards expire on the shelf and 403 (media error code 4, the
  // 2026-09-01 console capture). Re-resolve a fresh URL at play time;
  // fall back to the cached one if the refresh misses (it may still be
  // inside its window).
  if (/\bdzcdn\.net\//.test(url) && window.electronAPI.refreshDeezerPreview) {
    void window.electronAPI.refreshDeezerPreview(artist, title)
      .then((r) => {
        if (state.playingId !== id) return  // user moved on mid-refresh
        a.src = (r.ok && r.previewUrl) ? r.previewUrl : url
        a.currentTime = 0
        startFadedIn(a, id)
      })
      .catch(() => {
        if (state.playingId !== id) return
        a.src = url
        a.currentTime = 0
        startFadedIn(a, id)
      })
    return
  }
  a.src = url
  a.currentTime = 0
  startFadedIn(a, id)
}

/** ▶ on a reco: start it, or stop it if it's already the playing one. */
export function togglePreview(id: string, url: string, title: string, artist: string): void {
  if (state.playingId === id) {
    stopPreview()
    return
  }
  playPreview(id, url, title, artist)
}

/**
 * ▶ on a song with no preview link of its own (a library song suggested for a
 * playlist, 2026-12-12): shown as playing at once, looked up by artist and title
 * (main's strict Deezer match; a wrong preview is worse than none), played if
 * found. Nothing found: it stops showing as playing. A press on another song
 * while this one is being looked up wins.
 */
export function togglePreviewByName(id: string, title: string, artist: string): void {
  if (state.playingId === id) {
    stopPreview()
    return
  }
  const a = ensureAudio()
  clearStartTimer()
  onFailure = undefined
  try { a.pause() } catch { /* ignore */ }
  setState({ playingId: id, title, artist, position: 0, duration: 0 })
  const lookup = window.electronAPI?.refreshDeezerPreview
  if (!lookup) { stopPreview(); return }
  void lookup(artist, title)
    .then((r) => {
      if (state.playingId !== id) return
      if (!r.ok || !r.previewUrl) {
        console.warn(`[preview] none found for ${artist} - ${title}`.slice(0, 120))
        stopPreview()
        return
      }
      a.src = r.previewUrl
      a.currentTime = 0
      startFadedIn(a, id)
    })
    .catch(() => { if (state.playingId === id) stopPreview() })
}

export function stopPreview(): void {
  clearStartTimer()
  onFailure = undefined
  stopFade()
  if (audio) {
    try { audio.pause() } catch { /* ignore */ }
  }
  if (state.playingId !== null) setState({ playingId: null, position: 0, duration: 0 })
}

/** Scrubber drag/click from the pill. */
export function seekPreview(seconds: number): void {
  if (!audio) return
  audio.currentTime = seconds
  setState({ position: seconds })
}

/** Read the same playback clock as the scrubber between timeupdate events.
 * An old view must never follow a new preview. */
export function previewTimeFor(id: string): number {
  return audio && state.playingId === id ? audio.currentTime : 0
}
