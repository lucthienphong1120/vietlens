/** Server functions for Watchlist, Danh mục and Nhật ký (real quotes from MarketReader). */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { SYMBOL_RE, tradeSchema } from '../../lib/workspace'

const symbols = z.array(z.string().regex(SYMBOL_RE)).max(500)

export const getQuotes = createServerFn({ method: 'GET' })
  .validator(z.object({ symbols }))
  .handler(async ({ data }) => {
    const [{ marketReader }, { currentTier }, { guard }] = await Promise.all([
      import('../../server/market-reader.server'),
      import('../../server/tier.server'),
      import('../../server/who.server'),
    ])
    return guard('quotes failed', async () =>
      (await marketReader()).quotes(data.symbols, { tier: (await currentTier()).tier }),
    )
  })

export const searchSymbols = createServerFn({ method: 'GET' })
  .validator(
    z.object({ q: z.string().trim().max(60), limit: z.number().int().min(1).max(20).default(8) }),
  )
  .handler(async ({ data }) => {
    const [{ marketReader }, { guard }] = await Promise.all([
      import('../../server/market-reader.server'),
      import('../../server/who.server'),
    ])
    return guard('symbol search failed', async () =>
      (await marketReader()).search(data.q, data.limit),
    )
  })

export const getPortfolioView = createServerFn({ method: 'POST' })
  .validator(z.object({ trades: z.array(tradeSchema).max(10000) }))
  .handler(async ({ data }) => {
    const [{ marketReader }, { currentTier }, { guard }, { portfolioView }] = await Promise.all([
      import('../../server/market-reader.server'),
      import('../../server/tier.server'),
      import('../../server/who.server'),
      import('../../server/portfolio.server'),
    ])
    return guard('portfolio view failed', async () =>
      portfolioView(data.trades, await marketReader(), { tier: (await currentTier()).tier }),
    )
  })

/** Rows for Nhật ký "AI phản biện" (sector phase, pivot, convergence) of the given symbols. */
export const getJournalRows = createServerFn({ method: 'GET' })
  .validator(z.object({ symbols }))
  .handler(async ({ data }) => {
    const [{ marketReader }, { currentTier }, { guard }, { deskVisible }] = await Promise.all([
      import('../../server/market-reader.server'),
      import('../../server/tier.server'),
      import('../../server/who.server'),
      import('../../lib/market/quota.server'),
    ])
    return guard('journal rows failed', async () => {
      const { tier } = await currentTier()
      const u = await (await marketReader()).universe({ tier })
      const want = new Set(data.symbols)
      const rows = u.data.rows.filter((r) => want.has(r.symbol))
      return { rows: await deskVisible(rows, tier), meta: u.meta }
    })
  })
