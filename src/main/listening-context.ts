/**
 * Which music Jake chooses (Brief 278): this Mac's switch, and the way into the usage log.
 *
 * The window works out why each song started and ended (renderer/listening.ts, rules in
 * common/listening-context.ts) and sends it here, one way. It is written down only while this file,
 * outside the repo, holds the word `on`:
 *
 *   ~/.config/jaketunes/listening-context
 *
 * Read each time something would be written. Missing, unreadable or anything else is off, and so is a
 * dev-review run. No environment variable, setting or merge turns it on. The window is told once per
 * load, and only when it is on: off, not one message goes either way. So on takes effect at the next
 * launch, and off at once.
 *
 * It is never a play. It goes only into the usage log, which no counter and no scorer reads.
 */
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cleanListenEvent } from '../common/listening-context.ts'
import { MAX_EVENTS_PER_IPC } from '../common/usage-log.ts'
import { suppressListeningWrites } from './dev-review.ts'

export const LISTENING_SWITCH_FILE = join(homedir(), '.config', 'jaketunes', 'listening-context')
/** Main to window: it is on. */
export const LISTENING_ON = 'listening-context:on'
/** Window to main: what happened. */
export const LISTENING_EVENTS = 'listening-context:events'

/** Does this Mac keep why songs start? Never throws. */
export function listeningContextOn(file: string = LISTENING_SWITCH_FILE, env: NodeJS.ProcessEnv = process.env): boolean {
  if (suppressListeningWrites(env)) return false
  try {
    const s = statSync(file)
    return s.isFile() && s.size <= 64 && readFileSync(file, 'utf-8').trim() === 'on'
  } catch {
    return false
  }
}

export interface ListeningContextDeps<Sender> {
  on: (channel: string, handler: (e: { sender: Sender }, batch: unknown) => void) => void
  /** Is this one of the app's own windows? */
  ours: (sender: Sender) => boolean
  /** The usage log's own door (usage-log-store.ts): keeps the event's time. */
  write: (event: unknown) => void
  enabled?: () => boolean
}

export function registerListeningContext<Sender>(deps: ListeningContextDeps<Sender>): void {
  const enabled = deps.enabled ?? (() => listeningContextOn())
  deps.on(LISTENING_EVENTS, (e, batch) => {
    if (!deps.ours(e.sender) || !Array.isArray(batch) || batch.length > MAX_EVENTS_PER_IPC || !enabled()) return
    for (const raw of batch) {
      const event = cleanListenEvent(raw)
      if (event) deps.write(event)
    }
  })
}

/** A page has loaded: tell it, when it is on. */
export function tellListeningContext(send: (channel: string) => void, enabled: () => boolean = () => listeningContextOn()): void {
  if (enabled()) send(LISTENING_ON)
}
