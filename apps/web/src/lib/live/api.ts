import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

const sym = z.string().regex(/^[A-Za-z0-9]{3,10}$/)
const boardQuery = z.union([
  z.object({ basket: z.literal('vn30') }),
  z.object({ exchange: z.enum(['HOSE', 'HNX', 'UPCOM']) }),
  z.object({ symbols: z.array(sym).min(1).max(200) }),
])

/** 60 s token for the WS hub; the tier comes from the session on the server. */
export const getLiveToken = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ mintLiveToken }, { currentTier }] = await Promise.all([
    import('./token.server'),
    import('../../server/tier.server'),
  ])
  const { tier } = await currentTier()
  return { token: mintLiveToken({ tier }), tier }
})

/** One price board (basket, exchange or explicit symbols), shaped by tier in the gateway. */
export const getBoard = createServerFn({ method: 'GET' })
  .validator(boardQuery)
  .handler(async ({ data }) => {
    const [{ loadBoard }, { currentTier }] = await Promise.all([
      import('./live.server'),
      import('../../server/tier.server'),
    ])
    const q = 'symbols' in data ? { symbols: data.symbols.map((s) => s.toUpperCase()) } : data
    return loadBoard(q, await currentTier())
  })
