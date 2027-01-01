/**
 * Cảnh báo on app.alert_rules / alert_deliveries / notify_* (0004). The caller (`who`) always
 * comes from the session in features/alerts/api.ts, never from the client. Limits follow
 * entitlements (alerts.max, alerts.channels). cmd/alerter evaluates the rules and writes deliveries.
 */
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { TIERS, type Tier } from '../lib/domain'
import { ALERT_KIND_KEYS, CHANNELS, NOTIFY_EVENTS, type Channel } from '../lib/workspace'
import {
  NO_VALUE,
  WATCHLIST,
  type AlertRuleInput,
  type AlertRuleView,
  type DeliveryView,
  type NotifySettings,
  type NotifyView,
} from '../features/alerts/meta'
import { LIMITS, type AlertChannelKey } from './limits.server'
import { getPool, withOwnerLock } from './pg.server'
import { UserError } from './workspace'

export interface Who {
  id: string
  tier: Tier
}

const toKey = (c: Channel) => c.toLowerCase() as AlertChannelKey
const fromKey = (c: string) => (CHANNELS.find((x) => x.toLowerCase() === c) ?? 'Email') as Channel

function checkChannels(who: Who, channels: Channel[]) {
  const allowed = LIMITS[who.tier].alertChannels
  const bad = channels.filter((c) => !allowed.includes(toKey(c)))
  if (bad.length)
    throw new UserError(`Gói ${TIERS[who.tier].name} không có kênh ${bad.join(', ')}.`)
}

export const ruleInputSchema = z.object({
  kind: z.enum(ALERT_KIND_KEYS),
  target: z.string().trim().min(1).max(40),
  value: z.number().finite().positive().max(1e7).nullable(),
  note: z.string().max(500).default(''),
  channels: z.array(z.enum(CHANNELS)).min(1, 'Chọn ít nhất một kênh nhận.').max(CHANNELS.length),
  once: z.boolean(),
})

async function checkTarget(who: Who, kind: AlertRuleInput['kind'], target: string) {
  if (kind === 'verdict' && target === WATCHLIST) {
    const { rowCount } = await getPool().query(
      'SELECT 1 FROM app.watchlist_items WHERE owner_id=$1 LIMIT 1',
      [who.id],
    )
    if (!rowCount) throw new UserError('Watchlist đang trống. Thêm mã vào watchlist trước.')
    return
  }
  const sql =
    kind === 'phase'
      ? 'SELECT 1 FROM mkt.sectors WHERE slug=$1'
      : 'SELECT 1 FROM mkt.symbols WHERE symbol=$1'
  const { rowCount } = await getPool().query(sql, [target])
  if (!rowCount)
    throw new UserError(
      kind === 'phase'
        ? `Ngành không có trong dữ liệu: ${target}.`
        : `Mã không có trong dữ liệu: ${target}.`,
    )
}

type RuleRow = {
  id: string
  kind: AlertRuleView['kind']
  target: string
  value: string | null
  note: string
  channels: string[]
  enabled: boolean
  once: boolean
  fired: boolean
  fired_at: Date | null
  created_at: Date
}
const view = (r: RuleRow): AlertRuleView => ({
  id: r.id,
  kind: r.kind,
  target: r.target,
  value: r.value == null ? null : Number(r.value),
  note: r.note,
  channels: r.channels.map(fromKey),
  enabled: r.enabled,
  once: r.once,
  fired: r.fired,
  firedAt: r.fired_at?.toISOString() ?? null,
  createdAt: r.created_at.toISOString(),
})

export async function listRules(who: Who): Promise<AlertRuleView[]> {
  const { rows } = await getPool().query<RuleRow>(
    'SELECT * FROM app.alert_rules WHERE owner_id=$1 ORDER BY created_at, id',
    [who.id],
  )
  return rows.map(view)
}

export async function createRule(who: Who, raw: AlertRuleInput): Promise<AlertRuleView> {
  const input = ruleInputSchema.parse(raw)
  const target = input.kind === 'phase' ? input.target : input.target.toUpperCase()
  if (!NO_VALUE.has(input.kind) && input.value == null)
    throw new UserError('Nhập ngưỡng lớn hơn 0.')
  checkChannels(who, input.channels)
  await checkTarget(who, input.kind, target)
  const max = LIMITS[who.tier].alerts
  const { rows } = await withOwnerLock(who.id, (client) =>
    client.query<RuleRow>(
      `INSERT INTO app.alert_rules(id,owner_id,kind,target,value,note,channels,once)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8
      WHERE (SELECT count(*) FROM app.alert_rules WHERE owner_id=$2 AND enabled) < $9
     RETURNING *`,
      [
        crypto.randomUUID(),
        who.id,
        input.kind,
        target,
        NO_VALUE.has(input.kind) ? null : input.value,
        input.note,
        input.channels.map(toKey),
        input.once,
        Number.isFinite(max) ? max : 1e9,
      ],
    ),
  )
  if (!rows[0]) throw new UserError(`Gói ${TIERS[who.tier].name} đặt được tối đa ${max} cảnh báo.`)
  return view(rows[0])
}

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  once: z.boolean().optional(),
  value: z.number().finite().positive().max(1e7).optional(),
  note: z.string().max(500).optional(),
  channels: z.array(z.enum(CHANNELS)).min(1).max(CHANNELS.length).optional(),
})
export type RulePatch = z.infer<typeof patchSchema>

