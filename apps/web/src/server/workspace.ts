import type pg from 'pg'
import { z } from 'zod'
import { getPool } from './pg.server'
import { isAdmin } from './admins'
import { sessionUser } from './session.server'
import { LIMITS } from './limits.server'
import { marketReader } from './market-reader.server'
import { legacySchedule, nextRun } from './schedule'
import { TIERS } from '../lib/domain'
import { emptyWorkspace, workspaceSchema, workspaceSymbols, type Workspace } from '../lib/workspace'

const CONFLICT = 'Dữ liệu đã thay đổi ở phiên khác. Tải lại trang trước khi lưu.'

/** A message meant for the user (limits, unknown symbols); passed through as-is. */
export class UserError extends Error {}

// Server-side detail goes to the log; the client only ever sees a generic Vietnamese message.
function generic(what: string, message: string, error: unknown) {
  console.error(what, error)
  return new Error(message)
}

/* ---- One-time migration of blob keys that moved to app tables (0004, docs/12 Q3) ---- */
const lower = (chs: unknown) =>
  Array.isArray(chs) ? chs.filter((c) => typeof c === 'string').map((c) => c.toLowerCase()) : []
const legacySchema = z
  .object({
    alerts: z
      .array(
        z.looseObject({
          id: z.string(),
          kind: z.enum(['above', 'below', 'vol', 'score', 'phase', 'news']),
          target: z.string(),
          value: z.union([z.string(), z.number()]).optional(),
          channels: z.array(z.string()).default(['Email']),
          on: z.boolean().default(true),
          once: z.boolean().default(true),
          fired: z.number().default(0),
          createdAt: z.string().optional(),
        }),
      )
      .optional(),
    notify: z
      .looseObject({
        quietHours: z.boolean().default(false),
        events: z.record(z.string(), z.array(z.string())).default({}),
      })
      .optional(),
    agents: z
      .array(
        z.looseObject({
          id: z.string(),
          tpl: z.enum(['fin', 'peer', 'news', 'thesis', 'flow', 'brief', 'factor']),
          name: z.string(),
          goal: z.string().default(''),
          tickers: z.array(z.string()).default([]),
          when: z.string().default(''),
          channels: z.array(z.string()).default([]),
          on: z.boolean().default(true),
        }),
      )
      .optional(),
    agentRuns: z
      .array(
        z.looseObject({
          agent: z.string(),
          status: z.string().default('ok'),
          out: z.string().default(''),
        }),
      )
      .optional(),
  })
  .loose()
const LEGACY_KEYS = ['alerts', 'notify', 'agents', 'agentRuns'] as const
const hasLegacy = (raw: unknown) =>
  !!raw && typeof raw === 'object' && LEGACY_KEYS.some((k) => k in (raw as object))

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

async function insertWithId(client: pg.PoolClient, id: string, sql: string, params: unknown[]) {
  // Legacy ids were only unique per workspace; on a clash with another user's row take a new one.
  const r = await client.query(sql + ' ON CONFLICT (id) DO NOTHING', [id, ...params])
  if (r.rowCount) return id
  const fresh = `${id}-${crypto.randomUUID().slice(0, 8)}`
  await client.query(sql, [fresh, ...params])
  return fresh
}

