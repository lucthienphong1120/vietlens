/** Server functions for Cảnh báo, the Topbar bell and Cài đặt → Thông báo (app.alert_* tables). */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { WATCHLIST, type AlertRuleInput, type NotifySettings } from './meta'

const load = () =>
  Promise.all([import('../../server/alerts.server'), import('../../server/who.server')])

export const getAlertsPage = createServerFn({ method: 'GET' }).handler(async () => {
  const [a, w] = await load()
  const { marketReader } = await import('../../server/market-reader.server')
  return w.guard('alerts page failed', async () => {
    const reader = await marketReader()
    const sectors = await reader.sectors()
    // Only a missing session means "guest"; any auth/DB failure must surface as an error.
    const { sessionUser } = await import('../../server/session.server')
    if (!(await sessionUser()))
      return {
        signedIn: false as const,
        rules: [],
        deliveries: [],
        notify: null,
        sectors,
        quotes: [],
      }
    const who = await w.requireWho()
    const [rules, deliveries, notify] = await Promise.all([
      a.listRules(who),
      a.listDeliveries(who, { limit: 50 }),
      a.getNotify(who),
    ])
    const symbols = [
      ...new Set(
        rules.filter((r) => r.kind !== 'phase' && r.target !== WATCHLIST).map((r) => r.target),
      ),
    ]
    const quotes = (await reader.quotes(symbols, { tier: who.tier })).data
    return { signedIn: true as const, rules, deliveries, notify, sectors, quotes }
  })
})

export const createAlert = createServerFn({ method: 'POST' })
  .validator((d: AlertRuleInput) => d)
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('create alert failed', async () => a.createRule(await w.requireWho(), data))
  })

export const updateAlert = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: z.string().min(1).max(100),
      patch: z.object({
        enabled: z.boolean().optional(),
        once: z.boolean().optional(),
        value: z.number().optional(),
        note: z.string().optional(),
        channels: z.array(z.enum(['Email', 'Telegram', 'Push', 'Zalo', 'Webhook'])).optional(),
      }),
    }),
  )
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('update alert failed', async () =>
      a.updateRule(await w.requireWho(), data.id, data.patch),
    )
  })

export const deleteAlert = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(100) }))
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('delete alert failed', async () => a.deleteRule(await w.requireWho(), data.id))
  })

/** Topbar bell; guests get an empty inbox. */
export const getInbox = createServerFn({ method: 'GET' }).handler(async () => {
  const [a, w] = await load()
  return w.guard('inbox failed', async () => {
    const { sessionUser } = await import('../../server/session.server')
    const user = await sessionUser()
    if (!user) return { items: [], unread: 0, signedIn: false }
    return { ...(await a.inbox({ id: user.id, tier: 'free' })), signedIn: true }
  })
})

export const markInboxRead = createServerFn({ method: 'POST' })
  .validator(z.object({ ids: z.array(z.number().int()).max(200).optional() }))
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('mark read failed', async () => a.markRead(await w.requireWho(), data.ids))
  })

export const getNotifySettings = createServerFn({ method: 'GET' }).handler(async () => {
  const [a, w] = await load()
  return w.guard('notify read failed', async () => {
    const { sessionUser } = await import('../../server/session.server')
    if (!(await sessionUser())) return null
    return a.getNotify(await w.requireWho())
  })
})

export const saveNotifySettings = createServerFn({ method: 'POST' })
  .validator((d: NotifySettings) => d)
  .handler(async ({ data }) => {
    const [a, w] = await load()
    return w.guard('notify save failed', async () => a.saveNotify(await w.requireWho(), data))
  })

/** Cài đặt → Thông báo → Kết nối Telegram: returns the t.me deep link carrying a one-time code. */
export const linkTelegram = createServerFn({ method: 'POST' }).handler(async () => {
  const [a, w] = await load()
  return w.guard('telegram link failed', async () => a.startTelegramLink(await w.requireWho()))
})

export const unlinkTelegram = createServerFn({ method: 'POST' }).handler(async () => {
  const [a, w] = await load()
  return w.guard('telegram unlink failed', async () => a.unlinkTelegram(await w.requireWho()))
})

/** Cài đặt → Xuất dữ liệu: alert rules, deliveries, channels, prefs, agents, runs. */
export const exportAppData = createServerFn({ method: 'GET' }).handler(async () => {
  const [a, w] = await load()
  return w.guard('export failed', async () => {
    const { sessionUser } = await import('../../server/session.server')
    if (!(await sessionUser())) return null
    return a.exportAppData(await w.requireWho())
  })
})
