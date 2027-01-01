import { z } from 'zod'
import demo from '../data/demo-workspace.json'
/* Format only: the server checks every symbol against mkt.symbols on write (server/workspace.ts). */
export const SYMBOL_RE = /^[A-Z0-9]{3,10}$/
const symbol = z.string().regex(SYMBOL_RE, 'Mã cổ phiếu không hợp lệ.')
export const watchSchema = z.object({
  symbol,
  target: z.number().positive().max(1000000).nullable(),
  note: z.string().max(2000),
})
export const tradeSchema = z.object({
  id: z.string().min(1).max(100),
  symbol,
  side: z.enum(['buy', 'sell']),
  quantity: z.number().int().positive().max(100000000).multipleOf(100),
  price: z.number().positive().max(1000000),
  fees: z.number().nonnegative().max(1000000000000),
  date: z.iso.date(),
  note: z.string().max(2000),
})
export const noteSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().trim().min(1, 'Nhập tiêu đề ghi chú.').max(140),
  symbol: z.union([symbol, z.literal('')]),
  body: z.string().max(30000),
  status: z.enum(['Đang theo dõi', 'Đã vào lệnh', 'Đã đóng']),
  tags: z.array(z.string().max(60)).max(20),
  updatedAt: z.iso.datetime({ offset: true }),
  /* Thesis fields (prototype "Nhật ký luận điểm"). All default so plain notes saved before
     these existed still parse. Prices in nghìn ₫. */
  /** Điều kiện sai — when the thesis is invalidated. */
  invalid: z.string().max(500).default(''),
  entry: z.number().positive().max(1000000).nullable().default(null),
  stop: z.number().positive().max(1000000).nullable().default(null),
  target: z.number().positive().max(1000000).nullable().default(null),
  /** Set when status is 'Đã đóng'. */
  outcome: z.enum(['right', 'wrong', 'early']).nullable().default(null),
  /** Closed result in %, e.g. 12.4 or -6.8. */
  result: z.number().min(-100).max(10000).nullable().default(null),
  lesson: z.string().max(2000).default(''),
  events: z
    .array(z.object({ date: z.iso.date(), text: z.string().trim().min(1).max(300) }))
    .max(100)
    .default([]),
})
export const settingsSchema = z.object({
  name: z.string().trim().min(1).max(80),
  style: z.enum(['short', 'medium', 'long']),
  capital: z.number().finite().nonnegative().max(1e15),
})

/* ---- Bộ lọc · So sánh ----
   Cảnh báo, kênh thông báo và Agents live in app.alert_rules / notify_* / agents (0004,
   docs/12 Q3) because the alerter and the agents worker must query them; legacy blobs that
   still carry `alerts`, `notify`, `agents`, `agentRuns` are migrated once on read
   (server/workspace.ts) and the keys are stripped here. */
const id = z.string().min(1).max(100)
const stamp = z.iso.datetime({ offset: true })
export const CHANNELS = ['Email', 'Telegram', 'Push', 'Zalo', 'Webhook'] as const
export const channelSchema = z.enum(CHANNELS)
export type Channel = z.infer<typeof channelSchema>
export const screenSchema = z.object({
  id,
  name: z.string().trim().min(1, 'Nhập tên bộ lọc.').max(80),
  /** Criterion key → threshold (1 for on/off criteria). */
  criteria: z.record(z.string().max(20), z.number().finite()),
  notify: z.boolean(),
  createdAt: stamp,
})
export const ALERT_KIND_KEYS = [
  'above',
  'below',
  'vol',
  'score',
  'phase',
  'news',
  'verdict',
] as const
export type AlertKind = (typeof ALERT_KIND_KEYS)[number]
export const NOTIFY_EVENTS = ['brief', 'alert', 'agent', 'phase', 'regime', 'journal'] as const
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number]
export const AGENT_TEMPLATES = ['fin', 'peer', 'news', 'thesis', 'flow', 'brief', 'factor'] as const
export type AgentTplId = (typeof AGENT_TEMPLATES)[number]
export const comparisonSchema = z.object({
  id,
  name: z.string().trim().min(1).max(80),
  symbols: z.array(symbol).min(2).max(4),
  createdAt: stamp,
})