export async function updateRule(who: Who, id: string, raw: RulePatch): Promise<AlertRuleView> {
  const p = patchSchema.parse(raw)
  if (p.channels) checkChannels(who, p.channels)
  // Re-enabling or changing the threshold re-arms a rule that already fired.
  const rearm = p.enabled === true || p.value !== undefined
  const max = LIMITS[who.tier].alerts
  const result = await withOwnerLock(who.id, async (client) => {
    const { rows: current } = await client.query<{ enabled: boolean }>(
      'SELECT enabled FROM app.alert_rules WHERE id=$1 AND owner_id=$2 FOR UPDATE',
      [id, who.id],
    )
    if (!current[0]) return { missing: true as const }
    if (p.enabled === true && !current[0].enabled) {
      const { rows } = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM app.alert_rules WHERE owner_id=$1 AND enabled',
        [who.id],
      )
      if (Number(rows[0].count) >= max) return { quota: true as const }
    }
    const { rows } = await client.query<RuleRow>(
      `UPDATE app.alert_rules SET
       enabled=COALESCE($3,enabled), once=COALESCE($4,once), value=COALESCE($5,value),
       note=COALESCE($6,note), channels=COALESCE($7,channels),
       fired=CASE WHEN $8 THEN false ELSE fired END, updated_at=now()
     WHERE id=$1 AND owner_id=$2 RETURNING *`,
      [
        id,
        who.id,
        p.enabled ?? null,
        p.once ?? null,
        p.value ?? null,
        p.note ?? null,
        p.channels?.map(toKey) ?? null,
        rearm,
      ],
    )
    return { row: rows[0] }
  })
  if ('quota' in result)
    throw new UserError(`Gói ${TIERS[who.tier].name} đặt được tối đa ${max} cảnh báo.`)
  if ('missing' in result || !result.row) throw new UserError('Không tìm thấy cảnh báo.')
  return view(result.row)
}

export async function deleteRule(who: Who, id: string) {
  const { rowCount } = await getPool().query(
    'DELETE FROM app.alert_rules WHERE id=$1 AND owner_id=$2',
    [id, who.id],
  )
  if (!rowCount) throw new UserError('Không tìm thấy cảnh báo.')
}

type DeliveryRow = {
  id: string
  rule_id: string | null
  ts: Date
  channel: DeliveryView['channel']
  status: DeliveryView['status']
  title: string
  body: string
  error: string | null
  read_at: Date | null
}
const delivery = (r: DeliveryRow): DeliveryView => ({
  id: Number(r.id),
  ruleId: r.rule_id,
  ts: r.ts.toISOString(),
  channel: r.channel,
  status: r.status,
  title: r.title,
  body: r.body,
  error: r.error,
  read: !!r.read_at,
})

export async function listDeliveries(
  who: Who,
  { limit = 50, channel }: { limit?: number; channel?: string } = {},
): Promise<DeliveryView[]> {
  const { rows } = await getPool().query<DeliveryRow>(
    `SELECT * FROM app.alert_deliveries WHERE owner_id=$1 AND ($2::text IS NULL OR channel=$2)
     ORDER BY ts DESC, id DESC LIMIT $3`,
    [who.id, channel ?? null, Math.min(Math.max(limit, 1), 200)],
  )
  return rows.map(delivery)
}

/** Topbar bell: latest in-app deliveries and the unread count. */
export async function inbox(who: Who) {
  const [items, unread] = await Promise.all([
    listDeliveries(who, { limit: 20, channel: 'inapp' }),
    getPool().query<{ n: number }>(
      "SELECT count(*)::int AS n FROM app.alert_deliveries WHERE owner_id=$1 AND channel='inapp' AND read_at IS NULL",
      [who.id],
    ),
  ])
  return { items, unread: unread.rows[0].n }
}

export async function markRead(who: Who, ids?: number[]) {
  await getPool().query(
    `UPDATE app.alert_deliveries SET read_at=now()
      WHERE owner_id=$1 AND read_at IS NULL AND ($2::bigint[] IS NULL OR id = ANY($2))`,
    [who.id, ids ?? null],
  )
}

const hhmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ không hợp lệ.')
  .nullable()
