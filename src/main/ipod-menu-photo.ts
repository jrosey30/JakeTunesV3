/**
 * The iPod menu's photo (2026-12-13). Jake: "put the screen on this image and
 * really blend it in so it looks like its on that ipod". The image is Apple's
 * photo of a 1st-gen iPod; this repo is public, so it is never in the repo or
 * the build. It lives on Jake's Mac at userData/ipod-menu-photo.webp, and main
 * hands it to the page as a data URL (the renderer's CSP allows data: images).
 * No file (any other Mac): null, and the page draws its own screen as before.
 *
 * The channel takes nothing from the page. The one path is fixed here, and a
 * link that leads out of userData is refused (path-safety.ts, realpath).
 *
 * No Electron import: node --test loads it (ipod-menu-photo.test.ts).
 */
import { join } from 'node:path'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isPathInside } from './path-safety.ts'
import type { IpcRegistrar } from './ipc-register.ts'

export const IPOD_MENU_PHOTO_FILE = 'ipod-menu-photo.webp'
/** Far above the real one (115 KB); a data URL of anything bigger has no business on a page. */
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024

export const ipodMenuPhotoPath = (userData: string): string => join(userData, IPOD_MENU_PHOTO_FILE)

/** What the bytes are, by their first ones. Only pictures. */
function mimeOf(b: Buffer): string | null {
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png'
  return null
}

/** The photo as a data URL, or null (no file, not a picture, too big, or not really in userData). */
export async function readIpodMenuPhoto(userData: string): Promise<string | null> {
  try {
    const root = await realpath(userData)
    const real = await realpath(ipodMenuPhotoPath(userData))
    if (!isPathInside(real, root)) return null
    const st = await stat(real)
    if (!st.isFile() || st.size > MAX_PHOTO_BYTES) return null
    const bytes = await readFile(real)
    const mime = mimeOf(bytes)
    return mime ? `data:${mime};base64,${bytes.toString('base64')}` : null
  } catch {
    return null
  }
}

export function registerIpodMenuPhotoIpc(ipc: IpcRegistrar, userData: string): void {
  ipc.handle('ipod-menu-photo:get', async () => ({ ok: true, photo: await readIpodMenuPhoto(userData) }), { public: true })
}
