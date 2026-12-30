import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import pg from 'pg'

const req = vi.hoisted(() => ({
  user: null as { id: string } | null,
  cookies: {} as Record<string, string>,
  set: [] as { name: string; value: string; opts: Record<string, unknown> }[],
  headers: new Headers(),
}))
vi.mock('../../server/session.server', () => ({ sessionUser: async () => req.user }))
vi.mock('@tanstack/react-start/server', () => ({
  getCookie: (n: string) => req.cookies[n],
  getRequestHeaders: () => req.headers,
  setCookie: (name: string, value: string, opts: Record<string, unknown>) => {
    req.cookies[name] = value
    req.set.push({ name, value, opts })
  },
}))

import {
  DESK_VIEWS,
  deskUnlocked,
  deskVisible,
  quotaOwner,
  spendView,
  vnDate,
} from './quota.server'

const pool = new pg.Pool({ connectionString: process.env.WEB_DATABASE_URL })
const OWNER = 'u:quota-test'
afterAll(() => pool.end())
beforeEach(async () => {
  await pool.query('DELETE FROM app.usage_counters WHERE owner_key LIKE $1', ['%quota-test%'])
  req.user = null
  req.cookies = {}
  req.set = []
  req.headers = new Headers()
})

describe('vnDate', () => {
  it('uses the Asia/Ho_Chi_Minh calendar day', () => {
    expect(vnDate(new Date('2026-11-08T16:59:00Z'))).toBe('2026-11-08')
    expect(vnDate(new Date('2026-11-08T17:00:00Z'))).toBe('2026-11-09')
  })
})

describe('spendView (Free: 5 non-VN30 symbols per VN day)', () => {
  const day = new Date('2026-11-08T03:00:00Z')

  it('grants five symbols, then denies, and a repeat costs nothing', async () => {
    for (const [i, s] of ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].entries()) {
      const r = await spendView(OWNER, s, 5, day)
      expect(r.granted).toBe(true)
      expect(r.used).toHaveLength(i + 1)
    }
    expect(await spendView(OWNER, 'CCC', 5, day)).toMatchObject({ granted: true })
    const denied = await spendView(OWNER, 'FFF', 5, day)
    expect(denied.granted).toBe(false)
    expect(denied.used).toEqual(['AAA', 'BBB', 'CCC', 'DDD', 'EEE'])
    expect(await deskUnlocked(OWNER, day)).toEqual(['AAA', 'BBB', 'CCC', 'DDD', 'EEE'])
    const row = await pool.query(
      'SELECT n, items FROM app.usage_counters WHERE owner_key=$1 AND metric=$2',
      [OWNER, DESK_VIEWS],
    )
    expect(row.rows).toEqual([{ n: 5, items: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'] }])
  })

  it('counts per day', async () => {
    for (const s of ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']) await spendView(OWNER, s, 5, day)
    const tomorrow = new Date('2026-11-09T03:00:00Z')
    expect(await deskUnlocked(OWNER, tomorrow)).toEqual([])
    expect((await spendView(OWNER, 'FFF', 5, tomorrow)).granted).toBe(true)
  })

  it('stays within the limit under concurrent opens', async () => {
    const syms = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08']
    const res = await Promise.all(syms.map((s) => spendView(OWNER, s, 5, day)))
    expect(res.filter((r) => r.granted)).toHaveLength(5)
    expect(await deskUnlocked(OWNER, day)).toHaveLength(5)
  })
})

describe('quotaOwner', () => {
  it('is the user id when signed in', async () => {
    req.user = { id: 'quota-test-user' }
    expect(await quotaOwner()).toBe('u:quota-test-user')
    expect(req.set).toEqual([])
  })

  it('keys a guest by client IP, not a rotatable cookie', async () => {
    req.headers = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })
    const a = await quotaOwner()
    expect(a).toMatch(/^a:[a-f0-9]{32}$/)
    expect(await quotaOwner()).toBe(a)
    req.headers = new Headers({ 'x-forwarded-for': '203.0.113.8' })
    expect(await quotaOwner()).not.toBe(a)
  })

  it('ignores a forged guest cookie', async () => {
    req.cookies.hm_anon = "x' OR 1=1"
    expect(await quotaOwner()).not.toContain('OR')
  })
})

describe('deskVisible (scores read outside the Gateway)', () => {
  const rows = [
    { symbol: 'HPG', vn30: true },
    { symbol: 'DGC', vn30: false },
    { symbol: 'VGC', vn30: false },
  ]
  const seen = async (tier: 'free' | 'pro' | 'max') =>
    (await deskVisible(rows, tier)).map((r) => r.symbol)

  it('Free gets VN30 and the symbols it opened today; Pro and Max get every row', async () => {
    req.user = { id: 'quota-test-journal' }
    expect(await seen('free')).toEqual(['HPG'])
    await spendView('u:quota-test-journal', 'DGC', 5)
    expect(await seen('free')).toEqual(['HPG', 'DGC'])
    expect(await seen('pro')).toEqual(['HPG', 'DGC', 'VGC'])
    expect(await seen('max')).toEqual(['HPG', 'DGC', 'VGC'])
  })
})
