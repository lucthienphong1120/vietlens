/**
 * Server-side loaders of the analysis pages (docs/13 workstream E): Bàn phân tích,
 * Radar, Bộ lọc, So sánh mã, symbol search and quotes. Only `api.ts` imports this,
 * dynamically, so it never reaches the client bundle (ADR 0001).
 *
 * Errors: a Gateway outage (timeout, network, 503) gives an empty result with the
 * block in `meta.missing` (the page shows ErrorState); a rejection (400/401), bad
 * config or a parse error is logged here and rethrown as a generic Error, because
 * the router dehydrates loader errors into the SSR HTML.
 */
import type { components } from '@horsemoon/contracts/gateway'
import { tierAtLeast } from '../domain'
import type { BacktestData } from '../../features/screener/screener-backtest'
import { GatewayUnavailable, gatewayClient, type GatewayCtx } from './gateway'
import { FREE_EXTRA_PER_DAY, deskUnlocked, quotaOwner } from './quota.server'
import type {
  ComparePage,
  DeskPage,
  DeskQuery,
  FreeQuota,
  LockedBlock,
  Meta,
  QuotesResult,
  ScreenResult,
  StockRow,
  SymbolHit,
  View,
} from './types'

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

export type DeskMode = 'desk' | 'radar'
export type DeskSearchQuery = DeskQuery & { page?: number }
export interface DeskData {
  view: View<DeskPage>
  /** Free only: today's non-VN30 views. */
  quota: FreeQuota | null
}

const downMeta = (block: string): Meta => ({
  freshness: 'down',
  asOf: new Date().toISOString(),
  source: 'none',
  missing: [block],
})

/** Runs a gateway call; outage → fallback with `block` missing, anything else → generic error. */
async function guarded<T>(
  block: string,
  call: () => Promise<View<T> | null>,
  empty: T,
): Promise<View<T>> {
  try {
    const res = await call()
    return res ?? { data: empty, meta: downMeta(block) }
  } catch (e) {
    if (e instanceof GatewayUnavailable) {
      console.warn(`gateway ${block} unavailable (${String(e.cause)})`)
      return { data: empty, meta: downMeta(block) }
    }
    console.error(`gateway ${block} failed`, e)
    throw new Error('analysis data unavailable')
  }
}

const emptyDesk = (): DeskPage => ({
  items: [],
  teaser: [],
  lockedRest: 0,
  total: 0,
  page: 1,
  pages: 1,
  pageSize: 50,
  universe: 0,
  remaining: -1,
  sectors: [],
})

function deskParams(q: DeskSearchQuery) {
  const p = new URLSearchParams()
  for (const k of ['q', 'sector', 'stage', 'verdict', 'minEarly', 'sort', 'page'] as const) {
    const v = q[k]
    if (v !== undefined && v !== '') p.set(k, String(v))
  }
  return p
}

/** Snapshot fixture (HM_MARKET_SOURCE=snapshot, tests/offline): same shaping, in memory. */
async function snapshotDesk(
  mode: DeskMode,
  q: DeskSearchQuery,
  ctx: GatewayCtx,
  unlocked: string[],
): Promise<View<DeskPage>> {
  const { snapshotSource, snapshotRows } = await import('./snapshot')
  const view = await (mode === 'radar' ? snapshotSource.radar(q) : snapshotSource.desk(q))
  const all = view.data.items
  const page = emptyDesk()
  page.total = all.length
  page.universe = snapshotRows.length
  const sectors = new Map<string, string>()
  for (const r of snapshotRows) if (r.sectorId) sectors.set(r.sectorId, r.sector)
  page.sectors = [...sectors]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  let full: StockRow[] = all
  let rest: StockRow[] = []
  if (!tierAtLeast(ctx.tier, 'pro')) {
    if (mode === 'radar') {
      full = all.slice(0, 10)
      page.lockedRest = all.length - full.length
    } else {
      const open = new Set(unlocked.slice(0, FREE_EXTRA_PER_DAY))
      page.remaining = Math.max(0, FREE_EXTRA_PER_DAY - open.size)
      full = all.filter((r) => r.vn30 || open.has(r.symbol))
      rest = all.filter((r) => !r.vn30 && !open.has(r.symbol))
      if (page.remaining === 0) {
        page.lockedRest = rest.length
        rest = []
      }
    }
  }
  const n = full.length + rest.length
  page.pages = Math.max(1, Math.ceil(n / page.pageSize))
  page.page = Math.min(Math.max(q.page ?? 1, 1), page.pages)
  const start = (page.page - 1) * page.pageSize
  const end = Math.min(n, start + page.pageSize)
  page.items = full.slice(start, end)
  page.teaser = rest
    .slice(Math.max(0, start - full.length), Math.max(0, end - full.length))
    .map(({ symbol, name, exchange, sector, price, change }) => ({
      symbol,
      name,
      exchange,
      sector,
      price,
      change,
    }))
  return { data: page, meta: { ...view.meta, missing: [] } }
}

