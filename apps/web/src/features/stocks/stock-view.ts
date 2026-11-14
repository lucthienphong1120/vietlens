/**
 * Data shaping for the stock detail page (/dashboard/stocks/$symbol).
 *
 * The tier comes from the server session (getStockPage), so the loader shapes the page
 * for that tier directly: it strips every field that would leak plan numbers or Pro-only
 * detail for lower tiers, and nothing is re-loaded on the client.
 */
import { TIERS, tierAtLeast, type Tier } from '../../lib/domain'
import type { Bar, StockView, TradePlan, View } from '../../lib/market/types'
import { isLocked } from '../../lib/market/types'

/** BCTC quarters per tier (01 §4.2: Free 4 quý, Pro 20, Max 40). */
export const BCTC_QUARTERS: Record<Tier, number> = { free: 4, pro: 20, max: 40 }
/** Sessions per year of EOD bars, plus warm-up so MA50/MACD are defined at the left edge. */
const BARS_PER_YEAR = 250
const WARMUP = 60

export interface StockPageData {
  tier: Tier
  /** Free viewing a non-VN30 symbol: today's views (server-counted); locked = spent before this one. */
  quota: { limit: number; remaining: number; locked: boolean } | null
  stock: View<StockView>
  bars: View<Bar[]>
}

type Quote = { p: number; c: number }

/** Header quote: a db (Gateway) view is the truth; the client ticker only drives snapshot views. */
export function headerQuote(
  view: { data: { price: number; change: number }; meta: { source: string } },
  live: Quote | undefined,
): Quote {
  const own = { p: view.data.price, c: view.data.change }
  return view.meta.source === 'db' ? own : (live ?? own)
}

/** dd/mm closing date of a db view, for the freshness label; undefined keeps the app-wide date. */
export function viewClosedAt(meta: { source: string; asOf: string }): string | undefined {
  if (meta.source !== 'db') return undefined
  const [, m, d] = meta.asOf.slice(0, 10).split('-')
  return `${d}/${m}`
}

/** The fixture's last lead point "Luận điểm sai nếu …" carries the stop price. */
const INVALID_RE = /^Luận điểm sai nếu\s*/i

export function splitLead(points: string[]) {
  const invalid = points.find((p) => INVALID_RE.test(p)) ?? null
  return {
    thesis: points.filter((p) => p !== invalid),
    invalid: invalid ? invalid.replace(INVALID_RE, '').replace(/^./, (c) => c.toUpperCase()) : null,
  }
}

/** Tier-shaped copy of the view: never carries numbers the tier may not see. */
export function shapeForTier(v: StockView, tier: Tier): StockView {
  const pro = tierAtLeast(tier, 'pro')
  const company = v.company && {
    ...v.company,
    financials: {
      ...v.company.financials,
      quarters: v.company.financials.quarters.slice(-BCTC_QUARTERS[tier]),
      revenue: v.company.financials.revenue.slice(-BCTC_QUARTERS[tier]),
      profit: v.company.financials.profit.slice(-BCTC_QUARTERS[tier]),
    },
  }
  if (pro) return { ...v, company }
  const planLocked = isLocked(v.plan)
  return {
    ...v,
    company,
    // The invalidation line quotes the stop price: drop it when the plan is locked.
    lead: { ...v.lead, points: planLocked ? splitLead(v.lead.points).thesis : v.lead.points },
    // Free sees verdict + summary per analyst; the numbered points are Pro.
    analysts: v.analysts.map((a) => ({ ...a, points: [] })),
    // Detail blocks (MA, Fibonacci, risk sizing) are not part of the Free view.
    details: [],
  }
}

export function sliceBars(bars: View<Bar[]>, tier: Tier): View<Bar[]> {
  const max = TIERS[tier].chartYears * BARS_PER_YEAR + WARMUP
  return bars.data.length > max ? { ...bars, data: bars.data.slice(-max) } : bars
}

/**
 * Rows of the "same sector" table, ranked by convergence. A quota-locked stock carries no
 * scores (the Gateway's teaser), so it is left out rather than ranked with invented zeros.
 */
export function peerRows<T extends { convergence: number }>(
  self: T,
  peers: T[],
  quotaLocked: boolean,
): T[] {
  return (quotaLocked ? peers : [self, ...peers])
    .slice()
    .sort((a, b) => b.convergence - a.convergence)
}

/**
 * Price + change of a table row. Gateway (db) rows are the truth; the client ticker in
 * hm-state (still the snapshot demo) only drives snapshot rows.
 */
export function rowQuote(
  row: { price: number; change: number },
  live: Quote | undefined,
  source: string,
): Quote {
  const own = { p: row.price, c: row.change }
  return source === 'db' ? own : (live ?? own)
}

/** Narrow the plan union for components. */
export function planOf(
  v: StockView,
): { state: 'open'; plan: TradePlan } | { state: 'locked' } | { state: 'none' } {
  if (v.plan == null) return { state: 'none' }
  if (isLocked(v.plan)) return { state: 'locked' }
  return { state: 'open', plan: v.plan }
}
