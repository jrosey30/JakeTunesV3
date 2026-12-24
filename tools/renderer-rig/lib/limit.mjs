// A wait with a limit (2026-12-24). The rig asked the page questions with none: a question the page
// never answered ended the run at the 300 s watchdog with no word on which step, or why. Three
// 1440-wide runs of the Artists list stopped that way on a loaded Mac and passed on a quiet one.

/** `promise`, or a rejection after `ms`. `describe` is asked at that moment, so it can name the step under way. */
export function withLimit(promise, ms, describe) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(typeof describe === 'function' ? describe() : String(describe)), { limit: true })), ms)
  })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

/**
 * Why a page went quiet, from two short questions: one that needs only the renderer's thread, one
 * that needs a frame. `ask(js)` puts a question to the page.
 *   'stuck'      the renderer does not answer at all (script that never ends)
 *   'no-frames'  it answers, but no animation frame arrives (the window is not being painted)
 *   'alive'      it answers and frames arrive (the page itself was waiting for something)
 */
export async function whyQuiet(ask, ms = 3000) {
  try { await withLimit(ask('1'), ms, 'no answer') } catch { return 'stuck' }
  try { await withLimit(ask('new Promise((r) => requestAnimationFrame(() => r(1)))'), ms, 'no frame'); return 'alive' } catch { return 'no-frames' }
}

export const QUIET_WORDS = {
  stuck: 'the renderer is stuck: it does not answer at all',
  'no-frames': 'the renderer answers, but no animation frame arrives: the window is not being painted',
  alive: 'the renderer answers and frames arrive: the page was waiting for something of its own',
}