export async function loadDesk(
  mode: DeskMode,
  q: DeskSearchQuery,
  ctx: GatewayCtx,
  source: string = process.env.HM_MARKET_SOURCE || 'gateway',
): Promise<DeskData> {
  const free = !tierAtLeast(ctx.tier, 'pro')
  let unlocked: string[] = []
  if (free && mode === 'desk') {
    try {
      unlocked = await deskUnlocked(await quotaOwner())
    } catch (e) {
      // The app DB or session text must never reach the dehydrated SSR HTML (R21).
      console.error('desk quota read failed', e)
      throw new Error('analysis data unavailable')
    }
  }
  const view =
    source === 'gateway'
      ? await guarded(
          mode,
          async () => {
            const p = deskParams(q)
            if (unlocked.length) p.set('unlocked', unlocked.join(','))
            const qs = p.toString()
            return gatewayClient().json<DeskPage>(`/internal/v1/${mode}${qs ? `?${qs}` : ''}`, ctx)
          },
          emptyDesk(),
        )
      : await snapshotDesk(mode, q, ctx, unlocked)
  const quota =
    free && mode === 'desk' && view.data.remaining >= 0
      ? { limit: FREE_EXTRA_PER_DAY, remaining: view.data.remaining }
      : null
  return { view, quota }
}

/** Criteria key → threshold (boolean criteria 1), in funnel order. */
export async function runScreen(
  criteria: Record<string, number>,
  ctx: GatewayCtx,
): Promise<View<ScreenResult>> {
  const c = Object.entries(criteria)
    .map(([k, v]) => `${k}:${v}`)
    .join(',')
  const qs = c ? `?${new URLSearchParams({ c })}` : ''
  return guarded(
    'screener',
    () => gatewayClient().json<ScreenResult>(`/internal/v1/screener${qs}`, ctx),
    { funnel: [], items: [], lockedRest: 0, total: 0, universe: 0, locked: [] },
  )
}

/** Quick weekly backtest of the same criteria; an outage gives empty columns + `screener_backtest` missing. */
export async function loadScreenBacktest(
  criteria: Record<string, number>,
  ctx: GatewayCtx,
): Promise<View<BacktestData>> {
  const c = Object.entries(criteria)
    .map(([k, v]) => `${k}:${v}`)
    .join(',')
  const qs = c ? `?${new URLSearchParams({ c })}` : ''
  const none = { total: 0, cagr: null, maxDD: 0, posWeeks: 0 }
  return guarded(
    'screener_backtest',
    () => gatewayClient().json<BacktestData>(`/internal/v1/screener/backtest${qs}`, ctx),
    {
      d: [],
      nav: [],
      benchNav: [],
      nNames: [],
      stats: none,
      benchStats: none,
      weeks: 0,
      skipped: 0,
      locked: [],
    },
  )
}

export async function searchSymbols(
  q: string,
  limit: number,
  ctx: GatewayCtx,
  source: string = process.env.HM_MARKET_SOURCE || 'gateway',
): Promise<SymbolHit[]> {
  if (source !== 'gateway') {
    const { snapshotSource } = await import('./snapshot')
    return (await snapshotSource.symbolSearch(q, limit)).map(
      ({ symbol, name, exchange, sector, vn30 }) => ({ symbol, name, exchange, sector, vn30 }),
    )
  }
  const p = new URLSearchParams({ q, limit: String(limit) })
  const res = await guarded(
    'search',
    () => gatewayClient().json<{ items: SymbolHit[] }>(`/internal/v1/search?${p}`, ctx),
    { items: [] },
  )
  return res.data.items
}

