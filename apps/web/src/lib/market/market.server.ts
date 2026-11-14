import type { components } from '@horsemoon/contracts/gateway'
import { shapeForTier, sliceBars, type StockPageData } from '../../features/stocks/stock-view'
import { ANALYSTS, phaseKey, tierAtLeast, type AnalystKey, type SentimentKey } from '../domain'
import type { Tier } from '../domain'
import { GatewayUnavailable, gatewayClient, toGatewayFields, type GatewayCtx } from './gateway'
import { SHOWCASE_SYMBOL } from './plan'
import { FREE_EXTRA_PER_DAY, quotaOwner, spendView } from './quota.server'
import type { CompanyData, FlowDay, NewsItem, StockRow, StockView, View } from './types'

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

type Schemas = components['schemas']
type WireStockView = Schemas['StockView'] & {
  sectorId?: string
  missingScores?: number[]
  pivotPrice?: number | null
  quotaLocked?: boolean
}

const union = (...lists: string[][]) => [...new Set(lists.flat())]

/** dd/mm HH:mm in Vietnam time. */
function vnTime(iso: string) {
  const d = new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString()
  return `${d.slice(8, 10)}/${d.slice(5, 7)} ${d.slice(11, 16)}`
}

type Blocks = {
  financials: CompanyData['financials'] | null
  company: Pick<CompanyData, 'profile' | 'holders' | 'actions'> | null
  flows: { items: FlowDay[] } | null
  news: { items: (Omit<NewsItem, 'time'> & { publishedAt: string; url: string })[] } | null
  peers: { items: StockRow[]; lockedRest?: number } | null
}
const BLOCKS = ['financials', 'company', 'flows', 'news', 'peers'] as const

/** The stock page's side blocks, in parallel; each outage or 404 only marks that block missing. */
async function loadBlocks(sym: string, ctx: GatewayCtx) {
  const gw = gatewayClient()
  const missing: string[] = []
  const got = await Promise.all(
    BLOCKS.map(async (b) => {
      try {
        const res = await gw.json<unknown>(
          `/internal/v1/stock/${encodeURIComponent(sym)}/${b}`,
          ctx,
        )
        // 404 = unknown symbol; a 200 without data is an empty block (EmptyState), not an error.
        if (!res) missing.push(b)
        return res?.data ?? null
      } catch (e) {
        if (!(e instanceof GatewayUnavailable)) throw e
        console.warn(`gateway stock ${sym} ${b} unavailable (${String(e.cause)})`)
        missing.push(b)
        return null
      }
    }),
  )
  const blocks = Object.fromEntries(BLOCKS.map((b, i) => [b, got[i]])) as Blocks
  return { blocks, missing }
}

/** Wire StockView (labels) + blocks → the page's StockView (keys, thousand đồng). */
function toStockView(w: WireStockView, b: Blocks): StockView {
  const company: CompanyData | null =
    b.financials || b.company
      ? {
          profile: b.company?.profile ?? null,
          financials: b.financials ?? { quarters: [], revenue: [], profit: [], ratios: [] },
          holders: b.company?.holders ?? [],
          actions: b.company?.actions ?? [],
        }
      : null
  return {
    ...toGatewayFields(w),
    sector: w.sector,
    sectorId: w.sectorId ?? '',
    phase: phaseKey(w.phase),
    vn30: w.vn30,
    volX: w.relativeVolume ?? 0,
    pivotDist: w.pivot ?? null,
    pivot: w.pivotPrice ?? null,
    rs: [w.rs[0] ?? 0, w.rs[1] ?? 0],
    missingScores: w.missingScores ?? [],
    lead: {
      title: w.lead?.title ?? '',
      points: w.lead?.points ?? [],
      conflict: w.lead?.conflict ?? '',
    },
    guidance: w.guidance ?? '',
    analysts: (w.analysts ?? []).map((a, i) => ({
      key: (a.key ?? ANALYSTS[i]?.key ?? 'tech') as AnalystKey,
      title: a.title,
      role: a.role ?? '',
      score: a.score ?? 0,
      ...(a.noScore && { noScore: true }),
      summary: a.summary ?? '',
      points: a.points ?? [],
    })),
    details: (w.details ?? []).map((d) => ({
      title: d.title,
      eyebrow: d.eyebrow ?? '',
      metrics: d.metrics ?? [],
      paragraphs: d.paragraphs ?? [],
      points: d.points ?? [],
    })),
    company,
    flows: b.flows?.items ?? [],
    news: (b.news?.items ?? []).map(({ publishedAt, url: _url, ...n }) => ({
      ...n,
      sentiment: n.sentiment as SentimentKey,
      time: vnTime(publishedAt),
    })),
    peers: b.peers?.items ?? [],
    peersLocked: b.peers?.lockedRest ?? 0,
  }
}