export const notifySchema = z.object({
  quietFrom: hhmm,
  quietTo: hhmm,
  routes: z.partialRecord(z.enum(NOTIFY_EVENTS), z.array(z.enum(CHANNELS)).max(CHANNELS.length)),
})

export async function getNotify(who: Who & { email?: string }): Promise<NotifyView> {
  const [prefs, linked] = await Promise.all([
    getPool().query<{
      quiet_from: string | null
      quiet_to: string | null
      routes: Record<string, string[]>
    }>('SELECT quiet_from, quiet_to, routes FROM app.notify_prefs WHERE owner_id=$1', [who.id]),
    getPool().query<{ channel: string; verified: boolean }>(
      "SELECT channel, verified FROM app.notify_channels WHERE owner_id=$1 AND channel <> 'email'",
      [who.id],
    ),
  ])
  const p = prefs.rows[0]
  return {
    quietFrom: p?.quiet_from ?? null,
    quietTo: p?.quiet_to ?? null,
    routes: Object.fromEntries(
      Object.entries(p?.routes ?? {}).map(([k, v]) => [k, v.map(fromKey)]),
    ) as NotifyView['routes'],
    linked: linked.rows.map((r) => ({ channel: fromKey(r.channel), verified: r.verified })),
    email: who.email ?? '',
    telegramBot: telegramBot(),
  }
}

/** TELEGRAM_BOT_USERNAME without the @; the bot token itself lives only in the alerter. */
export function telegramBot(): string | null {
  const name = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '')
  return name && /^\w{5,32}$/.test(name) ? name : null
}

/**
 * Starts Telegram linking: stores a one-time code (valid 30 minutes, checked by cmd/alerter)
 * and returns the t.me deep link that sends "/start <code>" to the bot. Linking again
 * replaces the previous chat.
 */
export async function startTelegramLink(who: Who): Promise<{ url: string }> {
  checkChannels(who, ['Telegram'])
  const bot = telegramBot()
  if (!bot) throw new UserError('Máy chủ chưa cấu hình bot Telegram.')
  const code = randomBytes(18).toString('base64url')
  await getPool().query(
    `INSERT INTO app.notify_channels(owner_id, channel, target, secret, verified, created_at)
     VALUES ($1, 'telegram', '', $2, FALSE, now())
     ON CONFLICT (owner_id, channel) DO UPDATE
       SET target = '', secret = EXCLUDED.secret, verified = FALSE, created_at = now()`,
    [who.id, code],
  )
  return { url: `https://t.me/${bot}?start=${code}` }
}

export async function unlinkTelegram(who: Who) {
  await getPool().query(
    "DELETE FROM app.notify_channels WHERE owner_id=$1 AND channel='telegram'",
    [who.id],
  )
}

export async function saveNotify(who: Who, raw: NotifySettings) {
  const s = notifySchema.parse(raw)
  if ((s.quietFrom == null) !== (s.quietTo == null))
    throw new UserError('Nhập đủ giờ bắt đầu và kết thúc.')
  for (const chs of Object.values(s.routes)) checkChannels(who, chs ?? [])
  const routes = Object.fromEntries(
    Object.entries(s.routes).map(([k, v]) => [k, (v ?? []).map(toKey)]),
  )
  await getPool().query(
    `INSERT INTO app.notify_prefs(owner_id,quiet_from,quiet_to,routes,updated_at) VALUES($1,$2,$3,$4,now())
     ON CONFLICT (owner_id) DO UPDATE SET quiet_from=EXCLUDED.quiet_from, quiet_to=EXCLUDED.quiet_to,
       routes=EXCLUDED.routes, updated_at=now()`,
    [who.id, s.quietFrom, s.quietTo, JSON.stringify(routes)],
  )
}

/** Cài đặt → Xuất dữ liệu: everything F keeps outside the workspace blob. */
export async function exportAppData(who: Who) {
  const q = (sql: string) =>
    getPool()
      .query(sql, [who.id])
      .then((r) => r.rows)
  const [rules, deliveries, channels, prefs, agents, runs] = await Promise.all([
    listRules(who),
    listDeliveries(who, { limit: 200 }),
    q('SELECT channel, verified, created_at FROM app.notify_channels WHERE owner_id=$1'),
    q('SELECT quiet_from, quiet_to, routes, updated_at FROM app.notify_prefs WHERE owner_id=$1'),
    q(
      'SELECT id, template, name, config, schedule, enabled, next_run_at, created_at FROM app.agents WHERE owner_id=$1',
    ),
    q(
      'SELECT agent_id, started_at, finished_at, status, result, error FROM app.agent_runs WHERE owner_id=$1 ORDER BY started_at DESC LIMIT 200',
    ),
  ])
  return {
    alertRules: rules,
    alertDeliveries: deliveries,
    notifyChannels: channels,
    notifyPrefs: prefs[0] ?? null,
    agents,
    agentRuns: runs,
  }
}
