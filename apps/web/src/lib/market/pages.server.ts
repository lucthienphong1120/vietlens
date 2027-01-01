/**
 * Market pages on the Gateway (workstream D, docs/13-mvp-plan.md §4; ADR 0001):
 * Tổng quan, Chiến lược, Sóng ngành, Vĩ mô, Tin tức, landing data and MarketContext.
 * Server-only: called from the server functions in ./pages.ts. The Gateway already
 * shaped every response for the caller's tier; these mappers only convert units and
 * formats to the view models in ./types. Locked numbers arrive as {locked:true} and
 * become 0 plus a lock marker, so a real value never reaches a tier that may not see it.
 */
import type { components } from '@horsemoon/contracts/gateway'
import type { LandingData } from '../../features/landing/data'
import { REGIMES } from '../domain'
import { fmtInt } from '../format'
import { GatewayUnavailable, gatewayClient, toPlan, type GatewayCtx } from './gateway'
import type { MarketContext } from './context'
import { SHOWCASE_SYMBOL } from './plan'
import { periodLabel } from '../../features/macro/groups'
import {
  isLocked,
  type Breadth,
  type IndexQuote,
  type LockedBlock,
  type MacroView,
  type Meta,
  type NewsArticle,
  type NewsFilter,
  type NewsPageView,
  type OverviewView,
  type RegimeScreenView,
  type RegimeView,
  type SectorWave,
  type SectorWavesScreen,
  type SeriesPoint,
  type StockRow,
  type View,
} from './types'

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

type S = components['schemas']
export type WireOverview = S['MarketOverview']
export type WireRegime = S['RegimeView']
export type WireSector = S['MarketSectorWave']
type WireIndex = S['IndexCard']
type WireNews = S['MarketNewsItem']
type WireRow = S['UniverseRow']
type Client = ReturnType<typeof gatewayClient>

const ddmm = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '')

function lockOf(v: unknown): LockedBlock | undefined {
  return isLocked(v) ? { locked: true, upgrade: v.upgrade === 'max' ? 'max' : 'pro' } : undefined
}
const num = (v: unknown) => (typeof v === 'number' ? v : 0)

/* ---- mappers ---- */

export function toRegime(w: WireRegime): RegimeView {
  const lock = lockOf(w.exposure)
  return {
    key: w.key,
    label: w.label,
    exposure: num(w.exposure),
    since: ddmm(w.since),
    sessions: w.sessions,
    distributionDays: w.distributionDays,
    distributionWindow: w.distributionWindow,
    distributionThreshold: w.distributionThreshold,
    reasons: w.reasons,
    ...(lock && { exposureLock: lock }),
  }
}

/** Placeholder for an absent regime; meta.missing carries 'regime' so pages show ErrorState. */
const NO_REGIME: RegimeView = {
  key: 'correction',
  label: '—',
  exposure: 0,
  since: '',
  sessions: 0,
  distributionDays: 0,
  distributionWindow: 25,
  distributionThreshold: 4,
  reasons: [],
}
const NO_BREADTH: Breadth = {
  adv: 0,
  dec: 0,
  unch: 0,
  ceil: 0,
  floor: 0,
  aboveMA50: 0,
  newHigh: 0,
  newLow: 0,
}

export function toSector(w: WireSector): SectorWave {
  // Free: tự doanh locked (pro); Pro: khối ngoại by sector locked (max).
  const lock = lockOf(w.propNet) ?? lockOf(w.foreignNet)
  return {
    id: w.id,
    name: w.name,
    short: w.short,
    phase: w.phase,
    rs: w.rs,
    mom: w.mom,
    score: w.score,
    delta: w.delta,
    share: w.share,
    index: w.index,
    indexChange: w.indexChange,
    foreignNet: num(w.foreignNet),
    propNet: num(w.propNet),
    tail: w.tail.map((p) => [p[0], p[1]] as [number, number]),
    history: w.history,
    spark: w.spark,
    ...(lock && { flowLock: lock }),
  }
}

