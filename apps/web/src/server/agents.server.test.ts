import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import {
  createAgent,
  deleteAgent,
  listAgents,
  listRuns,
  nextRun,
  runDue,
  runNow,
  templateQuestion,
} from './agents.server'
import { AGENT_TEMPLATES } from '../lib/workspace'
import { getPool } from './pg.server'
import { dbReader } from './market-reader.server'
import {
  seedDaily,
  seedScore,
  seedSector,
  seedSymbol,
  seedUser,
  seedWave,
  testPool,
} from './fixtures/mkt'

// Users "ag_*" and symbols "AG*" belong to this file only.
const pool = testPool()
const reader = dbReader(pool)
const free = { id: 'ag_free', tier: 'free' as const }
const pro = { id: 'ag_pro', tier: 'pro' as const }

beforeAll(async () => {
  await seedUser(pool, free.id)
  await seedUser(pool, pro.id)
  await seedSector(pool, { code: 'AG01', slug: 'ag-thep', name: 'Thép AG' })
  await seedSymbol(pool, { symbol: 'AGA', name: 'AG Alpha', sector: 'AG01' })
  await seedDaily(pool, 'AGA', [20000, 21000])
  await seedScore(pool, { symbol: 'AGA', convergence: 77, verdict: 'early' })
  await seedWave(pool, { code: 'AG01', phase: 'leading' })
})
afterAll(async () => {
  await pool.query('DELETE FROM app.users WHERE id = ANY($1)', [[free.id, pro.id]])
  await pool.end()
})

describe('agent schedules', () => {
  it('nextRun picks the next weekday 08:15 in Ho Chi Minh time', () => {
    // Saturday 10:00 VN → Monday 08:15 VN.
    expect(nextRun('weekdays@08:15', new Date('2026-11-07T03:00:00Z'))?.toISOString()).toBe(
      '2026-11-09T01:15:00.000Z',
    )
    // Monday 07:00 VN → the same day.
    expect(nextRun('weekdays@08:15', new Date('2026-11-09T00:00:00Z'))?.toISOString()).toBe(
      '2026-11-09T01:15:00.000Z',
    )
    expect(nextRun('daily@15:30', new Date('2026-11-09T09:00:00Z'))?.toISOString()).toBe(
      '2026-11-10T08:30:00.000Z',
    )
    expect(nextRun('on:news', new Date())).toBeNull()
    expect(() => nextRun('sometimes', new Date())).toThrow()
  })
})

