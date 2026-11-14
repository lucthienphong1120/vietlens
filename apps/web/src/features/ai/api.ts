/** Hỏi AI server functions: the rule engine runs on the server over real data, with quota. */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

export const askAi = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      q: z.string().trim().min(1).max(500),
      mode: z.enum(['fast', 'deep']),
      lang: z.enum(['vi', 'en']).default('vi'),
    }),
  )
  .handler(async ({ data }) => {
    const [{ ask }, { ownerKey, guard }, { marketReader }] = await Promise.all([
      import('../../server/ai.server'),
      import('../../server/who.server'),
      import('../../server/market-reader.server'),
    ])
    return guard('ask ai failed', async () => {
      const who = await ownerKey()
      // Deep mode is a paid feature; Free questions are answered in fast mode.
      const mode = who.tier === 'free' ? 'fast' : data.mode
      return ask(who, { ...data, mode }, await marketReader())
    })
  })

export const getAiUsage = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ aiUsage }, { ownerKey, guard }] = await Promise.all([
    import('../../server/ai.server'),
    import('../../server/who.server'),
  ])
  return guard('ai usage failed', async () => aiUsage(await ownerKey()))
})
