export class SampleProblem extends Error {}

/** Reject on time even if an IPC reply never arrives. Abort fetch and body
 * reads too. Electron IPC and Web Audio can settle late, so discard those. */
export function sampleStep<T>(parent: AbortSignal, ms: number, message: string,
  start: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    parent.throwIfAborted()
    const controller = new AbortController()
    const cancel = () => { finish(); reject(parent.reason) }
    const timer = setTimeout(() => { finish(); reject(new SampleProblem(message)) }, ms)
    function finish() {
      clearTimeout(timer)
      parent.removeEventListener('abort', cancel)
      controller.abort()
    }
    parent.addEventListener('abort', cancel, { once: true })
    try {
      start(controller.signal).then(value => { finish(); resolve(value) }, err => { finish(); reject(err) })
    } catch (err) { finish(); reject(err) }
  })
}

type Provider = 'apple' | 'deezer'
type Reply = Awaited<ReturnType<Window['electronAPI']['getSamplePreview']>>
type Search = (artist: string, title: string, provider: Provider, alternate?: boolean) => Promise<Reply>

/** Only the button requests audio. The shop's slower artwork and edition
 * search is independent. A failed first provider never wins the race. */
export async function* previewSources(artist: string, title: string, signal: AbortSignal,
  search: Search = window.electronAPI.getSamplePreview) {
  const providers: Provider[] = ['apple', 'deezer']
  const requestClip = (provider: Provider, alternate: boolean) => {
    const request = sampleStep(signal, 7500, 'Preview timed out.', () => search(artist, title, provider, alternate))
      .catch((err): Reply => ({ ok: false, reason: err instanceof SampleProblem ? 'timeout' : 'unavailable' }))
    return request.then(reply => ({ provider, reply, alternate }))
  }
  const pending = new Map(providers.map(provider => [provider, requestClip(provider, false)] as const))
  let clips = 0
  let timeout = false
  let unavailable = false
  while (pending.size) {
    const { provider, reply, alternate } = await Promise.race(pending.values())
    signal.throwIfAborted()
    pending.delete(provider)
    if (reply.ok && reply.bytes?.length) {
      clips++
      yield reply.bytes
      // The caller only resumes after rejecting or being unable to decode
      // a clip. A successful comparison never makes this extra request.
      signal.throwIfAborted()
      if (reply.alternate && !alternate) pending.set(provider, requestClip(provider, true))
    } else if (!reply.ok) {
      timeout ||= reply.reason === 'timeout'
      unavailable ||= reply.reason === 'unavailable'
    }
  }
  if (clips) return
  if (timeout) throw new SampleProblem('The preview request timed out. Try again.')
  if (unavailable) throw new SampleProblem('Couldn’t load the original preview. Retry or use Find on Qobuz.')
  throw new SampleProblem('No preview for this recording. Try Find on Qobuz.')
}