describe('agents in app.agents', () => {
  const input = {
    template: 'brief' as const,
    name: 'Bản tin AGA',
    goal: 'Tóm tắt',
    tickers: ['AGA'],
    schedule: 'weekdays@08:15',
    channels: ['Email' as const],
  }
  it('rejects the 2nd agent on Free and unknown tickers', async () => {
    await createAgent(free, input)
    await expect(createAgent(free, input)).rejects.toThrow(/tối đa 1/)
    await expect(createAgent(pro, { ...input, tickers: ['NOPE8'] })).rejects.toThrow(/NOPE8/)
    expect(await listAgents(free)).toHaveLength(1)
  })

  it('runDue stores an AiResponse result and advances next_run_at', async () => {
    const a = await createAgent(pro, input)
    await pool.query(
      "UPDATE app.agents SET next_run_at = now() - interval '1 minute' WHERE id=$1",
      [a.id],
    )
    const now = new Date()
    expect(await runDue(reader, now)).toBeGreaterThanOrEqual(1)
    const runs = await listRuns(pro, a.id)
    expect(runs[0]).toMatchObject({ status: 'ok' })
    expect(runs[0].result?.parts.length).toBeGreaterThan(0)
    expect(runs[0].result?.tickers).toContain('AGA')
    const next = (await listAgents(pro)).find((x) => x.id === a.id)!.nextRunAt!
    expect(new Date(next).getTime()).toBeGreaterThan(now.getTime())
  })

  it('marks a run failed when no ticker has data', async () => {
    await seedSymbol(pool, { symbol: 'AGZ' })
    const a = await createAgent(pro, { ...input, tickers: ['AGZ'] })
    await pool.query(
      "UPDATE app.agents SET next_run_at = now() - interval '1 minute' WHERE id=$1",
      [a.id],
    )
    await runDue(reader, new Date())
    const [run] = await listRuns(pro, a.id)
    expect(run).toMatchObject({ status: 'failed' })
    expect(run.error).toMatch(/AGZ/)
    await deleteAgent(pro, a.id)
    expect((await listAgents(pro)).some((x) => x.id === a.id)).toBe(false)
  })

  it('R4: a failing run never leaves a timed agent without a next run', async () => {
    const a = await createAgent(pro, { ...input, name: 'R4' })
    await pool.query(
      "UPDATE app.agents SET next_run_at = now() - interval '1 minute' WHERE id=$1",
      [a.id],
    )
    const web = getPool()
    const original = web.query.bind(web) as (...a: unknown[]) => Promise<unknown>
    const spy = vi.spyOn(web, 'query').mockImplementation(((sql: unknown, ...rest: unknown[]) => {
      if (typeof sql === 'string' && sql.startsWith('INSERT INTO app.agent_runs'))
        return Promise.reject(new Error('db blip'))
      return original(sql, ...rest)
    }) as never)
    try {
      await runDue(reader, new Date()).catch(() => undefined)
    } finally {
      spy.mockRestore()
    }
    const next = (await listAgents(pro)).find((x) => x.id === a.id)!.nextRunAt
    expect(next).not.toBeNull()
    await deleteAgent(pro, a.id)
  })

  it('S2: "Chạy ngay" runs at the caller tier and counts against the Hỏi AI quota', async () => {
    const f = { id: 'ag_free', tier: 'free' as const }
    const [a] = await listAgents(f)
    await pool.query("DELETE FROM app.usage_counters WHERE owner_key='ag_free'")
    for (let i = 0; i < 10; i++) await runNow(f, a.id, reader)
    await expect(runNow(f, a.id, reader)).rejects.toThrow(/10/)
    const [run] = await listRuns(f, a.id)
    // Free answers carry the lock part instead of the trade-plan CTA.
    expect(JSON.stringify(run.result?.parts)).toMatch(/"lock"/)
  })
})

describe('factor agent template', () => {
  it('factor template asks a factor question with no tickers', async () => {
    expect(AGENT_TEMPLATES).toContain('factor')
    const { isFactorQuestion } = await import('../features/ai/engine')
    const q = templateQuestion('factor', [])
    expect(q).toBe('Kết quả kiểm định nhân tố hôm nay')
    expect(isFactorQuestion(q)).toBe(true)
  })

  it('a factor agent can be created without tickers and is stored with the factor template', async () => {
    const a = await createAgent(pro, {
      template: 'factor' as never,
      name: 'Theo dõi nhân tố',
      goal: 'Kết quả kiểm định',
      tickers: [],
      schedule: 'weekdays@08:20',
      channels: ['Email' as const],
    })
    expect(a.template).toBe('factor')
    const { rows } = await pool.query('SELECT template FROM app.agents WHERE id=$1', [a.id])
    expect(rows[0].template).toBe('factor')
    await deleteAgent(pro, a.id)
  })

  it('a factor run with no factor data fails with the plain message', async () => {
    const a = await createAgent(pro, {
      template: 'factor' as never,
      name: 'Theo dõi nhân tố',
      goal: 'Kết quả kiểm định',
      tickers: [],
      schedule: 'weekdays@08:20',
      channels: ['Email' as const],
    })
    // the test env has no Gateway, so the public performance read is an outage -> no data
    await runNow(pro, a.id, reader)
    const [run] = await listRuns(pro, a.id)
    expect(run).toMatchObject({ status: 'failed' })
    expect(run.error).toBe('Chưa có dữ liệu kiểm định nhân tố.')
    await deleteAgent(pro, a.id)
  })
})
