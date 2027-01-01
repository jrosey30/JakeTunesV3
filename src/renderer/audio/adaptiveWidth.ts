/**
 * adaptiveWidth — the pure decision behind Stereo Width (stereoWidth.ts;
 * 2026-09-02). Kept howler-free so it can be unit-tested under node.
 *
 * The configured mid/high widths are CEILINGS. Per band, the source's own
 * L/R correlation decides how much of the ceiling applies: a band that
 * already measures wide (≤ ADAPT_WIDE_CORR) is left alone; a narrow one
 * (≥ ADAPT_NARROW_CORR) gets the full ceiling; in between, proportionally.
 * Ceilings ≤ 1 (mono bass) are not adaptive — they always apply.
 */
export const ADAPT_WIDE_CORR = 0.4
export const ADAPT_NARROW_CORR = 0.9

export function adaptiveWidthFor(ceiling: number, corr: number): number {
  if (!(ceiling > 1)) return ceiling
  const c = Number.isFinite(corr) ? corr : 1
  const k = Math.max(0, Math.min(1, (c - ADAPT_WIDE_CORR) / (ADAPT_NARROW_CORR - ADAPT_WIDE_CORR)))
  return 1 + (ceiling - 1) * k
}

/** How alike left and right are: +1 the same, 0 unrelated, -1 opposite. Sound on one side only is
 *  unrelated to silence: 0. Null when both sides are silent. */
export function correlationOf(left: ArrayLike<number>, right: ArrayLike<number>): number | null {
  const n = left.length
  let sl = 0, sr = 0
  for (let i = 0; i < n; i++) { sl += left[i]; sr += right[i] }
  const ml = sl / n, mr = sr / n
  let both = 0, l = 0, r = 0
  for (let i = 0; i < n; i++) {
    const a = left[i] - ml, b = right[i] - mr
    both += a * b; l += a * a; r += b * b
  }
  if (l < 1e-9 && r < 1e-9) return null
  const size = Math.sqrt(l * r)
  return size < 1e-9 ? 0 : both / size
}
