/// <reference types="electron-vite/node" />
/**
 * Starts the library save worker thread (library-save-worker.ts), bundled by electron-vite as
 * its own entry (`?nodeWorker`). Kept apart so the modules tests import never touch the build's
 * worker syntax (Project Fluidity Step 3).
 */
import startLibrarySaveWorker from './library-save-worker?nodeWorker'
import type { Worker } from 'node:worker_threads'

export function startLibrarySaveThread(): Worker {
  return startLibrarySaveWorker({ name: 'library-save' })
}
