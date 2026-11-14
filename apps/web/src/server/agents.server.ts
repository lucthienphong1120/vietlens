/**
 * Agents on app.agents / app.agent_runs (0004). Each run asks the Hỏi AI rule engine a
 * template question over real data and stores the AiResponse. Scheduling: server/schedule.ts;
 * the worker loop: server/agents-worker.server.ts. Limit: entitlements agents.max.
 */
import { z } from 'zod'
import { aiRespond, type AiResponse } from '../features/ai/engine'
import { TIERS, type Tier } from '../lib/domain'
import { translate, type Lang } from '../lib/i18n'
import {
  AGENT_TEMPLATES,
  CHANNELS,
  SYMBOL_RE,
  type AgentTplId,
  type Channel,
} from '../lib/workspace'
import { isAdmin } from './admins'
import { AI_METRIC, aiContext } from './ai.server'
import { take } from './usage.server'
import { LIMITS } from './limits.server'
import type { MarketReader } from './market-reader.server'
import { getPool, withOwnerLock } from './pg.server'
import { nextRun, SCHEDULE_RE } from './schedule'
import { UserError } from './workspace'

export { nextRun } from './schedule'

export interface Who {
  id: string
  tier: Tier
}
export interface AgentView {
  id: string
  template: AgentTplId
  name: string
  goal: string
  tickers: string[]
  channels: Channel[]
  schedule: string
  enabled: boolean
  nextRunAt: string | null
  createdAt: string
}
export interface AgentRunView {
  id: number
  agentId: string
  startedAt: string
  finishedAt: string | null
  status: 'running' | 'ok' | 'failed'
  result: AiResponse | null
  error: string | null
}

export const agentInputSchema = z.object({
  template: z.enum(AGENT_TEMPLATES),
  name: z.string().trim().min(1, 'Nhập tên agent.').max(80),
  goal: z.string().max(1000).default(''),
  tickers: z.array(z.string().regex(SYMBOL_RE)).max(30),
  schedule: z.string().regex(SCHEDULE_RE, 'Lịch chạy không hợp lệ.'),
  channels: z.array(z.enum(CHANNELS)).max(CHANNELS.length).default([]),
})
export type AgentInput = z.input<typeof agentInputSchema>

type AgentRow = {
  id: string
  owner_id: string
  template: AgentTplId
  name: string
  config: { goal?: string; tickers?: string[]; channels?: string[] }
  schedule: string
  enabled: boolean
  next_run_at: Date | null
  created_at: Date
}
const fromKey = (c: string) => (CHANNELS.find((x) => x.toLowerCase() === c) ?? 'Email') as Channel
const view = (r: AgentRow): AgentView => ({
  id: r.id,
  template: r.template,
  name: r.name,
  goal: r.config.goal ?? '',
  tickers: r.config.tickers ?? [],
  channels: (r.config.channels ?? []).map(fromKey),
  schedule: r.schedule,
  enabled: r.enabled,
  nextRunAt: r.next_run_at?.toISOString() ?? null,
  createdAt: r.created_at.toISOString(),
})

async function checkTickers(tickers: string[], lang: Lang) {
  if (!tickers.length) return
  const { rows } = await getPool().query<{ symbol: string }>(
    'SELECT symbol FROM mkt.symbols WHERE symbol = ANY($1)',
    [tickers],
  )
  const known = new Set(rows.map((r) => r.symbol))
  const unknown = tickers.filter((t) => !known.has(t))
  if (unknown.length)
    throw new UserError(
      translate(lang, 'Mã không có trong dữ liệu: {list}.').replace('{list}', unknown.join(', ')),
    )
}

export async function listAgents(who: Who): Promise<AgentView[]> {
  const { rows } = await getPool().query<AgentRow>(
    'SELECT * FROM app.agents WHERE owner_id=$1 ORDER BY created_at, id',
    [who.id],
  )
  return rows.map(view)
}

export async function createAgent(
  who: Who,
  raw: AgentInput,
  lang: Lang = 'vi',
): Promise<AgentView> {
  const a = agentInputSchema.parse(raw)
  const tickers = [...new Set(a.tickers)]
  await checkTickers(tickers, lang)
  const max = LIMITS[who.tier].agents
  const { rows } = await withOwnerLock(who.id, (client) =>
    client.query<AgentRow>(
      `INSERT INTO app.agents(id,owner_id,template,name,config,schedule,next_run_at)
     SELECT $1,$2,$3,$4,$5,$6,$7 WHERE (SELECT count(*) FROM app.agents WHERE owner_id=$2) < $8
     RETURNING *`,
      [
        crypto.randomUUID(),
        who.id,
        a.template,
        a.name,
        JSON.stringify({ goal: a.goal, tickers, channels: a.channels.map((c) => c.toLowerCase()) }),
        a.schedule,
        nextRun(a.schedule, new Date()),
        Number.isFinite(max) ? max : 1e9,
      ],
    ),
  )
  if (!rows[0])
    throw new UserError(
      translate(lang, 'Gói {plan} tạo được tối đa {n} agent.')
        .replace('{plan}', TIERS[who.tier].name)
        .replace('{n}', String(max)),
    )
  return view(rows[0])
}

