import { renderStudy, type RenderRequest } from './render.ts'

self.onmessage = (event: MessageEvent<RenderRequest>) => {
  const sounds = renderStudy(event.data)
  const transfer = sounds.flatMap(rows => rows.flatMap(row => row.channels.map(c => c.buffer as ArrayBuffer)))
  self.postMessage(sounds, { transfer })
}
