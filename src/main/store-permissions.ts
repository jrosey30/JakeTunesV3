/**
 * What an embedded store's pages may ask this Mac for (2027-01-01).
 *
 * Electron says yes to everything unless told otherwise, so a page inside the
 * Bandcamp or Qobuz window could have had the microphone, the place or the
 * clipboard without a word. A store needs none of it: full screen for a video,
 * a Copy button, its own cookies inside a frame, and protected playback.
 */
const MAY_ASK: ReadonlySet<string> = new Set(['fullscreen', 'clipboard-sanitized-write', 'storage-access', 'top-level-storage-access', 'mediaKeySystem'])

/** Answered "no" when a page only looks, without asking. Anything not named here is answered as before. */
const NEVER: ReadonlySet<string> = new Set([
  'media', 'geolocation', 'notifications', 'clipboard-read', 'midi', 'midiSysex', 'serial', 'usb', 'hid',
  'bluetooth', 'idle-detection', 'display-capture', 'window-management', 'speaker-selection', 'fileSystem', 'openExternal',
])

export const storeMayAsk = (permission: string): boolean => MAY_ASK.has(permission)
export const storeMaySee = (permission: string): boolean => !NEVER.has(permission)

/** The two places Electron asks. Structural, so a test needs no Electron. */
export interface PermissionSession {
  setPermissionRequestHandler(handler: (wc: unknown, permission: string, callback: (granted: boolean) => void) => void): void
  setPermissionCheckHandler(handler: (wc: unknown, permission: string) => boolean): void
}

export function guardStorePermissions(session: PermissionSession): void {
  session.setPermissionRequestHandler((_wc, permission, callback) => callback(storeMayAsk(permission)))
  session.setPermissionCheckHandler((_wc, permission) => storeMaySee(permission))
}
