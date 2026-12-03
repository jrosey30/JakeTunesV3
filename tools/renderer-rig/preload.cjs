// Harness preload. Runs sandboxed with contextIsolation ON, exactly like the
// real one (src/main/index.ts:2577-2601), and exposes `window.electronAPI`
// through contextBridge, exactly like the real one (src/preload/index.ts:1342).
// The difference: every method is generated from api-surface.json (the real
// preload's own key list) and talks to the HARNESS main process, which holds a
// fake backend. No JakeTunes main-process code exists in this process tree.
//
//   invoke-kind  → ipcRenderer.invoke('harness:invoke', name, args)
//   send-kind    → ipcRenderer.send('harness:send', name, args)
//   on-kind      → listens on 'harness:event:<name>'; returns an unsubscribe
const { contextBridge, ipcRenderer } = require('electron')

const surface = ipcRenderer.sendSync('harness:surface')
const api = {}
const put = (path, fn) => {
  let o = api
  for (let i = 0; i < path.length - 1; i++) o = (o[path[i]] ??= {})
  o[path[path.length - 1]] = fn
}
for (const [name, m] of Object.entries(surface.methods)) {
  let fn
  if (m.kind === 'on') {
    const ch = 'harness:event:' + name
    fn = (...args) => {
      const cb = args[m.cbIndex] ?? args.find((a) => typeof a === 'function')
      if (typeof cb !== 'function') return () => {}
      const handler = (_e, ...payload) => cb(...payload)
      ipcRenderer.on(ch, handler)
      ipcRenderer.send('harness:send', '$subscribe', [name])
      return () => { ipcRenderer.removeListener(ch, handler); ipcRenderer.send('harness:send', '$unsubscribe', [name]) }
    }
  } else if (m.kind === 'send') {
    fn = (...args) => { ipcRenderer.send('harness:send', name, args) }
  } else {
    fn = (...args) => ipcRenderer.invoke('harness:invoke', name, args)
  }
  put(name.split('.'), fn)
}
contextBridge.exposeInMainWorld('electronAPI', api)