export async function updateAgent(who: Who, id: string, patch: { enabled?: boolean }) {
  const { rows } = await getPool().query<AgentRow>(
    `UPDATE app.agents SET enabled=COALESCE($3,enabled),
       next_run_at=CASE WHEN COALESCE($3,enabled) AND next_run_at IS NULL THEN $4 ELSE next_run_at END
     WHERE id=$1 AND owner_id=$2 RETURNING *`,
    [id, who.id, patch.enabled ?? null, null],
  )
  if (!rows[0]) throw new UserError('Không tìm thấy agent.')
  const r = rows[0]
  if (r.enabled && !r.next_run_at) {
    const next = nextRun(r.schedule, new Date())
    if (next) await getPool().query('UPDATE app.agents SET next_run_at=$2 WHERE id=$1', [id, next])
    r.next_run_at = next
  }
  return view(r)
}

export async function deleteAgent(who: Who, id: string) {
  const { rowCount } = await getPool().query('DELETE FROM app.agents WHERE id=$1 AND owner_id=$2', [
    id,
    who.id,
  ])
  if (!rowCount) throw new UserError('Không tìm thấy agent.')
}

export async function listRuns(who: Who, agentId?: string, limit = 50): Promise<AgentRunView[]> {
  const { rows } = await getPool().query(
    `SELECT * FROM app.agent_runs WHERE owner_id=$1 AND ($2::text IS NULL OR agent_id=$2)
     ORDER BY started_at DESC, id DESC LIMIT $3`,
    [who.id, agentId ?? null, limit],
  )
  return rows.map((r) => ({
    id: Number(r.id),
    agentId: r.agent_id,
    startedAt: r.started_at.toISOString(),
    finishedAt: r.finished_at?.toISOString() ?? null,
    status: r.status,
    result: r.result,
    error: r.error,
  }))
}

/** The question each template asks the engine. */
export function templateQuestion(template: AgentTplId, tickers: string[]) {
  const [a, b] = tickers
  switch (template) {
    case 'fin':
      return `Chỉ số tài chính của ${a}`
    case 'peer':
      return b ? `So sánh ${tickers.slice(0, 4).join(', ')}` : `So sánh ${a}`
    case 'thesis':
    case 'news':
    case 'flow':
      return `Phân tích ${a}`
    case 'brief':
      return tickers.length ? `Phân tích ${a}` : 'Thị trường hôm nay'
    case 'factor':
      return 'Kết quả kiểm định nhân tố hôm nay'
  }
}

/**
 * Tier for a scheduled run, mirroring currentTier() without a request: admins are Max,
 * everyone else Free. TODO(R4): read app.subscriptions when billing lands.
 */
async function ownerTier(ownerId: string): Promise<Tier> {
  const { rows } = await getPool().query<{
    email: string
    email_verified: boolean
    role: string | null
  }>('SELECT email, email_verified, role FROM app.users WHERE id=$1', [ownerId])
  const u = rows[0]
  return u && isAdmin({ email: u.email, emailVerified: u.email_verified, role: u.role })
    ? 'max'
    : 'free'
}

/**
 * Runs one agent now and stores the run; a run whose tickers have no data is `failed`.
 * `lang` is the language of the stored answer and error: the caller's for "Chạy ngay",
 * Vietnamese for scheduled runs (no request, so no language to read).
 */