async function migrateLegacy(client: pg.PoolClient, owner: string, raw: unknown) {
  const legacy = legacySchema.parse(raw)
  for (const a of legacy.alerts ?? [])
    await insertWithId(
      client,
      a.id,
      `INSERT INTO app.alert_rules(id,owner_id,kind,target,value,channels,enabled,once,fired,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10::timestamptz, now()))`,
      [
        owner,
        a.kind,
        a.target,
        a.kind === 'phase' ? null : num(a.value),
        lower(a.channels).length ? lower(a.channels) : ['email'],
        a.on,
        a.once,
        a.once && a.fired > 0,
        a.createdAt ?? null,
      ],
    )
  if (legacy.notify) {
    const routes = Object.fromEntries(
      Object.entries(legacy.notify.events).map(([k, v]) => [k, lower(v)]),
    )
    await client.query(
      `INSERT INTO app.notify_prefs(owner_id,quiet_from,quiet_to,routes) VALUES($1,$2,$3,$4)
       ON CONFLICT (owner_id) DO NOTHING`,
      [
        owner,
        legacy.notify.quietHours ? '22:00' : null,
        legacy.notify.quietHours ? '07:00' : null,
        JSON.stringify(routes),
      ],
    )
  }
  const agentIds = new Map<string, string>()
  for (const a of legacy.agents ?? []) {
    const schedule = legacySchedule(a.when)
    agentIds.set(
      a.id,
      await insertWithId(
        client,
        a.id,
        `INSERT INTO app.agents(id,owner_id,template,name,config,schedule,enabled,next_run_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          owner,
          a.tpl,
          a.name,
          JSON.stringify({ goal: a.goal, tickers: a.tickers, channels: lower(a.channels) }),
          schedule,
          a.on,
          nextRun(schedule, new Date()),
        ],
      ),
    )
  }
  for (const r of legacy.agentRuns ?? []) {
    const agent = agentIds.get(r.agent)
    if (!agent) continue
    await client.query(
      `INSERT INTO app.agent_runs(agent_id,owner_id,finished_at,status,result) VALUES($1,$2,now(),$3,$4)`,
      [
        agent,
        owner,
        r.status === 'fail' ? 'failed' : 'ok',
        JSON.stringify({
          intent: 'help',
          tickers: [],
          agents: [],
          steps: [],
          parts: [{ type: 'p', text: r.out }],
          sources: [],
          follow: [],
          data: { rows: [], fund: {} },
        }),
      ],
    )
  }
}

/** Moves legacy keys into app tables and rewrites the blob without them, in one transaction. */
async function migrateBlob(owner: string): Promise<{ revision: number; data: unknown } | null> {
  const client = await getPool().connect()
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      'SELECT revision,data FROM app.workspaces WHERE owner_id=$1 FOR UPDATE',
      [owner],
    )
    const row = rows[0] as { revision: number; data: unknown } | undefined
    if (!row || !hasLegacy(row.data)) {
      await client.query('COMMIT')
      return row ?? null
    }
    await migrateLegacy(client, owner, row.data)
    const data = workspaceSchema.parse(row.data)
    await client.query(
      'UPDATE app.workspaces SET data=$1,revision=revision+1,updated_at=now() WHERE owner_id=$2',
      [JSON.stringify(data), owner],
    )
    await client.query('COMMIT')
    return { revision: row.revision + 1, data }
  } catch (error) {
    await client.query('ROLLBACK').catch((e: unknown) => {
      broken = e instanceof Error ? e : new Error(String(e))
    })
    throw error
  } finally {
    client.release(broken)
  }
}

export async function readWorkspace() {
  const user = await sessionUser()
  if (!user) return null
  try {
    const { rows } = await getPool().query(
      'SELECT revision,data FROM app.workspaces WHERE owner_id=$1',
      [user.id],
    )
    let row = rows[0] as { revision: number; data: unknown } | undefined
    if (row && hasLegacy(row.data)) row = (await migrateBlob(user.id)) ?? undefined
    // The agents worker lives in this process; the first signed-in read starts it.
    void import('./agents-worker.server')
      .then((m) => m.ensureAgentsWorker())
      .catch((e: unknown) => console.error('agents worker failed to start', e))
    return {
      profile: { name: user.name, email: user.email, isAdmin: isAdmin(user) },
      revision: row?.revision || 0,
      data: row ? workspaceSchema.parse(row.data) : emptyWorkspace(user.name),
    }
  } catch (error) {
    throw generic('workspace read failed', 'Không thể tải dữ liệu.', error)
  }
}

async function checkAgainstMarket(data: Workspace) {
  const { currentTier } = await import('./tier.server')
  const { tier } = await currentTier()
  const max = LIMITS[tier].watchlist
  if (data.watchlist.length > max)
    throw new UserError(`Gói ${TIERS[tier].name} theo dõi tối đa ${max} mã.`)
  const symbols = workspaceSymbols(data)
  const known = await (await marketReader()).known(symbols)
  const unknown = symbols.filter((s) => !known.has(s))
  if (unknown.length) throw new UserError(`Mã không có trong dữ liệu: ${unknown.join(', ')}.`)
}

export async function writeWorkspace(data: Workspace, revision: number) {
  const user = await sessionUser()
  if (!user) throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
  try {
    data = workspaceSchema.parse(data)
  } catch (error) {
    throw generic('workspace write rejected', 'Dữ liệu không hợp lệ.', error)
  }
  try {
    await checkAgainstMarket(data)
  } catch (error) {
    if (error instanceof UserError) throw error
    throw generic('workspace symbol check failed', 'Không thể lưu dữ liệu.', error)
  }
  let client
  try {
    client = await getPool().connect()
  } catch (error) {
    throw generic('workspace write failed', 'Không thể lưu dữ liệu.', error)
  }
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    await client.query(
      'INSERT INTO app.workspaces(owner_id,data,revision) VALUES($1,$2,0) ON CONFLICT DO NOTHING',
      [user.id, JSON.stringify(emptyWorkspace(user.name))],
    )
    const result = await client.query(
      'UPDATE app.workspaces SET data=$1,revision=revision+1,updated_at=now() WHERE owner_id=$2 AND revision=$3',
      [JSON.stringify(data), user.id, revision],
    )
    if (result.rowCount !== 1) throw new Error(CONFLICT)
    await client.query('UPDATE app.users SET name=$1, updated_at=now() WHERE id=$2', [
      data.settings.name,
      user.id,
    ])
    await client.query('COMMIT')
    return revision + 1
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      // The original error matters more; a client that cannot roll back must not go back to the pool.
      console.error('workspace rollback failed', rollbackError)
      broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError))
    }
    if (error instanceof Error && error.message === CONFLICT) throw error
    throw generic('workspace write failed', 'Không thể lưu dữ liệu.', error)
  } finally {
    client.release(broken)
  }
}
