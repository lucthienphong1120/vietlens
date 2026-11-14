/**
 * Danh mục on real data: holdings priced from MarketReader quotes, NAV replayed over the last
 * 60 daily closes next to VNINDEX, sector weights and regime from the analytics tables.
 */
import { navSeries, SESSIONS } from '../features/portfolio/analytics'
import type { Meta } from '../lib/market/types'
import { calculatePortfolio, type Trade } from '../lib/workspace'
import type { MarketReader, ReadOpts } from './market-reader.server'

export const BENCHMARK = 'VNINDEX'

export async function portfolioView(trades: Trade[], reader: MarketReader, opts: ReadOpts = {}) {
  const symbols = [...new Set(trades.map((t) => t.symbol))]
  const [quotes, closes, universe] = await Promise.all([
    reader.quotes(symbols, opts),
    reader.closes([...symbols, BENCHMARK], SESSIONS),
    reader.universe(opts),
  ])
  const prices = new Map(quotes.data.map((q) => [q.symbol, q.price]))
  const portfolio = calculatePortfolio(trades, prices)
  const { [BENCHMARK]: vnindex, ...held } = closes
  const nav = navSeries(trades, held, vnindex ?? [])
  const missing = [
    ...new Set([
      ...quotes.meta.missing,
      ...nav.missing.map((m) => (m.startsWith('closes:') ? 'closes' : m)),
      ...universe.meta.missing.filter((m) => m === 'regime' || m === 'sectors'),
    ]),
  ]
  const meta: Meta = { ...quotes.meta, missing }
  return {
    quotes: quotes.data,
    portfolio,
    nav,
    sectors: universe.data.sectors,
    rows: universe.data.rows,
    regime: universe.data.regime,
    meta,
  }
}
export type PortfolioView = Awaited<ReturnType<typeof portfolioView>>
