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
const WORKSPACE_KEYS = [
  'watchlist',
  'trades',
  'journal',
  'settings',
  'screens',
  'comparisons',
] as const
const hasWorkspace = (raw: unknown) =>
  !!raw && typeof raw === 'object' && WORKSPACE_KEYS.some((k) => k in (raw as object))
const hasBlobData = (raw: unknown) =>
  !!raw && typeof raw === 'object' && Object.keys(raw as object).length > 0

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

/** Replaces the owner's rows with `data`; deletes are bounded to ids no longer present. */
async function writeParts(client: pg.PoolClient, owner: string, data: Workspace) {
  await client.query(
    `INSERT INTO app.workspace_settings(owner_id,name,style,capital) VALUES($1,$2,$3,$4)
     ON CONFLICT (owner_id) DO UPDATE SET name=EXCLUDED.name, style=EXCLUDED.style,
       capital=EXCLUDED.capital, updated_at=now()`,
    [owner, data.settings.name, data.settings.style, data.settings.capital],
  )

  const watchlist = data.watchlist.map((x, ord) => ({ ...x, ord }))
  await client.query(
    'DELETE FROM app.watchlist_items WHERE owner_id=$1 AND symbol <> ALL($2::text[])',
    [owner, data.watchlist.map((x) => x.symbol)],
  )
  await client.query(
    `INSERT INTO app.watchlist_items(owner_id,symbol,target,note,ord)
     SELECT $1, x.symbol, x.target, x.note, x.ord
     FROM jsonb_to_recordset($2::jsonb) AS x(symbol text, target numeric, note text, ord int)
     ON CONFLICT (owner_id,symbol) DO UPDATE SET
       target=EXCLUDED.target, note=EXCLUDED.note, ord=EXCLUDED.ord`,
    [owner, JSON.stringify(watchlist)],
  )

  const trades = data.trades.map((x, ord) => ({ ...x, ord }))
  await client.query('DELETE FROM app.trades WHERE owner_id=$1 AND id <> ALL($2::text[])', [
    owner,
    data.trades.map((x) => x.id),
  ])
  await client.query(
    `INSERT INTO app.trades(owner_id,id,symbol,side,quantity,price,fees,trade_date,note,ord)
     SELECT $1, x.id, x.symbol, x.side, x.quantity, x.price, x.fees, x."date", x.note, x.ord
     FROM jsonb_to_recordset($2::jsonb) AS x(id text, symbol text, side text, quantity bigint,
       price numeric, fees numeric, "date" date, note text, ord int)
     ON CONFLICT (owner_id,id) DO UPDATE SET
       symbol=EXCLUDED.symbol, side=EXCLUDED.side, quantity=EXCLUDED.quantity,
       price=EXCLUDED.price, fees=EXCLUDED.fees, trade_date=EXCLUDED.trade_date,
       note=EXCLUDED.note, ord=EXCLUDED.ord`,
    [owner, JSON.stringify(trades)],
  )

  const journal = data.journal.map((x, ord) => ({
    ...x,
    symbol: x.symbol || null,
    ord,
  }))
  await client.query('DELETE FROM app.journal_notes WHERE owner_id=$1 AND id <> ALL($2::text[])', [
    owner,
    data.journal.map((x) => x.id),
  ])
  await client.query(
    `INSERT INTO app.journal_notes(owner_id,id,title,symbol,body,status,tags,updated_at,invalid,
       entry,stop,target,outcome,result,lesson,events,ord)
     SELECT $1, x.id, x.title, x.symbol, x.body, x.status, x.tags, x."updatedAt", x.invalid,
       x.entry, x.stop, x.target, x.outcome, x.result, x.lesson, x.events, x.ord
     FROM jsonb_to_recordset($2::jsonb) AS x(id text, title text, symbol text, body text,
       status text, tags jsonb, "updatedAt" timestamptz, invalid text, entry numeric,
       stop numeric, target numeric, outcome text, result numeric, lesson text,
       events jsonb, ord int)
     ON CONFLICT (owner_id,id) DO UPDATE SET
       title=EXCLUDED.title, symbol=EXCLUDED.symbol, body=EXCLUDED.body,
       status=EXCLUDED.status, tags=EXCLUDED.tags, updated_at=EXCLUDED.updated_at,
       invalid=EXCLUDED.invalid, entry=EXCLUDED.entry, stop=EXCLUDED.stop,
       target=EXCLUDED.target, outcome=EXCLUDED.outcome, result=EXCLUDED.result,
       lesson=EXCLUDED.lesson, events=EXCLUDED.events, ord=EXCLUDED.ord`,
    [owner, JSON.stringify(journal)],
  )

  const screens = data.screens.map((x, ord) => ({ ...x, ord }))
  await client.query('DELETE FROM app.saved_screens WHERE owner_id=$1 AND id <> ALL($2::text[])', [
    owner,
    data.screens.map((x) => x.id),
  ])
  await client.query(
    `INSERT INTO app.saved_screens(owner_id,id,name,criteria,notify,created_at,ord)
     SELECT $1, x.id, x.name, x.criteria, x.notify, x."createdAt", x.ord
     FROM jsonb_to_recordset($2::jsonb) AS x(id text, name text, criteria jsonb,
       notify boolean, "createdAt" timestamptz, ord int)
     ON CONFLICT (owner_id,id) DO UPDATE SET
       name=EXCLUDED.name, criteria=EXCLUDED.criteria, notify=EXCLUDED.notify,
       created_at=EXCLUDED.created_at, ord=EXCLUDED.ord`,
    [owner, JSON.stringify(screens)],
  )

  const comparisons = data.comparisons.map((x, ord) => ({ ...x, ord }))
  await client.query(
    'DELETE FROM app.saved_comparisons WHERE owner_id=$1 AND id <> ALL($2::text[])',
    [owner, data.comparisons.map((x) => x.id)],
  )
  await client.query(
    `INSERT INTO app.saved_comparisons(owner_id,id,name,symbols,created_at,ord)
     SELECT $1, x.id, x.name, x.symbols, x."createdAt", x.ord
     FROM jsonb_to_recordset($2::jsonb) AS x(id text, name text, symbols jsonb,
       "createdAt" timestamptz, ord int)
     ON CONFLICT (owner_id,id) DO UPDATE SET
       name=EXCLUDED.name, symbols=EXCLUDED.symbols,
       created_at=EXCLUDED.created_at, ord=EXCLUDED.ord`,
    [owner, JSON.stringify(comparisons)],
  )
}

