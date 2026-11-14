/**
 * Danh mục analytics merged from the prototype (§7.8.6): stop-loss per position, review
 * status, open risk, actual vs recommended sector weights and a 60-session NAV series
 * replayed over real daily closes. Pure functions so they can be unit-tested; the page only renders.
 */
import { allocPlan } from '../../lib/allocation'
import type { SectorWave, StockRow } from '../../lib/market/types'
import type { PartialStockRow, SectorView } from '../../lib/workspace-market'
import type { JournalNote, Trade } from '../../lib/workspace'

/** Default stop when the journal has none: 7% under the current price. */
export const DEFAULT_STOP = 0.93
export const SESSIONS = 60

export interface PositionInput {
  symbol: string
  quantity: number
  /** Average cost per share, nghìn ₫. */
  average: number
  /** Current price, nghìn ₫. */
  price: number
}

export type ReviewStatus = 'breached' | 'near' | 'take' | 'ok'
export const REVIEW: Record<ReviewStatus, { label: string; color: string }> = {
  breached: { label: 'Thủng dừng lỗ', color: 'var(--coral)' },
  near: { label: 'Gần dừng lỗ', color: 'var(--gold)' },
  take: { label: 'Cân nhắc chốt lời', color: 'var(--sky)' },
  ok: { label: 'Theo kế hoạch', color: 'var(--lime)' },
}

/** Stop from the most recently updated journal note on the symbol, else the default. */
export function stopFor(symbol: string, price: number, journal: JournalNote[]) {
  const note = journal
    .filter((n) => n.symbol === symbol && n.stop != null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  return note?.stop != null
    ? { stop: note.stop, fromJournal: true }
    : { stop: +(price * DEFAULT_STOP).toFixed(2), fromJournal: false }
}

export function reviewStatus(price: number, average: number, stop: number): ReviewStatus {
  if (price <= stop) return 'breached'
  if ((price / stop - 1) * 100 < 3) return 'near'
  if ((price / average - 1) * 100 > 15) return 'take'
  return 'ok'
}

/** Money lost (₫) if the price falls to the stop; 0 when the stop is already breached. */
export function openRisk(p: PositionInput, stop: number) {
  return Math.max(0, (p.price - stop) * p.quantity * 1000)
}

/** Actual sector weights (% of portfolio value) next to the regime's recommendation. */
export function sectorComparison(
  positions: PositionInput[],
  rows: (StockRow | PartialStockRow)[],
  sectors: (SectorWave | SectorView)[],
  exposure: number,
) {
  const bySymbol = new Map(rows.map((r) => [r.symbol, r]))
  const total = positions.reduce((a, p) => a + p.quantity * p.price * 1000, 0)
  // allocPlan weighs by sector score: sectors without a score get no recommendation; it reads
  // only sectorId/verdict from rows.
  const scored = sectors.filter((s) => s.score != null) as SectorWave[]
  const plan = allocPlan(scored, rows as StockRow[], exposure)
  return sectors
    .map((sector) => ({
      sector,
      actual: total
        ? (positions
            .filter((p) => bySymbol.get(p.symbol)?.sectorId === sector.id)
            .reduce((a, p) => a + p.quantity * p.price * 1000, 0) /
            total) *
          100
        : 0,
      recommended: plan.alloc.find((a) => a.sector.id === sector.id)?.weight ?? 0,
    }))
    .filter((x) => x.actual > 0 || x.recommended > 0)
    .sort((a, b) => b.actual + b.recommended - (a.actual + a.recommended))
}

export interface Close {
  /** yyyy-mm-dd */
  d: string
  /** nghìn ₫ (points for an index) */
  c: number
}
export interface NavSeries {
  /** dd/mm */
  labels: string[]
  /** Time-weighted portfolio return indexed to 100 on the first session. */
  portfolio: number[]
  vnindex: number[]
  /** 'vnindex' and/or 'closes:<symbol>' when a series has no data. */
  missing: string[]
}

/**
 * Replays the trade log over real daily closes (the VNINDEX sessions of the window). Each day's
 * return is (V_d − flow_d) / V_{d−1} − 1, where flow is cash put in by buys (incl. fees) minus
 * cash taken out by sells, so deposits are not counted as gains. Nothing is simulated: without
 * VNINDEX closes or a held symbol's closes the series is empty and `missing` says why.
 */
export function navSeries(
  trades: Trade[],
  closes: Record<string, Close[]>,
  vnindex: Close[],
  n = SESSIONS,
): NavSeries {
  const window = vnindex.slice(-n)
  const symbols = [...new Set(trades.map((t) => t.symbol))]
  const missing = [
    ...(window.length ? [] : ['vnindex']),
    ...symbols.filter((s) => !closes[s]?.length).map((s) => `closes:${s}`),
  ]
  if (missing.length) return { labels: [], portfolio: [], vnindex: [], missing }
  const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date))
  const qty = new Map<string, number>()
  const last = new Map<string, number>()
  const cursor = new Map<string, number>()
  let ti = 0,
    prev = 0,
    index = 100
  const out: number[] = []
  for (const { d } of window) {
    let flow = 0
    for (; ti < sorted.length && sorted[ti].date <= d; ti++) {
      const t = sorted[ti]
      const gross = t.quantity * t.price * 1000
      qty.set(t.symbol, (qty.get(t.symbol) ?? 0) + (t.side === 'buy' ? t.quantity : -t.quantity))
      // Until the symbol's first close in the window, carry it at the traded price (not 0).
      if (!last.has(t.symbol)) last.set(t.symbol, t.price)
      flow += t.side === 'buy' ? gross + t.fees : -(gross - t.fees)
    }
    let value = 0
    for (const s of symbols) {
      const series = closes[s]
      let i = cursor.get(s) ?? 0
      while (i < series.length && series[i].d <= d) last.set(s, series[i++].c)
      cursor.set(s, i)
      value += (qty.get(s) ?? 0) * (last.get(s) ?? 0) * 1000
    }
    if (prev > 0) index *= (value - flow) / prev
    out.push(+index.toFixed(2))
    prev = value
  }
  const base = window[0].c || 1
  return {
    labels: window.map((x) => `${x.d.slice(8, 10)}/${x.d.slice(5, 7)}`),
    portfolio: out,
    vnindex: window.map((x) => +((x.c / base) * 100).toFixed(2)),
    missing: [],
  }
}