const toRow = (w: WireRow): StockRow => ({ ...w, rs: [w.rs[0] ?? 0, w.rs[1] ?? 0] })

function toIndex(w: WireIndex): IndexQuote {
  return {
    id: w.id,
    value: w.value,
    change: w.change,
    points: w.points,
    traded: w.traded > 0 ? `${fmtInt(w.traded / 1e9)} tỷ` : '—',
    spark: w.spark,
  }
}

const toSeries = (s: S['SeriesPoint'][]): SeriesPoint[] => s.map((p) => ({ d: ddmm(p.d), v: p.v }))

/** "12 phút trước", "5 giờ trước", then dd/mm (Asia/Ho_Chi_Minh). */
export function relTime(iso: string, now: Date = new Date()): string {
  const t = new Date(iso)
  const min = Math.max(1, Math.round((now.getTime() - t.getTime()) / 60_000))
  if (min < 60) return `${min} phút trước`
  if (min < 24 * 60) return `${Math.floor(min / 60)} giờ trước`
  return ddmm(new Date(t.getTime() + 7 * 3600_000).toISOString())
}

export function toNews(w: WireNews, now: Date = new Date()): NewsArticle {
  return {
    slug: w.slug,
    title: w.title,
    summary: w.summary,
    sentiment: w.sentiment,
    category: w.category,
    impact: w.impact,
    time: relTime(w.publishedAt, now),
    source: w.source,
    symbols: w.symbols,
    publishedAt: w.publishedAt,
    url: safeHttpUrl(w.url),
  }
}

/** News links come from external feeds; only http(s) may become an href. */
export function safeHttpUrl(raw: string): string {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:' ? raw : ''
  } catch {
    return ''
  }
}

export function toOverview(w: WireOverview, now: Date = new Date()): OverviewView {
  return {
    indices: w.indices.map(toIndex),
    vnindex: toSeries(w.vnindex),
    ftdIndex: w.ftdIndex,
    regime: w.regime ? toRegime(w.regime) : NO_REGIME,
    breadth: w.breadth ?? NO_BREADTH,
    brief: w.brief,
    sectors: w.sectors.map(toSector),
    opportunities: w.opportunities.map(toRow),
    gainers: w.gainers.map(toRow),
    losers: w.losers.map(toRow),
    changes: w.changes,
    news: w.news.map((n) => toNews(n, now)),
    totalTickers: w.totalTickers,
  }
}

/* ---- loaders ---- */

const downMeta = (missing: string[]): Meta => ({
  freshness: 'down',
  asOf: new Date().toISOString(),
  source: 'none',
  missing,
})

/**
 * One Gateway call. Outage (or 404 on a screen route) → null, so the page renders
 * its ErrorState blocks; a contract/secret problem is logged and rethrown generic
 * (instinct ssr-loader-errors-rethrow-generic: loader errors are dehydrated into HTML).
 */
async function call<T>(client: Client, path: string, ctx: GatewayCtx) {
  try {
    return await client.json<T>(path, ctx)
  } catch (e) {
    if (e instanceof GatewayUnavailable) {
      console.warn(`gateway ${path} unavailable (${String(e.cause)})`)
      return null
    }
    console.error(`gateway ${path} failed`, e)
    throw new Error('market data unavailable')
  }
}

const OVERVIEW_BLOCKS = [
  'indices',
  'vnindex',
  'regime',
  'breadth',
  'brief',
  'sectors',
  'opportunities',
  'changes',
  'news',
]

export async function loadOverview(
  ctx: GatewayCtx,
  client: Client = gatewayClient(),
): Promise<View<OverviewView>> {
  const res = await call<WireOverview>(client, '/internal/v1/overview', ctx)
  if (!res)
    return {
      data: toOverview({
        indices: [],
        vnindex: [],
        ftdIndex: -1,
        regime: null,
        breadth: null,
        brief: [],
        sectors: [],
        opportunities: [],
        gainers: [],
        losers: [],
        changes: null,
        news: [],
        totalTickers: 0,
      }),
      meta: downMeta(OVERVIEW_BLOCKS),
    }
  return { data: toOverview(res.data), meta: res.meta }
}