export async function runAgent(
  a: AgentRow,
  reader: MarketReader,
  now = new Date(),
  tier?: Tier,
  lang: Lang = 'vi',
) {
  const pool = getPool()
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO app.agent_runs(agent_id,owner_id,started_at,status) VALUES($1,$2,$3,'running') RETURNING id",
    [a.id, a.owner_id, now],
  )
  const runId = rows[0].id
  let status: 'ok' | 'failed' = 'ok',
    result: AiResponse | null = null,
    error: string | null = null
  try {
    const tickers = a.config.tickers ?? []
    const q = templateQuestion(a.template, tickers)
    tier ??= await ownerTier(a.owner_id)
    const ctx = await aiContext(q, tier, reader)
    const empty = tickers.filter((t) => !ctx.bySymbol.has(t))
    if (tickers.length && empty.length === tickers.length)
      throw new UserError(
        translate(lang, 'Chưa có dữ liệu cho {list}.').replace('{list}', empty.join(', ')),
      )
    if (a.template === 'factor') {
      if (!ctx.factors) throw new UserError(translate(lang, 'Chưa có dữ liệu kiểm định nhân tố.'))
    } else if (!tickers.length && !ctx.rows.length && !ctx.sectors.length)
      throw new UserError(translate(lang, 'Chưa có dữ liệu thị trường.'))
    result = aiRespond(q, tier, 'fast', ctx, lang)
  } catch (e) {
    status = 'failed'
    error = e instanceof UserError ? e.message : translate(lang, 'Lượt chạy lỗi.')
    if (!(e instanceof UserError)) console.error('agent run failed', a.id, e)
  }
  await pool.query(
    'UPDATE app.agent_runs SET finished_at=now(), status=$2, result=$3, error=$4 WHERE id=$1',
    [runId, status, result && JSON.stringify(result), error],
  )
  return { id: Number(runId), status, error }
}

/** Runs one agent on demand for its owner ("Chạy ngay"). */
export async function runNow(who: Who, id: string, reader: MarketReader, lang: Lang = 'vi') {
  const { rows } = await getPool().query<AgentRow>(
    'SELECT * FROM app.agents WHERE id=$1 AND owner_id=$2',
    [id, who.id],
  )
  if (!rows[0]) throw new UserError(translate(lang, 'Không tìm thấy agent.'))
  // An on-demand run is a Hỏi AI answer: same tier shape and the same daily quota.
  const limit = LIMITS[who.tier].aiPerDay
  if (!(await take(who.id, AI_METRIC, limit)).ok)
    throw new UserError(
      translate(lang, 'Gói Free có {n} câu hỏi mỗi ngày. Bạn đã dùng hết hôm nay.').replace(
        '{n}',
        String(limit),
      ),
    )
  return runAgent(rows[0], reader, new Date(), who.tier, lang)
}

/** Worker tick: runs every enabled agent whose next_run_at is due, then reschedules it. */
export async function runDue(reader: MarketReader, now = new Date()) {
  const pool = getPool()
  // Claim due agents atomically so two web instances never run the same one. The claim is a
  // 10-minute lease, so an agent whose run (or this process) dies is retried, never dropped.
  const { rows } = await pool.query<AgentRow>(
    `UPDATE app.agents SET next_run_at = $1::timestamptz + interval '10 minutes'
      WHERE id IN (SELECT id FROM app.agents WHERE enabled AND next_run_at <= $1
                   ORDER BY next_run_at LIMIT 20 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
    [now],
  )
  for (const a of rows) {
    try {
      await runAgent(a, reader, now)
    } catch (error) {
      console.error('agent run could not be recorded', a.id, error)
    }
    try {
      await pool.query('UPDATE app.agents SET next_run_at=$2 WHERE id=$1', [
        a.id,
        nextRun(a.schedule, new Date(Math.max(now.getTime(), Date.now()))),
      ])
    } catch (error) {
      console.error('agent reschedule failed; the lease retries it', a.id, error)
    }
  }
  // Event-driven agents: run when news / a financial statement for one of their tickers
  // arrived after their last run.
  const events = await pool.query<AgentRow>(
    `SELECT a.* FROM app.agents a
      CROSS JOIN LATERAL (SELECT COALESCE(max(started_at), a.created_at) AS last
                            FROM app.agent_runs r WHERE r.agent_id = a.id) l
      WHERE a.enabled AND (
        (a.schedule = 'on:news' AND EXISTS (
           SELECT 1 FROM mkt.news n JOIN mkt.news_symbols s ON s.news_id = n.id
            WHERE s.symbol IN (SELECT jsonb_array_elements_text(a.config->'tickers'))
              AND n.published_at > l.last AND n.published_at <= $1))
        OR (a.schedule = 'on:financials' AND EXISTS (
           SELECT 1 FROM mkt.financial_statements f
            WHERE f.symbol IN (SELECT jsonb_array_elements_text(a.config->'tickers'))
              AND f.published_at > l.last::date)))
      LIMIT 20`,
    [now],
  )
  for (const a of events.rows)
    await runAgent(a, reader, now).catch((error: unknown) =>
      console.error('event agent run could not be recorded', a.id, error),
    )
  return rows.length + events.rows.length
}
