/** Quick backtest of the custom screener: wire shape (fractions) → chart view + metric rows. Pure. */
import type { components } from '@horsemoon/contracts/gateway'

/** Gateway ScreenerBacktest: weeks + 1 entries, the first is the start point (NAV 100, no names held). */
export type BacktestData = components['schemas']['ScreenerBacktest']
export type BacktestKey = 'total' | 'cagr' | 'maxDD' | 'posWeeks'
export interface BacktestMetric {
  key: BacktestKey
  you: number | null
  bench: number | null
}

/** Total return and max drawdown (<= 0) of a NAV column, as fractions. */
export function navStats(nav: number[]): { total: number; maxDD: number } {
  if (!nav.length) return { total: 0, maxDD: 0 }
  let peak = nav[0]
  let maxDD = 0
  for (const v of nav) {
    peak = Math.max(peak, v)
    maxDD = Math.min(maxDD, v / peak - 1)
  }
  return { total: nav[nav.length - 1] / nav[0] - 1, maxDD }
}

const KEYS: BacktestKey[] = ['total', 'cagr', 'maxDD', 'posWeeks']

const ddmmyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`

export function backtestView(data: BacktestData) {
  const rows: BacktestMetric[] = data.d.length
    ? KEYS.map((key) => ({ key, you: data.stats[key], bench: data.benchStats[key] }))
    : []
  return {
    view: { labels: data.d.map(ddmmyy), nav: data.nav, bench: data.benchNav },
    names: data.nNames.slice(1), // one per simulated week; the start point holds nothing
    skipped: data.skipped,
    weeks: data.weeks,
    locked: data.locked,
    rows,
  }
}

/** Locked criteria the user switched on: those are not applied (the Gateway lists every locked one). */
export const lockedEnabled = (locked: string[], criteria: Record<string, number>) =>
  locked.filter((k) => k in criteria)
