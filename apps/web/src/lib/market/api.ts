import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { isMinValue } from '../../features/screener/quick'

const symbolSchema = z.object({ symbol: z.string().regex(/^[A-Za-z0-9]{3,10}$/) })
const symbolList = (max: number) =>
  z
    .array(z.string().regex(/^[A-Za-z0-9]{3,10}$/))
    .max(max)
    .transform((xs) => [...new Set(xs.map((x) => x.toUpperCase()))])

/** Tier and user come from the session on the server, never from the client. */
export const getStockPage = createServerFn({ method: 'GET' })
  .validator(symbolSchema)
  .handler(async ({ data }) => {
    const [{ loadStockPage }, { currentTier }] = await Promise.all([
      import('./market.server'),
      import('../../server/tier.server'),
    ])
    return loadStockPage(data.symbol, await currentTier())
  })

export const getBars = createServerFn({ method: 'GET' })
  .validator(symbolSchema.extend({ tf: z.enum(['1D', '1m', '1H']) }))
  .handler(async ({ data }) => {
    const [{ loadBars }, { currentTier }] = await Promise.all([
      import('./market.server'),
      import('../../server/tier.server'),
    ])
    return loadBars(data.symbol, data.tf, await currentTier())
  })

export const getStockPlan = createServerFn({ method: 'GET' })
  .validator(symbolSchema)
  .handler(async ({ data }) => {
    const [{ stockPlan }, { currentTier }] = await Promise.all([
      import('./market.server'),
      import('../../server/tier.server'),
    ])
    return stockPlan(data.symbol, await currentTier())
  })

export const getShowcasePlan = createServerFn({ method: 'GET' }).handler(async () => {
  const { showcasePlan } = await import('./market.server')
  return showcasePlan()
})

/* ---- WS-E analysis pages: lib/market/analysis.server.ts ---- */

const deskQuery = z.object({
  mode: z.enum(['desk', 'radar']),
  q: z.string().trim().max(60).optional(),
  sector: z.string().trim().max(60).optional(),
  stage: z.string().trim().max(40).optional(),
  verdict: z.enum(['early', 'entry', 'pullback', 'watch', 'out']).optional(),
  minEarly: z.number().int().min(0).max(100).optional(),
  sort: z.enum(['conv', 'early', 'change', 'symbol', 'pivot', 'volume', 'rs']).optional(),
  page: z.number().int().min(1).max(10000).optional(),
})

/** Bàn phân tích / Radar: one server-filtered, tier-shaped page; Free quota counted server-side. */
export const getDesk = createServerFn({ method: 'GET' })
  .validator(deskQuery)
  .handler(async ({ data: { mode, ...q } }) => {
    const [{ loadDesk }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadDesk(mode, q, await currentTier())
  })

/** Bộ lọc: enabled criteria (key → threshold, boolean criteria 1) in funnel order. */
export const runScreener = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      criteria: z
        .partialRecord(
          z.enum(['trend', 'pivot', 'vol', 'rs', 'pe', 'roe', 'epsg', 'flow', 'phase', 'conv']),
          z.number().finite(),
        )
        .default({}),
    }),
  )
  .handler(async ({ data }) => {
    const [{ runScreen }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return runScreen(data.criteria as Record<string, number>, await currentTier())
  })

/** Bộ lọc: quick weekly backtest of the same criteria as runScreener. */
export const runScreenerBacktest = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      criteria: z
        .partialRecord(
          z.enum(['trend', 'pivot', 'vol', 'rs', 'pe', 'roe', 'epsg', 'flow', 'phase', 'conv']),
          z.number().finite(),
        )
        .default({}),
    }),
  )
  .handler(async ({ data }) => {
    const [{ loadScreenBacktest }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadScreenBacktest(data.criteria as Record<string, number>, await currentTier())
  })

/** ⌘K palette and pickers: symbol prefix, then accent-insensitive name. */
export const searchSymbols = createServerFn({ method: 'GET' })
  .validator(z.object({ q: z.string().max(60), limit: z.number().int().min(1).max(20).default(8) }))
  .handler(async ({ data }) => {
    const [mod, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return mod.searchSymbols(data.q, data.limit, await currentTier())
  })

/** Latest price per symbol (watchlist, portfolio, journal); `unknown` = not a listed symbol. */
export const getQuotes = createServerFn({ method: 'GET' })
  .validator(z.object({ symbols: symbolList(50) }))
  .handler(async ({ data }) => {
    const [{ loadQuotes }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadQuotes(data.symbols, await currentTier())
  })

/** So sánh mã: real fundamentals and sector medians; compare.max per tier (Free locked). */
export const getCompare = createServerFn({ method: 'GET' })
  .validator(z.object({ symbols: symbolList(10) }))
  .handler(async ({ data }) => {
    const [{ loadCompare }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadCompare(data.symbols, await currentTier())
  })

/* ---- Bộ lọc nhanh (docs/14): Hiệu suất · Tích lũy · Hồi & Điều chỉnh ---- */

const scrCommon = {
  scope: z.enum(['all', 'vn30', 'HOSE', 'HNX', 'UPCOM']),
  sector: z.string().trim().max(60),
  // the Gateway answers 400 for a floor it does not offer
  minValue: z.number().refine(isMinValue, 'minValue'),
  hideLocked: z.boolean(),
}

const perfInput = z.object({
  ...scrCommon,
  period: z.enum(['d1', 'w1', 'm1', 'm3', 'ytd']),
  by: z.enum(['ret', 'risk']),
})

export const getPerf = createServerFn({ method: 'GET' })
  .validator(perfInput)
  .handler(async ({ data }) => {
    const [{ loadPerf }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadPerf(data, await currentTier())
  })

export const getPerfRrg = createServerFn({ method: 'GET' })
  .validator(perfInput)
  .handler(async ({ data }) => {
    const [{ loadPerfRrg }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadPerfRrg(data, await currentTier())
  })

export const getAccumulation = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      ...scrCommon,
      group: z.enum(['pass', 'near']),
      sort: z.enum(['len', 'top', 'vol']),
    }),
  )
  .handler(async ({ data }) => {
    const [{ loadAcc }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadAcc(data, await currentTier())
  })

export const getBounce = createServerFn({ method: 'GET' })
  .validator(z.object({ ...scrCommon, sort: z.enum(['dip', 'strength', 'support']) }))
  .handler(async ({ data }) => {
    const [{ loadBounce }, { currentTier }] = await Promise.all([
      import('./analysis.server'),
      import('../../server/tier.server'),
    ])
    return loadBounce(data, await currentTier())
  })
