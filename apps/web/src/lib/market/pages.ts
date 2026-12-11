/**
 * Server functions for the market pages (workstream D). Tier and user come from the
 * session on the server (currentTier), never from the client; the Gateway shapes the
 * data for that tier (ADR 0001). Loaders call these, so snapshot data never runs here.
 */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

const server = () =>
  Promise.all([import('./pages.server'), import('../../server/tier.server')] as const)

export const getOverview = createServerFn({ method: 'GET' }).handler(async () => {
  const [m, t] = await server()
  return m.loadOverview(await t.currentTier())
})

export const getMarketContext = createServerFn({ method: 'GET' })
  .validator(z.object({ rows: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const [m, t] = await server()
    return m.loadMarketContextFrom(await t.currentTier(), undefined, data.rows !== false)
  })

export const getSectorWaves = createServerFn({ method: 'GET' })
  .validator(z.object({ level: z.number().int().min(1).max(3).optional() }))
  .handler(async ({ data }) => {
    const [m, t] = await server()
    return m.loadSectorWaves(await t.currentTier(), data.level)
  })

export const getRegimeScreen = createServerFn({ method: 'GET' }).handler(async () => {
  const [m, t] = await server()
  return m.loadRegimeScreen(await t.currentTier())
})

export const getMacro = createServerFn({ method: 'GET' }).handler(async () => {
  const [m, t] = await server()
  return m.loadMacro(await t.currentTier())
})

export const newsFilterSchema = z.object({
  symbol: z
    .string()
    .regex(/^[A-Za-z0-9]{3,10}$/)
    .transform((s) => s.toUpperCase())
    .optional(),
  sentiment: z.enum(['pos', 'neu', 'neg']).optional(),
  impact: z.enum(['high', 'medium', 'low']).optional(),
  page: z.number().int().min(1).max(500).optional(),
})

export const getNews = createServerFn({ method: 'GET' })
  .validator(newsFilterSchema)
  .handler(async ({ data }) => {
    const [m, t] = await server()
    return m.loadNews(await t.currentTier(), data)
  })

export const getNewsArticle = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string().regex(/^[a-z0-9-]{1,160}$/) }))
  .handler(async ({ data }) => {
    const [m, t] = await server()
    return m.loadNewsArticle(await t.currentTier(), data.slug)
  })

/** Public landing data: the same for every visitor (no session read). */
export const getLanding = createServerFn({ method: 'GET' }).handler(async () => {
  const m = await import('./pages.server')
  return m.loadLandingData()
})