async function readParts(owner: string, name: string): Promise<Workspace> {
  const { rows } = await getPool().query<{
    settings: unknown
    watchlist: unknown
    trades: unknown
    journal: unknown
    screens: unknown
    comparisons: unknown
  }>(
    `SELECT
       (SELECT jsonb_build_object('name', s.name, 'style', s.style, 'capital', s.capital)
          FROM app.workspace_settings s WHERE s.owner_id=$1) AS settings,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'symbol', x.symbol, 'target', x.target, 'note', x.note) ORDER BY x.ord), '[]'::jsonb)
          FROM app.watchlist_items x WHERE x.owner_id=$1) AS watchlist,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', x.id, 'symbol', x.symbol, 'side', x.side, 'quantity', x.quantity,
          'price', x.price, 'fees', x.fees, 'date', x.trade_date, 'note', x.note) ORDER BY x.ord), '[]'::jsonb)
          FROM app.trades x WHERE x.owner_id=$1) AS trades,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', x.id, 'title', x.title, 'symbol', COALESCE(x.symbol, ''), 'body', x.body,
          'status', x.status, 'tags', x.tags,
          'updatedAt', to_char(x.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'invalid', x.invalid,
          'entry', x.entry, 'stop', x.stop, 'target', x.target, 'outcome', x.outcome,
          'result', x.result, 'lesson', x.lesson, 'events', x.events) ORDER BY x.ord), '[]'::jsonb)
          FROM app.journal_notes x WHERE x.owner_id=$1) AS journal,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', x.id, 'name', x.name, 'criteria', x.criteria, 'notify', x.notify,
          'createdAt', to_char(x.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          ORDER BY x.ord), '[]'::jsonb)
          FROM app.saved_screens x WHERE x.owner_id=$1) AS screens,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', x.id, 'name', x.name, 'symbols', x.symbols,
          'createdAt', to_char(x.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          ORDER BY x.ord), '[]'::jsonb)
          FROM app.saved_comparisons x WHERE x.owner_id=$1) AS comparisons`,
    [owner],
  )
  const r = rows[0]
  return workspaceSchema.parse({
    settings: r?.settings ?? { name, style: 'medium', capital: 0 },
    watchlist: r?.watchlist ?? [],
    trades: r?.trades ?? [],
    journal: r?.journal ?? [],
    screens: r?.screens ?? [],
    comparisons: r?.comparisons ?? [],
  })
}

/** Moves an old blob into app tables and clears it, in one transaction. */
async function migrateBlob(owner: string): Promise<{ revision: number } | null> {
  const client = await getPool().connect()
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      'SELECT revision,data FROM app.workspaces WHERE owner_id=$1 FOR UPDATE',
      [owner],
    )
    const row = rows[0] as { revision: number; data: unknown } | undefined
    if (!row || !hasBlobData(row.data)) {
      await client.query('COMMIT')
      return row ? { revision: row.revision } : null
    }
    const legacy = hasLegacy(row.data)
    if (hasWorkspace(row.data) || !legacy)
      await writeParts(client, owner, workspaceSchema.parse(row.data))
    if (legacy) await migrateLegacy(client, owner, row.data)
    await client.query(
      "UPDATE app.workspaces SET data='{}'::jsonb,revision=revision+1,updated_at=now() WHERE owner_id=$1",
      [owner],
    )
    await client.query('COMMIT')
    return { revision: row.revision + 1 }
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
    if (row && hasBlobData(row.data)) {
      const migrated = await migrateBlob(user.id)
      if (migrated) row = { ...row, revision: migrated.revision }
    }
    const data = row ? await readParts(user.id, user.name) : emptyWorkspace(user.name)
    // The agents worker lives in this process; the first signed-in read starts it.
    void import('./agents-worker.server')
      .then((m) => m.ensureAgentsWorker())
      .catch((e: unknown) => console.error('agents worker failed to start', e))
    return {
      profile: { name: user.name, email: user.email, isAdmin: isAdmin(user) },
      revision: row?.revision || 0,
      data,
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
      "INSERT INTO app.workspaces(owner_id,data,revision) VALUES($1,'{}'::jsonb,0) ON CONFLICT DO NOTHING",
      [user.id],
    )
    const result = await client.query(
      "UPDATE app.workspaces SET data='{}'::jsonb,revision=revision+1,updated_at=now() WHERE owner_id=$1 AND revision=$2",
      [user.id, revision],
    )
    if (result.rowCount !== 1) throw new Error(CONFLICT)
    await writeParts(client, user.id, data)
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
