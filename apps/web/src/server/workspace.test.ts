import { afterAll, afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest'
import pg from 'pg'
const auth = vi.hoisted(() => ({
  user: null as {
    id: string
    name: string
    email: string
    emailVerified?: boolean
    role?: string | null
  } | null,
}))
const tier = vi.hoisted(() => ({ value: 'pro' as 'free' | 'pro' | 'max' }))
vi.mock('./session.server', () => ({ sessionUser: async () => auth.user }))
vi.mock('./tier.server', () => ({
  currentTier: async () => ({ tier: tier.value, user: auth.user?.id ?? '' }),
}))
import { readWorkspace, writeWorkspace } from './workspace'
import { seedSymbol } from './fixtures/mkt'
import { getPool } from './pg.server'
import { emptyWorkspace, workspaceSchema } from '../lib/workspace'

const A = { id: 'u_1', name: 'A', email: 'a@test.local' }
const B = { id: 'u_2', name: 'B', email: 'b@test.local' }
const pool = new pg.Pool({ connectionString: process.env.WEB_DATABASE_URL })
const userName = async (id: string) =>
  (await pool.query('SELECT name FROM app.users WHERE id=$1', [id])).rows[0].name as string

beforeAll(async () => {
  for (const symbol of [
    'FPT',
    'HPG',
    'SSI',
    'WSA',
    'WSB',
    ...Array.from({ length: 13 }, (_, i) => `WL${i}`),
  ])
    await seedSymbol(pool, { symbol })
  await pool.query('DELETE FROM app.users WHERE id = ANY($1)', [[A.id, B.id]])
  for (const u of [A, B])
    await pool.query(
      'INSERT INTO app.users(id,name,email,email_verified,created_at,updated_at) VALUES($1,$2,$3,true,now(),now())',
      [u.id, u.name, u.email],
    )
})
afterAll(async () => {
  await pool.query('DELETE FROM app.users WHERE id = ANY($1)', [[A.id, B.id]])
  await pool.end()
})
beforeEach(async () => {
  await pool.query('DELETE FROM app.workspaces WHERE owner_id = ANY($1)', [[A.id, B.id]])
  await pool.query('UPDATE app.users SET name=$2 WHERE id=$1', [A.id, A.name])
  auth.user = A
  tier.value = 'pro'
})
describe('account workspace persistence', () => {
  it('isolates data using the authenticated user, not a client supplied id', async () => {
    const data = emptyWorkspace('A')
    data.watchlist = [{ symbol: 'FPT', target: 140, note: 'Private A' }]
    await writeWorkspace(data, 0)
    expect((await readWorkspace())?.data.watchlist[0].note).toBe('Private A')
    auth.user = B
    expect((await readWorkspace())?.data.watchlist).toEqual([])
    await writeWorkspace(emptyWorkspace('B'), 0)
    auth.user = A
    expect((await readWorkspace())?.data.watchlist).toHaveLength(1)
  })
  it('rejects a stale revision without overwriting another tab', async () => {
    await writeWorkspace(emptyWorkspace('Latest name'), 0)
    await expect(writeWorkspace(emptyWorkspace('Stale name'), 0)).rejects.toThrow('phiên khác')
    expect((await readWorkspace())?.data.settings.name).toBe('Latest name')
    expect((await readWorkspace())?.revision).toBe(1)
    expect(await userName(A.id)).toBe('Latest name')
  })
  it('requires an active session before persisting changes', async () => {
    auth.user = null
    expect(await readWorkspace()).toBeNull()
    await expect(writeWorkspace(emptyWorkspace(), 0)).rejects.toThrow('hết hạn')
  })
  it('rejects invalid data on the server even when bypassing the form', async () => {
    const data = emptyWorkspace()
    data.watchlist = [{ symbol: 'NOPE', target: null, note: '' }]
    await expect(writeWorkspace(data, 0)).rejects.toThrow()
    expect((await readWorkspace())?.revision).toBe(0)
  })
})

describe('symbols and limits are checked against real data', () => {
  it('rejects an unknown symbol on write', async () => {
    const data = emptyWorkspace('A')
    data.watchlist = [{ symbol: 'NOPE', target: null, note: '' }]
    await expect(writeWorkspace(data, 0)).rejects.toThrow(/NOPE/)
    data.watchlist = []
    data.trades = [
      {
        id: 't',
        symbol: 'NOPE',
        side: 'buy',
        quantity: 100,
        price: 1,
        fees: 0,
        date: '2026-11-05',
        note: '',
      },
    ]
    await expect(writeWorkspace(data, 0)).rejects.toThrow(/NOPE/)
    expect((await readWorkspace())?.revision).toBe(0)
  })
  it('accepts symbols that exist in mkt.symbols beyond the old snapshot', async () => {
    const data = emptyWorkspace('A')
    data.watchlist = [{ symbol: 'WSA', target: null, note: '' }]
    expect(await writeWorkspace(data, 0)).toBe(1)
  })
  it('round-trips every collection through the app.workspace_* tables', async () => {
    const data = workspaceSchema.parse({
      ...emptyWorkspace('A'),
      trades: [
        {
          id: 't1',
          symbol: 'FPT',
          side: 'buy',
          quantity: 100,
          price: 140,
          fees: 1000,
          date: '2026-11-05',
          note: 'mua',
        },
        {
          id: 't2',
          symbol: 'HPG',
          side: 'buy',
          quantity: 100,
          price: 28,
          fees: 500,
          date: '2026-11-06',
          note: 'mua 2',
        },
      ],
      journal: [
        {
          id: 'j1',
          title: 'Luận điểm FPT',
          symbol: 'FPT',
          body: 'Theo dõi',
          status: 'Đang theo dõi',
          tags: ['test'],
          updatedAt: '2026-11-05T00:00:00.000Z',
          events: [{ date: '2026-11-05', text: 'mua' }],
        },
      ],
      screens: [
        {
          id: 's1',
          name: 'Bộ lọc',
          criteria: { pe: 10 },
          notify: true,
          createdAt: '2026-11-05T00:00:00.000Z',
        },
      ],
      comparisons: [
        {
          id: 'c1',
          name: 'So sánh',
          symbols: ['FPT', 'HPG'],
          createdAt: '2026-11-05T00:00:00.000Z',
        },
      ],
    })
    await writeWorkspace(data, 0)
    const got = await readWorkspace()
    expect(got?.data.trades).toEqual(data.trades)
    expect(got?.data.journal).toEqual(data.journal)
    expect(got?.data.screens).toEqual(data.screens)
    expect(got?.data.comparisons).toEqual(data.comparisons)
  })
  it('enforces the Free watchlist limit from entitlements (12)', async () => {
    tier.value = 'free'
    const data = emptyWorkspace('A')
    data.watchlist = Array.from({ length: 13 }, (_, i) => ({
      symbol: `WL${i}`,
      target: null,
      note: '',
    }))
    await expect(writeWorkspace(data, 0)).rejects.toThrow(/12/)
    data.watchlist = data.watchlist.slice(0, 12)
    expect(await writeWorkspace(data, 0)).toBe(1)
  })
})

describe('legacy blob migration', () => {
  const legacy = {
    ...emptyWorkspace('A'),
    alerts: [
      {
        id: 'al1',
        kind: 'above',
        target: 'HPG',
        value: '28,50',
        channels: ['Email', 'Telegram'],
        on: true,
        once: true,
        firedAt: null,
        fired: 0,
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ],
    notify: { linked: ['Email'], quietHours: true, events: { alert: ['Email'], brief: [] } },
    agents: [
      {
        id: 'ag1',
        tpl: 'brief',
        name: 'Bản tin sáng',
        goal: 'Tóm tắt',
        tickers: ['HPG'],
        when: 'T2–T6 08:15',
        channels: ['Email'],
        on: true,
        runs: 1,
        last: '',
        out: '',
      },
    ],
    agentRuns: [
      { id: 'r1', agent: 'ag1', time: '08:15', trig: 'Lịch', ms: 2, status: 'ok', out: 'Đã chạy' },
    ],
  }
  it('moves legacy alerts, notify and agents into app tables once', async () => {
    await pool.query('INSERT INTO app.workspaces(owner_id,data,revision) VALUES($1,$2,3)', [
      A.id,
      JSON.stringify(legacy),
    ])
    const first = await readWorkspace()
    expect(first?.data).not.toHaveProperty('alerts')
    const rule = (await pool.query('SELECT * FROM app.alert_rules WHERE owner_id=$1', [A.id])).rows
    expect(rule).toHaveLength(1)
    expect(rule[0]).toMatchObject({
      id: 'al1',
      kind: 'above',
      target: 'HPG',
      enabled: true,
      once: true,
    })
    expect(Number(rule[0].value)).toBe(28.5)
    expect(rule[0].channels).toEqual(['email', 'telegram'])
    const prefs = (await pool.query('SELECT * FROM app.notify_prefs WHERE owner_id=$1', [A.id]))
      .rows[0]
    expect(prefs).toMatchObject({ quiet_from: '22:00', quiet_to: '07:00' })
    expect(prefs.routes).toMatchObject({ alert: ['email'], brief: [] })
    const agent = (await pool.query('SELECT * FROM app.agents WHERE owner_id=$1', [A.id])).rows[0]
    expect(agent).toMatchObject({
      id: 'ag1',
      template: 'brief',
      schedule: 'weekdays@08:15',
      enabled: true,
    })
    expect(agent.config).toMatchObject({ tickers: ['HPG'], goal: 'Tóm tắt', channels: ['email'] })
    expect(
      (await pool.query('SELECT count(*)::int n FROM app.agent_runs WHERE owner_id=$1', [A.id]))
        .rows[0].n,
    ).toBe(1)
    // The blob was rewritten without the legacy keys; a second read migrates nothing.
    const blob = (
      await pool.query('SELECT data, revision FROM app.workspaces WHERE owner_id=$1', [A.id])
    ).rows[0]
    expect(blob.data).not.toHaveProperty('agents')
    expect(blob.revision).toBe(first?.revision)
    await readWorkspace()
    expect(
      (await pool.query('SELECT count(*)::int n FROM app.alert_rules WHERE owner_id=$1', [A.id]))
        .rows[0].n,
    ).toBe(1)
    await pool.query('DELETE FROM app.alert_rules WHERE owner_id=$1', [A.id])
    await pool.query('DELETE FROM app.agents WHERE owner_id=$1', [A.id])
    await pool.query('DELETE FROM app.notify_prefs WHERE owner_id=$1', [A.id])
  })
})

describe('workspace errors', () => {
  const leaky = 'connection to pg-host:5432 refused'
  afterEach(() => vi.restoreAllMocks())

  it('a DB failure on read is logged and surfaces as a generic message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(getPool(), 'query').mockRejectedValueOnce(new Error(leaky) as never)
    const err = (await readWorkspace().catch((e: Error) => e)) as Error
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe('Không thể tải dữ liệu.')
    expect(log.mock.calls.flat().join(' ')).toContain(leaky)
  })

  it('stored data that fails the schema is logged and surfaces as a generic message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await pool.query(
      'INSERT INTO app.workspaces(owner_id,data,revision) VALUES($1,\'{"x":1}\',0)',
      [A.id],
    )
    const err = (await readWorkspace().catch((e: Error) => e)) as Error
    expect(err.message).toBe('Không thể tải dữ liệu.')
    expect(err.message).not.toMatch(/invalid|expected|required/i)
    expect(log).toHaveBeenCalled()
  })

  it('invalid data on write gives a generic message and logs the detail', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const data = emptyWorkspace()
    data.watchlist = [{ symbol: 'bad sym', target: null, note: '' }]
    const err = (await writeWorkspace(data, 0).catch((e: Error) => e)) as Error
    expect(err.message).toBe('Dữ liệu không hợp lệ.')
    expect(log).toHaveBeenCalled()
  })

  function brokenClient(failRollback: boolean) {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.startsWith('UPDATE app.workspaces')) throw new Error(leaky)
        if (sql === 'ROLLBACK' && failRollback) throw new Error('rollback broke')
        return { rowCount: 1, rows: [] }
      }),
      release: vi.fn(),
    }
    vi.spyOn(getPool(), 'connect').mockResolvedValueOnce(client as never)
    return client
  }

  it('a DB failure on write is generic, logged, and the client is released clean when rollback works', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const client = brokenClient(false)
    const err = (await writeWorkspace(emptyWorkspace(), 0).catch((e: Error) => e)) as Error
    expect(err.message).toBe('Không thể lưu dữ liệu.')
    expect(log.mock.calls.flat().join(' ')).toContain(leaky)
    expect(client.release).toHaveBeenCalledWith(undefined)
  })

  it('a failing ROLLBACK does not mask the original error and the broken client is released with an error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const client = brokenClient(true)
    const err = (await writeWorkspace(emptyWorkspace(), 0).catch((e: Error) => e)) as Error
    expect(err.message).toBe('Không thể lưu dữ liệu.')
    const logged = log.mock.calls.flat().map(String).join(' ')
    expect(logged).toContain(leaky)
    expect(logged).toContain('rollback broke')
    expect(client.release).toHaveBeenCalledWith(expect.any(Error))
  })

  it('a failed pool connect on write is generic and logged, never the raw pg error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(getPool(), 'connect').mockRejectedValueOnce(new Error(leaky) as never)
    const err = (await writeWorkspace(emptyWorkspace(), 0).catch((e: Error) => e)) as Error
    expect(err.message).toBe('Không thể lưu dữ liệu.')
    expect(log.mock.calls.flat().map(String).join(' ')).toContain(leaky)
  })
})

describe('profile.isAdmin', () => {
  const profile = async () => (await readWorkspace())?.profile as { isAdmin?: boolean } | undefined
  it('is true only for a verified HM_ADMIN_EMAILS user with role admin', async () => {
    vi.stubEnv('HM_ADMIN_EMAILS', 'x@test.local, A@Test.Local')
    try {
      auth.user = { ...A, emailVerified: true, role: 'admin' }
      expect((await profile())?.isAdmin).toBe(true)
      auth.user = { ...A, emailVerified: false, role: 'admin' }
      expect((await profile())?.isAdmin).toBe(false)
      auth.user = { ...A, emailVerified: true, role: 'user' }
      expect((await profile())?.isAdmin).toBe(false)
      auth.user = { ...A, emailVerified: true, role: null }
      expect((await profile())?.isAdmin).toBe(false)
      auth.user = { ...B, emailVerified: true, role: 'admin' }
      expect((await profile())?.isAdmin).toBe(false)
      vi.stubEnv('HM_ADMIN_EMAILS', '')
      auth.user = { ...A, emailVerified: true, role: 'admin' }
      expect((await profile())?.isAdmin).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
