/** Volume-by-price profile of daily bars: an estimate, each bar's volume spread evenly over [l, h]. */
import type { Bar } from '../../lib/market/types'

export interface VolumeProfile {
  bins: number[]
  lo: number
  step: number
  /** Index of the bin with the most volume (lowest on a tie). */
  poc: number
  /** First and last bin of the 70% value area. */
  va: [number, number]
  total: number
}

type Ohlv = Pick<Bar, 'h' | 'l' | 'c' | 'v'>
const VA_SHARE = 0.7

/** Bins of equal height over [lo, hi]; null when the range is empty or no bar has volume. */
export function volumeProfile(
  bars: Ohlv[],
  lo: number,
  hi: number,
  nBins = 28,
): VolumeProfile | null {
  const step = (hi - lo) / nBins
  if (!(step > 0)) return null
  const bins = new Array<number>(nBins).fill(0)
  const at = (p: number) => Math.min(nBins - 1, Math.max(0, Math.floor((p - lo) / step)))
  let total = 0
  for (const b of bars) {
    if (!(b.v > 0)) continue
    total += b.v
    if (b.h <= b.l) {
      bins[at(b.c)] += b.v
      continue
    }
    const span = b.h - b.l
    for (let i = at(b.l); i <= at(b.h); i++) {
      const overlap = Math.min(b.h, lo + (i + 1) * step) - Math.max(b.l, lo + i * step)
      if (overlap > 0) bins[i] += (b.v * overlap) / span
    }
  }
  if (!(total > 0)) return null
  const poc = bins.indexOf(Math.max(...bins))
  let a = poc
  let z = poc
  let sum = bins[poc]
  while (sum < VA_SHARE * total && (a > 0 || z < nBins - 1)) {
    const up = z < nBins - 1 ? bins[z + 1] : -1
    const dn = a > 0 ? bins[a - 1] : -1
    if (up >= dn) sum += bins[++z]
    else sum += bins[--a]
  }
  return { bins, lo, step, poc, va: [a, z], total }
}

/** Midpoint price of the POC bin. */
export const pocPrice = (p: VolumeProfile) => p.lo + (p.poc + 0.5) * p.step
/** Close relative to the POC price, as a fraction (0.02 = 2% above). */
export const closeVsPoc = (p: VolumeProfile, close: number) => close / pocPrice(p) - 1