export async function loadSectorWaves(
  ctx: GatewayCtx,
  level?: number,
  client: Client = gatewayClient(),
): Promise<View<SectorWavesScreen>> {
  const res = await call<S['SectorWavesScreen']>(
    client,
    `/internal/v1/sectors/waves${level ? `?level=${level}` : ''}`,
    ctx,
  )
  if (!res)
    return {
      data: { level: 1, maxLevel: 1, sectors: [], stocks: [] },
      meta: downMeta(['sectors', 'stocks']),
    }
  const d = res.data
  return {
    data: {
      level: d.level,
      maxLevel: d.maxLevel,
      sectors: d.sectors.map(toSector),
      stocks: d.stocks.map(toRow),
    },
    meta: res.meta,
  }
}

export async function loadRegimeScreen(
  ctx: GatewayCtx,
  client: Client = gatewayClient(),
): Promise<View<RegimeScreenView>> {
  const res = await call<S['RegimeScreen']>(client, '/internal/v1/regime', ctx)
  if (!res)
    return {
      data: { regime: NO_REGIME, history: [], vnindex: [], ftdIndex: -1 },
      meta: downMeta(['regime', 'vnindex']),
    }
  const d = res.data
  const lock = lockOf(d.history)
  return {
    data: {
      regime: d.regime ? toRegime(d.regime) : NO_REGIME,
      history:
        lock ??
        (Array.isArray(d.history) ? d.history : []).map((x) => ({ d: ddmm(x.d), key: x.key })),
      vnindex: toSeries(d.vnindex),
      ftdIndex: d.ftdIndex,
    },
    meta: res.meta,
  }
}

export async function loadMacro(
  ctx: GatewayCtx,
  client: Client = gatewayClient(),
): Promise<View<MacroView>> {
  const res = await call<S['Macro']>(client, '/internal/v1/macro', ctx)
  if (!res)
    return {
      data: { series: [], sectorLinks: [] },
      meta: downMeta(['series', 'events', 'brief', 'sectorLinks']),
    }
  const d = res.data
  return {
    data: {
      // Axis labels by frequency: 2025 for annual series, dd/mm for daily ones.
      series: d.series.map((s) => ({
        ...s,
        points: s.points.map((p) => ({ d: periodLabel(p.d, s.freq), v: p.v })),
      })),
      sectorLinks: lockOf(d.sectorLinks) ?? (Array.isArray(d.sectorLinks) ? d.sectorLinks : []),
    },
    meta: res.meta,
  }
}

export async function loadNews(
  ctx: GatewayCtx,
  q: NewsFilter = {},
  client: Client = gatewayClient(),
): Promise<View<NewsPageView>> {
  const qs = new URLSearchParams()
  if (q.symbol) qs.set('symbol', q.symbol)
  if (q.sentiment) qs.set('sentiment', q.sentiment)
  if (q.impact) qs.set('impact', q.impact)
  if (q.page && q.page > 1) qs.set('page', String(q.page))
  const s = qs.toString()
  const res = await call<S['MarketNewsPage']>(client, `/internal/v1/news${s ? `?${s}` : ''}`, ctx)
  if (!res) return { data: { items: [], total: 0, page: 1, limit: 20 }, meta: downMeta(['news']) }
  const now = new Date()
  return { data: { ...res.data, items: res.data.items.map((n) => toNews(n, now)) }, meta: res.meta }
}

/** null = unknown slug (or still inside the tier's delay window): the route 404s. */
export async function loadNewsArticle(
  ctx: GatewayCtx,
  slug: string,
  client: Client = gatewayClient(),
): Promise<View<NewsArticle> | null> {
  let res
  try {
    res = await client.json<WireNews>(`/internal/v1/news/${encodeURIComponent(slug)}`, ctx)
  } catch (e) {
    console.error(`gateway news/${slug} failed`, e)
    throw new Error('market data unavailable')
  }
  return res && { data: toNews(res.data), meta: res.meta }
}

