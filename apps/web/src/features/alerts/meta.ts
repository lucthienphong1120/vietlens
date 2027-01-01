/**
 * Alert metadata and wire types shared by the Cảnh báo page, the Topbar bell and the server
 * (server/alerts.server.ts). Rules live in app.alert_rules, deliveries in app.alert_deliveries.
 */
import type { Tier } from '../../lib/domain'
import type { AlertKind, Channel, NotifyEvent } from '../../lib/workspace'

export type { AlertKind, Channel } from '../../lib/workspace'

export const ALERT_KINDS: Record<
  AlertKind,
  { l: string; target: 'stock' | 'sector'; unit: string }
> = {
  above: { l: 'Giá vượt lên', target: 'stock', unit: '' },
  below: { l: 'Giá thủng xuống', target: 'stock', unit: '' },
  vol: { l: 'Khối lượng đột biến', target: 'stock', unit: '× TB20' },
  score: { l: 'Điểm hội tụ vượt', target: 'stock', unit: '/100' },
  phase: { l: 'Ngành chuyển pha', target: 'sector', unit: '' },
  news: { l: 'Tin tác động cao', target: 'stock', unit: '' },
  verdict: { l: 'Đổi kết luận', target: 'stock', unit: '' },
}

/** Target of a `verdict` rule that covers the owner's whole watchlist (Watchlist in the alerter). */
export const WATCHLIST = 'WATCHLIST'

/** Kinds without a threshold: value is null. */
export const NO_VALUE: ReadonlySet<AlertKind> = new Set(['phase', 'news', 'verdict'])

export interface AlertRuleView {
  id: string
  kind: AlertKind
  /** Symbol, sector slug for `phase`, or WATCHLIST for `verdict`. */
  target: string
  /** nghìn ₫ for above/below, × TB20 for vol, score for score; null for NO_VALUE kinds. */
  value: number | null
  note: string
  channels: Channel[]
  enabled: boolean
  once: boolean
  fired: boolean
  firedAt: string | null
  createdAt: string
}
export interface AlertRuleInput {
  kind: AlertKind
  target: string
  value: number | null
  note: string
  channels: Channel[]
  once: boolean
}
export type DeliveryChannel = 'inapp' | 'email' | 'telegram' | 'push' | 'zalo' | 'webhook'
export interface DeliveryView {
  id: number
  ruleId: string | null
  ts: string
  channel: DeliveryChannel
  status: 'queued' | 'sent' | 'failed' | 'skipped'
  title: string
  body: string
  error: string | null
  read: boolean
}
export interface NotifySettings {
  /** 'HH:MM' Asia/Ho_Chi_Minh, both null = no quiet hours. */
  quietFrom: string | null
  quietTo: string | null
  routes: Partial<Record<NotifyEvent, Channel[]>>
}
export interface NotifyView extends NotifySettings {
  /** Linked channels besides the account email (targets never leave the server). */
  linked: { channel: Channel; verified: boolean }[]
  email: string
  /** Telegram bot username (without @) when the server has one configured, else null. */
  telegramBot: string | null
}

/** Lowest tier that unlocks each channel (entitlements alerts.channels). */
export const CH_TIER: Record<Channel, Tier> = {
  Email: 'free',
  Telegram: 'pro',
  Push: 'pro',
  Zalo: 'max',
  Webhook: 'max',
}
/** MVP delivers Email and in-app; the others are recorded as skipped (docs/13 §4 F). */
export const CH_DELIVERED = new Set<Channel>(['Email'])
export const channelLabel = (c: DeliveryChannel) =>
  c === 'inapp' ? 'Trong ứng dụng' : c.charAt(0).toUpperCase() + c.slice(1)
