/**
 * Answer a read from homemini within a budget (2026-11-29).
 *
 * The usage log showed `ipod-playlists:get` and `top1000-name:get` taking
 * 5 s at p50 and 93 s at p95, though homemini answers both in milliseconds.
 * The slow ones were all moments homemini couldn't be reached (a laptop just
 * woken, Wi-Fi coming back): every other call to homemini in the same seconds
 * timed out too. Each read waited out its own 8 s timeout, twice when a
 * waiting edit was sent first, and a sleep in the middle stretched that to
 * minutes. The screen waited the whole time.
 *
 * Now the read gets `budgetMs`. If homemini hasn't answered by then, the
 * caller gets this Mac's own copy at once and the read keeps going behind it:
 * whatever it learns is kept on disk, so the next read shows it. One read per
 * key at a time: a second ask while one is still out shares it instead of
 * starting another.
 */

export const HOMEMINI_READ_BUDGET_MS = 2_000

export interface BudgetedRead {
  /** `work` (shared per key while it runs), or `fallback()` if `work` hasn't answered within the budget. */
  <T>(key: string, work: () => Promise<T>, fallback: () => Promise<T>): Promise<T>
  /** Keys whose read is still out (tests, logs). */
  running: () => string[]
}

export function createBudgetedRead(opts: { budgetMs?: number; warn?: (msg: string) => void } = {}): BudgetedRead {
  const budget = opts.budgetMs ?? HOMEMINI_READ_BUDGET_MS
  const warn = opts.warn ?? ((m: string) => console.warn(m))
  const running = new Map<string, Promise<unknown>>()

  const read = async <T>(key: string, work: () => Promise<T>, fallback: () => Promise<T>): Promise<T> => {
    let p = running.get(key) as Promise<T> | undefined
    if (!p) {
      const mine: Promise<T> = Promise.resolve().then(work)
      p = mine
      running.set(key, mine)
      // The read's own end: it leaves the map, and a failure after the caller moved on is said once.
      mine.then(
        () => { if (running.get(key) === mine) running.delete(key) },
        (err) => {
          if (running.get(key) === mine) running.delete(key)
          warn(`[homemini-read] ${key}: ${(err as Error)?.message ?? err}`)
        },
      )
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = Symbol('late')
    const first = await Promise.race([
      p.then((v) => ({ v }), () => late),
      new Promise<typeof late>((resolve) => { timer = setTimeout(() => resolve(late), budget) }),
    ]).finally(() => { if (timer) clearTimeout(timer) })
    if (first !== late) return (first as { v: T }).v
    return fallback()
  }
  return Object.assign(read, { running: () => [...running.keys()] }) as BudgetedRead
}