export async function loadMarketContextFrom(
  ctx: GatewayCtx,
  client: Client = gatewayClient(),
  rows = true,
): Promise<MarketContext> {
  const res = await call<S['Universe']>(
    client,
    `/internal/v1/universe${rows ? '' : '?rows=0'}`,
    ctx,
  )
  if (!res)
    return {
      rows: [],
      sectors: [],
      indices: [],
      regime: NO_REGIME,
      vnindex: [],
      meta: downMeta(['rows', 'sectors', 'indices', 'regime', 'vnindex']),
    }
  const d = res.data
  return {
    rows: d.rows.map(toRow),
    sectors: d.sectors.map(toSector),
    indices: d.indices.map(toIndex),
    regime: d.regime ? toRegime(d.regime) : NO_REGIME,
    vnindex: toSeries(d.vnindex),
    meta: res.meta,
  }
}

/** Bars kept for the film / 3D chart (keeps the SSR payload small). */
const LANDING_BARS = 70
/** Rows the landing tape, hero, film and desk need. */
const LANDING_ROWS = 40

/**
 * Public landing: the same data for every visitor, at Max (VietLens is free). Only the
 * fixed SHOWCASE_SYMBOL's plan is shown (existing landing rule); any other showcase stock
 * gets no plan. null = nothing real to show (gateway down or no scored symbol): the route
 * renders the static landing instead of an error.
 */
export async function loadLandingData(
  client: Client = gatewayClient(),
): Promise<LandingData | null> {
  const pub: GatewayCtx = { tier: 'max', user: '' }
  const [ov, uni] = await Promise.all([
    loadOverview(pub, client),
    loadMarketContextFrom(pub, client),
  ])
  const rows = uni.rows.slice().sort((a, b) => b.early - a.early)
  const row = rows.find((r) => r.symbol === SHOWCASE_SYMBOL) ?? ov.data.opportunities[0] ?? rows[0]
  if (!row) {
    console.warn('landing: no scored symbol from the gateway, serving the static landing')
    return null
  }
  const showcasePlan =
    row.symbol === SHOWCASE_SYMBOL
      ? client.stock(row.symbol, pub).catch((e) => {
          if (!(e instanceof GatewayUnavailable)) console.error('gateway landing stock failed', e)
          return null
        })
      : Promise.resolve(null)
  const [stock, bars] = await Promise.all([showcasePlan, client.bars(row.symbol, '1D', pub)])
  const plan = stock ? toPlan(stock.view.plan) : null
  const shown = plan && !isLocked(plan) ? plan : null
  const regime = ov.meta.missing.includes('regime') ? null : ov.data.regime
  // the landing dial knows four regimes; a new one shows its label without a dial, so say so
  if (regime && !(regime.key in REGIMES)) console.warn('landing: unknown regime key', regime.key)
  return {
    totalTickers: ov.meta.missing.includes('totalTickers') ? 0 : ov.data.totalTickers,
    asOf: ddmm(ov.meta.asOf),
    indices: ov.data.indices.map((ix) => ({ id: ix.id, value: ix.value, change: ix.change })),
    regime: regime && {
      key: regime.key,
      label: regime.label,
      exposure: regime.exposure,
      ...(regime.exposureLock && { exposureLock: regime.exposureLock }),
      reasons: regime.reasons.map((r) => ({ k: r.k, v: r.v })),
    },
    sectors: uni.sectors,
    rows: [row, ...rows.filter((r) => r.symbol !== row.symbol)].slice(0, LANDING_ROWS),
    showcase: {
      symbol: row.symbol,
      name: row.name,
      exchange: row.exchange,
      sector: row.sector,
      sectorId: row.sectorId,
      vn30: row.vn30,
      price: row.price,
      change: row.change,
      pivot: shown ? shown.zoneLo : row.pivot,
      volX: row.volX,
      convergence: row.convergence,
      verdict: row.verdict,
      scores: row.scores,
      plan: shown,
      bars: bars.data.slice(-LANDING_BARS),
    },
  }
}
