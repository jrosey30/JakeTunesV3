/**
 * The library save worker thread (Project Fluidity Step 3): runs library-save-ops.ts off the
 * main thread. A message is { id, op, args }; the answer is { id, ok, result } or
 * { id, ok: false, error }. main/library-save-worker-client.ts owns the thread.
 */
import { parentPort } from 'node:worker_threads'
import { createSaveOps, type SaveOp } from './library-save-ops.ts'

const ops = createSaveOps()

parentPort?.on('message', (m: { id: number; op: SaveOp; args: never }) => {
  ops.run(m.op, m.args).then(
    (result) => parentPort?.postMessage({ id: m.id, ok: true, result }),
    (err: unknown) => parentPort?.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) }),
  )
})
