/** Agents server functions (app.agents / app.agent_runs). */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type { AgentInput } from '../../server/agents.server'
import type { Lang } from '../../lib/i18n'

export type { AgentInput, AgentRunView, AgentView } from '../../server/agents.server'

const load = () =>
  Promise.all([import('../../server/agents.server'), import('../../server/who.server')])

export const getAgentsPage = createServerFn({ method: 'GET' }).handler(async () => {
  const [a, w] = await load()
  return w.guard('agents page failed', async () => {
    const { sessionUser } = await import('../../server/session.server')
    if (!(await sessionUser())) return { signedIn: false as const, agents: [], runs: [] }
    const who = await w.requireWho()
    const [agents, runs] = await Promise.all([a.listAgents(who), a.listRuns(who, undefined, 50)])
    return { signedIn: true as const, agents, runs }
  })
})

export const createAgentFn = createServerFn({ method: 'POST' })
  .validator((d: AgentInput & { lang?: Lang }) => d)
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('create agent failed', async () =>
      a.createAgent(await w.requireWho(), data, data.lang === 'en' ? 'en' : 'vi'),
    )
  })

export const toggleAgentFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(100), enabled: z.boolean() }))
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('toggle agent failed', async () =>
      a.updateAgent(await w.requireWho(), data.id, { enabled: data.enabled }),
    )
  })

export const deleteAgentFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(100) }))
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('delete agent failed', async () => a.deleteAgent(await w.requireWho(), data.id))
  })

export const runAgentNowFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(100), lang: z.enum(['vi', 'en']).default('vi') }))
  .handler(async ({ data }) => {
    const [[a, w], { marketReader }] = await Promise.all([
      load(),
      import('../../server/market-reader.server'),
    ])
    return w.guard('run agent failed', async () => {
      const who = await w.requireWho()
      const run = await a.runNow(who, data.id, await marketReader(), data.lang)
      return { run, runs: await a.listRuns(who, data.id, 20) }
    })
  })
