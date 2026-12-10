// Node module hooks for the tests that run the REAL sync engine (sync-engine/index.ts)
// against simulated iPods in temp folders (Brief 270). Only what can't load outside the
// app, or could reach a real device, is replaced:
//
//   electron          a stub: paths under the test's temp dir (JT_USER_DATA)
//   main/state-dir    a stub: STATE_DIR is that temp dir; the NAS is never looked for
//   main/platform     the real module, with findIpodMount, listMountPoints, remountVolume
//                     and ejectVolume replaced: a test can never find, remount or eject
//                     an iPod that is really plugged into this Mac
//   a relative import with no extension resolves to its .ts or /index.ts, as vite does.
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const DIR = () => process.env.JT_USER_DATA || '/nonexistent/userdata'
const APP = () => process.env.JT_APP_ROOT || '/nonexistent/app'
const PLATFORM = fileURLToPath(new URL('../platform.ts', import.meta.url))

const STUBS = {
  electron: () => `
    const userData = ${JSON.stringify(DIR())}
    export const app = {
      getPath: (k) => (k === 'userData' ? userData : userData + '/' + k), getAppPath: () => ${JSON.stringify(APP())},
      getName: () => 'JakeTunes', getVersion: () => 'test', isPackaged: false,
    }
    export const powerSaveBlocker = { start: () => 0, stop: () => {} }
    export const powerMonitor = { on() {} }
    export const shell = {}; export const dialog = {}; export const ipcMain = { handle() {}, on() {} }
    export const BrowserWindow = { getAllWindows: () => [] }; export const net = {}; export const nativeImage = {}
    export const Notification = class {}; export const safeStorage = {}; export const systemPreferences = {}
    export default { app }
  `,
  statedir: () => `
    export const STATE_DIR = ${JSON.stringify(DIR())}
    export const STATE_IS_NAS = false
    export const NAS_STATE_DIR_PATH = '/nonexistent/nas'
    export const isAwayFromHome = async () => true
    export const nasAvailable = async () => false
    export const isNasMounted = () => false
    export const onNasRecovery = () => {}
    export function isSaveLocked() { return null }
    export function startNasReconnectWatcher() {}
  `,
  platform: () => `
    export * from ${JSON.stringify(pathToFileURL(PLATFORM).href + '?real')}
    export const findIpodMount = async () => { globalThis.__JT_FIND_IPOD_CALLS = (globalThis.__JT_FIND_IPOD_CALLS ?? 0) + 1; return null }
    export const listMountPoints = async () => []
    export const remountVolume = async (m) => (globalThis.__JT_REMOUNT ? globalThis.__JT_REMOUNT(m) : { ok: true, mountPoint: m })
    export const ejectVolume = async () => { throw new Error('a test may not eject a volume') }
    export const noteVolumesChanged = () => {}
  `,
}

function stubFor(specifier, parentURL) {
  if (specifier === 'electron') return 'electron'
  if (!specifier.startsWith('.') || !parentURL?.startsWith('file:')) return null
  const path = new URL(specifier, parentURL).pathname
  if (/\/main\/state-dir(\.ts)?$/.test(path)) return 'statedir'
  if (/\/main\/platform(\.ts)?$/.test(path)) return 'platform'
  return null
}

export async function resolve(specifier, context, next) {
  const stub = stubFor(specifier, context.parentURL)
  if (stub) return { url: `sync-engine-stub:${stub}`, shortCircuit: true }
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier, context.parentURL)
    const path = fileURLToPath(url)
    if (!existsSync(path) && existsSync(`${path}.ts`)) return next(`${url.href}.ts`, context)
    if (existsSync(`${path}/index.ts`)) return next(`${url.href}/index.ts`, context)
  }
  return next(specifier, context)
}

export async function load(url, context, next) {
  if (url.startsWith('sync-engine-stub:')) {
    return { format: 'module', source: STUBS[url.slice('sync-engine-stub:'.length)](), shortCircuit: true }
  }
  return next(url, context)
}
