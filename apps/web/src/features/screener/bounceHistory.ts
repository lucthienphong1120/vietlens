/**
 * Past episodes of one stock at a similar 21-session drawdown, and the volume of the current
 * move (docs/14 §3). Measurements only, no labels (docs/14 §6). Pure: no React.
 */
import type { Bar } from '../../lib/market/types'

type B = Pick<Bar, 'd' | 'y' | 'h' | 'l' | 'c' | 'v'>
export interface Stats {
  n: number
  avg: number | null
  median: number | null
  /** Share of returns strictly above 0, 0..1. */
  pos: number | null
}
export interface Episode {
  /** dd/mm and year of the entry bar. */
  d: string
  y: number
  dip: number
  r10: number
  r20: number
}
export interface BounceHistory {
  /** Today's C / HH21 − 1, null without bars. */
  depth: number | null
  episodes: Episode[]
  /** Episodes dropped by the >15% one-day gap guard. */
  skipped: number
  stats10: Stats
  stats20: Stats
  vol: { decline: number | null; rebound: number | null; ratio: number | null }
}

const WIN = 21 // sessions in the drawdown window (Python dip21)
const TOL = 0.03 // similar = within 3 percentage points of today's depth
const FWD = 20 // longest forward horizon, and the cooldown after an entry
const GAP = 0.15 // widest daily limit (UPCoM); a bigger close-to-close move is a stale adjustment

export function summarize(xs: number[]): Stats {
  const n = xs.length
  if (!n) return { n: 0, avg: null, median: null, pos: null }
  const s = [...xs].sort((a, b) => a - b)
  const median = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
  return {
    n,
    avg: xs.reduce((a, b) => a + b, 0) / n,
    median,
    pos: xs.filter((x) => x > 0).length / n,
  }
}

export interface HistBin {
  x0: number
  x1: number
  count: number
  /** Sign of the bin centre; 0 when the bin is centred on zero. */
  sign: -1 | 0 | 1
}

/** Histogram of returns in `n` equal bins over [lo, hi], values clamped into the end bins. */
export function histBins(xs: number[], lo = -0.2, hi = 0.2, n = 16) {
  const w = (hi - lo) / n
  const bins: HistBin[] = Array.from({ length: n }, (_, i) => {
    const x0 = lo + i * w
    const c = x0 + w / 2
    return { x0, x1: x0 + w, count: 0, sign: Math.abs(c) < w / 1e3 ? 0 : c < 0 ? -1 : 1 }
  })
  for (const x of xs) bins[Math.min(n - 1, Math.max(0, Math.floor((x - lo) / w)))].count++
  return { bins, up: xs.filter((x) => x > 0).length, down: xs.filter((x) => x < 0).length }
}

const mean = (bars: B[], from: number, to: number) => {
  let sum = 0
  for (let i = from; i <= to; i++) sum += bars[i].v
  return sum / (to - from + 1)
}

/** C / highest high of the 21 bars ending at `i` (inclusive), minus 1. */
const dipAt = (bars: B[], i: number) => {
  let hh = -Infinity
  for (let k = i - WIN + 1; k <= i; k++) hh = Math.max(hh, bars[k].h)
  return bars[i].c / hh - 1
}

export function bounceHistory(bars: B[]): BounceHistory {
  const last = bars.length - 1
  if (last < 0) {
    const none = summarize([])
    return {
      depth: null,
      episodes: [],
      skipped: 0,
      stats10: none,
      stats20: none,
      vol: { decline: null, rebound: null, ratio: null },
    }
  }
  const from = Math.max(0, last - WIN + 1)
  // Python dip21 is null without a full window; so is ours.
  const depth =
    last + 1 < WIN ? null : bars[last].c / Math.max(...bars.slice(from).map((b) => b.h)) - 1

  const episodes: Episode[] = []
  let skipped = 0
  for (let t = WIN - 1; t + FWD <= last; t++) {
    const dip = dipAt(bars, t)
    if (depth == null || Math.abs(dip - depth) > TOL) continue
    let stale = false
    for (let i = t - FWD + 1; i <= t + FWD; i++) {
      if (Math.abs(bars[i].c / bars[i - 1].c - 1) > GAP) stale = true
    }
    if (stale) skipped++
    else {
      const c = bars[t].c
      episodes.push({
        d: bars[t].d,
        y: bars[t].y,
        dip,
        r10: bars[t + 10].c / c - 1,
        r20: bars[t + 20].c / c - 1,
      })
    }
    t += FWD // cooldown: one episode per dip window
  }

  let hi = from
  for (let i = from; i <= last; i++) if (bars[i].h >= bars[hi].h) hi = i
  let lo = hi
  for (let i = hi; i <= last; i++) if (bars[i].l < bars[lo].l) lo = i
  const decline = mean(bars, hi, lo)
  const rebound = lo < last ? mean(bars, lo + 1, last) : null
  return {
    depth,
    episodes,
    skipped,
    stats10: summarize(episodes.map((e) => e.r10)),
    stats20: summarize(episodes.map((e) => e.r20)),
    vol: { decline, rebound, ratio: rebound == null || decline === 0 ? null : rebound / decline },
  }
}