export const workspaceSchema = z
  .object({
    // Hard ceiling; the tier limit (entitlements watchlist.max_symbols) is checked on the server.
    watchlist: z.array(watchSchema).max(500),
    trades: z.array(tradeSchema).max(10000),
    journal: z.array(noteSchema).max(1000),
    settings: settingsSchema,
    screens: z.array(screenSchema).max(50).default([]),
    comparisons: z.array(comparisonSchema).max(20).default([]),
  })
  .superRefine((w, ctx) => {
    for (const [key, values] of [
      ['watchlist', w.watchlist.map((x) => x.symbol)],
      ['trades', w.trades.map((x) => x.id)],
      ['journal', w.journal.map((x) => x.id)],
      ['screens', w.screens.map((x) => x.id)],
      ['comparisons', w.comparisons.map((x) => x.id)],
    ] as const)
      if (new Set(values).size !== values.length)
        ctx.addIssue({ code: 'custom', path: [key], message: 'Dữ liệu bị trùng.' })
    try {
      calculatePortfolio(w.trades)
    } catch (e) {
      ctx.addIssue({ code: 'custom', path: ['trades'], message: (e as Error).message })
    }
  })
export type Workspace = z.infer<typeof workspaceSchema>
export type Trade = z.infer<typeof tradeSchema>
export type JournalNote = z.infer<typeof noteSchema>
export type WatchItem = z.infer<typeof watchSchema>
export type SavedScreen = z.infer<typeof screenSchema>
export type SavedComparison = z.infer<typeof comparisonSchema>
export function emptyWorkspace(name = 'Nhà đầu tư'): Workspace {
  return {
    watchlist: [],
    trades: [],
    journal: [],
    settings: { name, style: 'medium', capital: 0 },
    screens: [],
    comparisons: [],
  }
}
export function demoWorkspace(): Workspace {
  return workspaceSchema.parse(structuredClone(demo))
}
/** All symbols a workspace refers to (the server checks them against mkt.symbols). */
export function workspaceSymbols(w: Workspace) {
  return [
    ...new Set([
      ...w.watchlist.map((x) => x.symbol),
      ...w.trades.map((x) => x.symbol),
      ...w.journal.map((x) => x.symbol).filter(Boolean),
      ...w.comparisons.flatMap((x) => x.symbols),
    ]),
  ]
}
/**
 * Replays the trade log. Positions are valued at `prices` (nghìn ₫); a position without a
 * price is carried at cost and listed in `unpriced`, never valued at an invented price.
 */
export function calculatePortfolio(trades: Trade[], prices: Map<string, number> = new Map()) {
  const holdings = new Map<string, { symbol: string; quantity: number; cost: number }>()
  let realized = 0
  for (const trade of [...trades].sort((a, b) => a.date.localeCompare(b.date))) {
    const h = holdings.get(trade.symbol) || { symbol: trade.symbol, quantity: 0, cost: 0 }
    const amount = Math.round(trade.quantity * trade.price * 1000)
    if (trade.side === 'buy') {
      h.quantity += trade.quantity
      h.cost += amount + trade.fees
    } else {
      if (trade.quantity > h.quantity)
        throw new Error(`Không đủ cổ phiếu ${trade.symbol} để bán ngày ${trade.date}.`)
      const cost = Math.round((h.cost / h.quantity) * trade.quantity)
      realized += amount - trade.fees - cost
      h.quantity -= trade.quantity
      h.cost -= cost
    }
    holdings.set(h.symbol, h)
  }
  const unpriced: string[] = []
  const positions = [...holdings.values()]
    .filter((h) => h.quantity > 0)
    .map((h) => {
      const price = prices.get(h.symbol) ?? null
      if (price == null) unpriced.push(h.symbol)
      const value = price == null ? h.cost : Math.round(h.quantity * price * 1000)
      return { ...h, price, value, average: h.cost / h.quantity / 1000, profit: value - h.cost }
    })
    .sort((a, b) => b.value - a.value)
  const value = positions.reduce((v, p) => v + p.value, 0),
    cost = positions.reduce((v, p) => v + p.cost, 0)
  return {
    positions,
    unpriced: unpriced.sort(),
    value,
    cost,
    profit: value - cost,
    realized,
    returnPercent: cost ? ((value - cost) / cost) * 100 : 0,
  }
}
