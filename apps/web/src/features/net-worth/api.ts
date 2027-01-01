/** Server functions for Tổng tài sản. The owner always comes from the session. */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { assetInputSchema } from '../../lib/net-worth'

const load = () =>
  Promise.all([import('../../server/net-worth.server'), import('../../server/who.server')])

export const getNetWorth = createServerFn({ method: 'GET' }).handler(async () => {
  const [n, w] = await load()
  const { marketReader } = await import('../../server/market-reader.server')
  return w.guard('net worth failed', async () => {
    const { sessionUser } = await import('../../server/session.server')
    if (!(await sessionUser())) return null
    const who = await w.requireWho()
    return n.netWorthView(who.id, await marketReader(), { tier: who.tier })
  })
})

export const putAsset = createServerFn({ method: 'POST' })
  .validator(assetInputSchema)
  .handler(async ({ data }) => {
    const [n, w] = await load()
    return w.guard('save asset failed', async () => n.saveAsset((await w.requireWho()).id, data))
  })

export const removeAsset = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(100) }))
  .handler(async ({ data }) => {
    const [n, w] = await load()
    return w.guard('delete asset failed', async () =>
      n.deleteAsset((await w.requireWho()).id, data.id),
    )
  })
