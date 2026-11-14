/**
 * API pinned by tests (T5) — features/screener/screener-backtest.ts, pure, no React.
 *
 * Wire (gateway BacktestResult, fractions: 0.1 = +10%):
 *   { d: ISO[], nav, benchNav, nNames, stats, benchStats, weeks, locked }
 *   stats = { total, cagr: number | null, maxDD (<= 0), posWeeks (0..1) }
 *
 * - backtestView(data) -> { view: { labels, nav, bench }, names: number[], weeks, locked,
 *     rows: { key: 'total'|'cagr'|'maxDD'|'posWeeks', you: number | null, bench: number | null }[] }
 *   labels are dd/mm/yy of `d`; nav / bench are copied from the columns; no `ew` key (no EW line).
 *   rows come in that key order, from stats / benchStats.
 *   Empty data (no d) -> view with empty arrays and rows [].
 * - navStats(nav) -> { total, maxDD }: total = last / first - 1, maxDD = min over points of nav / runningPeak - 1.
 */
import { describe, expect, it } from 'vitest'
import { backtestView, lockedEnabled, navStats } from './screener-backtest'

// Server-shaped: weeks + 1 entries, the first is the start point (NAV 100, no names held).
const nav = [100, 104, 98.8, 101.5, 110, 99, 105]
const bench = [100, 101, 99, 100, 103, 102, 104]
const data = {
  d: [
    '2026-09-28',
    '2026-10-05',
    '2026-10-12',
    '2026-10-19',
    '2026-10-26',
    '2026-11-02',
    '2026-11-09',
  ],
  nav,
  benchNav: bench,
  nNames: [0, 4, 5, 5, 0, 3, 3],
  stats: { total: 0.05, cagr: null, maxDD: 99 / 110 - 1, posWeeks: 4 / 6 },
  benchStats: { total: 0.04, cagr: null, maxDD: 99 / 101 - 1, posWeeks: 4 / 6 },
  weeks: 6,
  skipped: 0,
  locked: [] as string[],
}

describe('navStats', () => {
  it('rebuilds total and max drawdown from the NAV column', () => {
    const s = navStats(nav)
    expect(Math.abs(s.total - data.stats.total)).toBeLessThan(1e-9)
    expect(Math.abs(s.maxDD - data.stats.maxDD)).toBeLessThan(1e-9)
  })
  it('flat or empty series have no return and no drawdown', () => {
    expect(navStats([100, 100, 100])).toEqual({ total: 0, maxDD: 0 })
    expect(navStats([])).toEqual({ total: 0, maxDD: 0 })
  })
})

describe('backtestView', () => {
  it('maps columns and recomputes total/MDD', () => {
    const v = backtestView(data)
    expect(v.view.labels).toHaveLength(7)
    expect(v.view.labels[0]).toBe('28/09/26')
    expect(v.view.labels[6]).toBe('09/11/26')
    expect(v.view.nav[0]).toBe(100)
    expect(v.view.bench[0]).toBe(100)
    expect(v.view.nav).toEqual(nav)
    expect(v.view.bench).toEqual(bench)
    expect('ew' in v.view).toBe(false)
    expect(v.names).toEqual([4, 5, 5, 0, 3, 3]) // the start point holds nothing: not a bar
    const total = v.rows.find((r) => r.key === 'total')!
    const mdd = v.rows.find((r) => r.key === 'maxDD')!
    const own = navStats(v.view.nav)
    expect(Math.abs(total.you! - own.total)).toBeLessThan(1e-9)
    expect(Math.abs(mdd.you! - own.maxDD)).toBeLessThan(1e-9)
    const b = navStats(v.view.bench)
    expect(Math.abs(total.bench! - b.total)).toBeLessThan(1e-9)
    expect(Math.abs(mdd.bench! - b.maxDD)).toBeLessThan(1e-9)
  })

  it('keeps rows in order and a null CAGR as null', () => {
    const v = backtestView(data)
    expect(v.rows.map((r) => r.key)).toEqual(['total', 'cagr', 'maxDD', 'posWeeks'])
    expect(v.rows[1].you).toBeNull()
    expect(v.rows[3].you).toBeCloseTo(4 / 6, 12)
  })

  it('empty response (missing) gives an empty view', () => {
    const v = backtestView({
      d: [],
      nav: [],
      benchNav: [],
      nNames: [],
      stats: { total: 0, cagr: null, maxDD: 0, posWeeks: 0 },
      benchStats: { total: 0, cagr: null, maxDD: 0, posWeeks: 0 },
      weeks: 0,
      skipped: 0,
      locked: [],
    })
    expect(v.view).toEqual({ labels: [], nav: [], bench: [] })
    expect(v.rows).toEqual([])
    expect(v.names).toEqual([])
  })
})

describe('lockedEnabled', () => {
  it('lists only locked criteria the user switched on', () => {
    expect(lockedEnabled(['flow'], { trend: 1, flow: 1 })).toEqual(['flow'])
    expect(lockedEnabled(['flow'], { trend: 1 })).toEqual([])
    expect(lockedEnabled([], { flow: 1 })).toEqual([])
  })
})