export async function loadQuotes(symbols: string[], ctx: GatewayCtx): Promise<View<QuotesResult>> {
  if (!symbols.length)
    return { data: { items: [], unknown: [], noData: [] }, meta: downMeta('quotes') }
  const p = new URLSearchParams({ symbols: symbols.join(',') })
  return guarded(
    'quotes',
    () => gatewayClient().json<QuotesResult>(`/internal/v1/quotes?${p}`, ctx),
    { items: [], unknown: [], noData: [] },
  )
}

export async function loadCompare(
  symbols: string[],
  ctx: GatewayCtx,
): Promise<View<ComparePage | LockedBlock>> {
  const empty: ComparePage = { items: [], limit: 0, unknown: [], medians: {} }
  if (!symbols.length)
    return {
      data: empty,
      meta: { freshness: 'closed', asOf: new Date().toISOString(), source: 'db', missing: [] },
    }
  const p = new URLSearchParams({ symbols: symbols.join(',') })
  return guarded(
    'compare',
    () => gatewayClient().json<ComparePage | LockedBlock>(`/internal/v1/compare?${p}`, ctx),
    empty,
  )
}

/* ---- Bộ lọc nhanh: Hiệu suất, Tích lũy, Hồi & Điều chỉnh (docs/14), one Gateway call each ---- */
type Schemas = components['schemas']

export interface ScreenerFilters {
  scope: 'all' | 'vn30' | 'HOSE' | 'HNX' | 'UPCOM'
  sector: string
  minValue: number
  hideLocked: boolean
}
export type PerfQuery = ScreenerFilters & Pick<Schemas['PerfResult'], 'period' | 'by'>
export type AccQuery = ScreenerFilters & Pick<Schemas['AccResult'], 'group' | 'sort'>
export type BounceQuery = ScreenerFilters & Pick<Schemas['BounceResult'], 'sort'>

function screenerPath(kind: string, q: ScreenerFilters) {
  const { sector, minValue, hideLocked, ...rest } = q
  const p = new URLSearchParams(rest as unknown as Record<string, string>)
  if (sector) p.set('sector', sector)
  p.set('minValue', String(minValue))
  p.set('hideLocked', hideLocked ? '1' : '0')
  return `/internal/v1/screeners/${kind}?${p}`
}

const emptyBase = { total: 0, thin: 0, lockedRest: 0, universe: 0, intraday: false }

export function loadPerf(q: PerfQuery, ctx: GatewayCtx): Promise<View<Schemas['PerfResult']>> {
  return guarded(
    'screeners',
    () => gatewayClient().json<Schemas['PerfResult']>(screenerPath('performance', q), ctx),
    {
      period: q.period,
      by: q.by,
      items: [],
      breadth: { n: 0, up: 0, median: null, withCeil: 0 },
      sectors: [],
      ...emptyBase,
    },
  )
}

export function loadPerfRrg(
  q: PerfQuery,
  ctx: GatewayCtx,
): Promise<View<Schemas['PerfRrgResult']>> {
  return guarded(
    'screeners_rrg',
    () => gatewayClient().json<Schemas['PerfRrgResult']>(screenerPath('performance/rrg', q), ctx),
    { items: [], asOf: null },
  )
}

export function loadAcc(q: AccQuery, ctx: GatewayCtx): Promise<View<Schemas['AccResult']>> {
  return guarded(
    'screeners',
    () => gatewayClient().json<Schemas['AccResult']>(screenerPath('accumulation', q), ctx),
    {
      group: q.group,
      sort: q.sort,
      items: [],
      counts: { pass: 0, near: 0 },
      overview: { nearTop: 0, avgN: null },
      sectors: [],
      ...emptyBase,
    },
  )
}

export function loadBounce(
  q: BounceQuery,
  ctx: GatewayCtx,
): Promise<View<Schemas['BounceResult']>> {
  return guarded(
    'screeners',
    () => gatewayClient().json<Schemas['BounceResult']>(screenerPath('bounce', q), ctx),
    {
      sort: q.sort,
      items: [],
      points: [],
      overview: { n: 0, medianDip: null, dip8: 0, nearSup: 0, belowMa200: 0 },
      sectors: [],
      lockedSymbols: [],
      ...emptyBase,
    },
  )
}
