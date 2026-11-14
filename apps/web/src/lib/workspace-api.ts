import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { workspaceSchema } from './workspace'
export const loadWorkspace = createServerFn({ method: 'GET' }).handler(async () => {
  const { readWorkspace } = await import('../server/workspace')
  return readWorkspace()
})
/** Tier the server applies to this session; the client mirrors it for UI limits and locks. */
export const getSessionTier = createServerFn({ method: 'GET' }).handler(async () => {
  const { sessionTier } = await import('../server/tier.server')
  return sessionTier()
})
/** UI language from the hm-lang cookie, so the server renders the right language on first paint. */
export const getLangPref = createServerFn({ method: 'GET' }).handler(async () => {
  const { getCookie } = await import('@tanstack/react-start/server')
  return getCookie('hm-lang') === 'en' ? ('en' as const) : ('vi' as const)
})
export const saveWorkspace = createServerFn({ method: 'POST' })
  .validator(z.object({ data: workspaceSchema, revision: z.number().int().nonnegative() }))
  .handler(async ({ data }) => {
    const { writeWorkspace } = await import('../server/workspace')
    return writeWorkspace(data.data, data.revision)
  })