/** Stock from the Gateway; the Free quota decides between the full view and the teaser. */
async function gatewayStock(sym: string, ctx: GatewayCtx) {
  try {
    const res = await gatewayClient().stock(sym, ctx)
    if (!res) return null
    let view = res.view as WireStockView
    let meta = res.meta
    let quota: StockPageData['quota'] = null
    if (!tierAtLeast(ctx.tier, 'pro') && !view.vn30) {
      const spent = await spendView(await quotaOwner(), sym, FREE_EXTRA_PER_DAY)
      quota = {
        limit: FREE_EXTRA_PER_DAY,
        remaining: Math.max(0, FREE_EXTRA_PER_DAY - spent.used.length),
        locked: !spent.granted,
      }
      if (!spent.granted) {
        const t = await gatewayClient().json<WireStockView>(
          `/internal/v1/stock/${encodeURIComponent(sym)}?access=teaser`,
          ctx,
        )
        if (!t) return null
        view = t.data
        meta = t.meta
      }
    }
    const { blocks, missing } = await loadBlocks(sym, ctx)
    const stock: View<StockView> = {
      data: toStockView(view, blocks),
      meta: { ...meta, source: 'db', missing: union(meta.missing, missing) },
    }
    return { stock, quota }
  } catch (e) {
    // R21: the router dehydrates loader errors into the HTML, so keep internals in the log only.
    if (e instanceof GatewayUnavailable)
      console.warn(`gateway stock ${sym} unavailable (${String(e.cause)})`)
    else console.error(`gateway stock ${sym} failed`, e)
    throw new Error('stock page unavailable')
  }
}

/** Snapshot fixture (HM_MARKET_SOURCE=snapshot: tests, offline dev). It carries no plans. */
async function snapshotStock(sym: string, tier: Tier) {
  const { snapshotSource } = await import('./snapshot')
  const snap = await snapshotSource.stock(sym, { tier })
  if (!snap) return null
  const plan = tierAtLeast(tier, 'pro') ? null : ({ locked: true, upgrade: 'pro' } as const)
  return { stock: { ...snap, data: { ...snap.data, plan } }, quota: null }
}

export async function loadStockPage(
  symbol: string,
  ctx: GatewayCtx,
  source: string = process.env.HM_MARKET_SOURCE || 'gateway',
): Promise<StockPageData | null> {
  const sym = symbol.toUpperCase()
  const gateway = source === 'gateway'
  const [loaded, bars] = await Promise.all([
    gateway ? gatewayStock(sym, ctx) : snapshotStock(sym, ctx.tier),
    gateway
      ? gatewayClient().bars(sym, '1D', ctx)
      : import('./snapshot').then((m) => m.snapshotSource.bars(sym)),
  ])
  if (!loaded) return null
  return {
    tier: ctx.tier,
    quota: loaded.quota,
    stock: { ...loaded.stock, data: shapeForTier(loaded.stock.data, ctx.tier) },
    bars: sliceBars(bars, ctx.tier),
  }
}

/** Plan of one stock for the session's tier (Opportunities, design system). */
export async function stockPlan(symbol: string, ctx: GatewayCtx) {
  const sym = symbol.toUpperCase()
  if (process.env.HM_MARKET_SOURCE === 'snapshot')
    return (await snapshotStock(sym, ctx.tier))?.stock.data.plan ?? null
  try {
    const res = await gatewayClient().stock(sym, ctx)
    return res ? toGatewayFields(res.view).plan : null
  } catch (e) {
    console.warn(`gateway plan ${sym} failed`, e)
    return null
  }
}

/** Landing illustration: the fixed showcase symbol's plan (scores_daily.plan), shown at Pro. */
export async function showcasePlan() {
  return stockPlan(SHOWCASE_SYMBOL, { tier: 'pro', user: '' })
}

export function loadBars(symbol: string, tf: '1D' | '1m' | '1H', ctx: GatewayCtx & { tier: Tier }) {
  const sym = symbol.toUpperCase()
  return process.env.HM_MARKET_SOURCE !== 'snapshot'
    ? gatewayClient().bars(sym, tf, ctx)
    : import('./snapshot').then((m) => m.snapshotSource.bars(sym, tf, { tier: ctx.tier }))
}
