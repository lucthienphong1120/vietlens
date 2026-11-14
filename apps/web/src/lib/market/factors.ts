/**
 * Server functions for the Factor Lab and signal-performance pages. Tier and user come
 * from the session on the server (currentTier), never from the client; the Gateway shapes
 * the data for that tier (ADR 0001).
 */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { jobParamsSchema } from './factor-view'

const server = () =>
  Promise.all([
    import('./factors.server'),
    import('../../server/tier.server'),
    import('../../server/who.server'),
    import('../../server/workspace'),
  ] as const)

export const getFactorLab = createServerFn({ method: 'GET' }).handler(async () => {
  const [m, t] = await server()
  return m.loadFactorLab(await t.currentTier())
})

export const getFactorIc = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      name: z.string().regex(/^[A-Za-z0-9_]{1,64}$/),
      horizon: z.union([z.literal(5), z.literal(10), z.literal(20)]),
    }),
  )
  .handler(async ({ data }) => {
    const [m, t, w] = await server()
    return w.guard('factor ic failed', async () =>
      m.loadFactorIc(await t.currentTier(), data.name, data.horizon),
    )
  })

export const getBacktestNav = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.number().int().min(1) }))
  .handler(async ({ data }) => {
    const [m, t, w] = await server()
    return w.guard('backtest nav failed', async () =>
      m.loadBacktestNav(await t.currentTier(), data.id),
    )
  })

export const getPublicPerformance = createServerFn({ method: 'GET' }).handler(async () => {
  const [m, t] = await server()
  return m.loadPublicPerformance(await t.currentTier())
})

export const getLatestJob = createServerFn({ method: 'GET' }).handler(async () => {
  const [m, t, w] = await server()
  return w.guard('latest job failed', async () => m.loadLatestJob(await t.currentTier()))
})

export const submitBacktest = createServerFn({ method: 'POST' })
  .validator(jobParamsSchema)
  .handler(async ({ data }) => {
    const [m, t, w, ws] = await server()
    return w.guard('backtest submit failed', async () => {
      const ctx = await t.currentTier()
      if (!ctx.user) throw new ws.UserError(w.SIGN_IN)
      return m.submitBacktestJob(ctx, data)
    })
  })
