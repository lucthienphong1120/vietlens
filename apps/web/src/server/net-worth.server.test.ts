import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { dbReader } from './market-reader.server'
import {
  cardDebt,
  deleteAsset,
  listAssets,
  netWorthTick,
  netWorthView,
  parseFunds,
  parseGold,
  recordMonth,
  refreshPrices,
  saveAsset,
  storePrices,
} from './net-worth.server'
import { seedDaily, seedSymbol, seedUser, testPool } from './fixtures/mkt'
import { buildNetWorth, type AssetInput } from '../lib/net-worth'

// Users "nw_*", symbols "NW*" and every row of app.asset_prices belong to this file only.
const pool = testPool()
const reader = dbReader(pool)
const A = 'nw_a'
const B = 'nw_b'
const cash = (id: string, amount: number, kind: AssetInput['kind'] = 'cash'): AssetInput => ({
  id,
  kind,
  name: id,
  quantity: 1,
  code: null,
  unitPrice: amount,
})
const priced = (id: string, kind: 'fund' | 'gold', code: string, quantity: number): AssetInput => ({
  id,
  kind,
  name: id,
  quantity,
  code,
  unitPrice: null,
})

beforeAll(async () => {
  await seedUser(pool, A)
  await seedUser(pool, B)
  await seedSymbol(pool, { symbol: 'NWA' })
  await seedDaily(pool, 'NWA', [10000, 12000], '2026-11-06')
  await pool.query('INSERT INTO app.workspaces(owner_id,data) VALUES($1,$2)', [A, '{}'])
  await pool.query(
    `INSERT INTO app.trades(owner_id,id,symbol,side,quantity,price,fees,trade_date,ord)
     VALUES($1,'t1','NWA','buy',100,10,0,'2026-11-05',0)`,
    [A],
  )
  // Fresh prices for both sources, so netWorthTick never goes to the network in a test.
  await storePrices([
    { kind: 'fund', code: 'NW_F', name: 'Quỹ NW', price: 20000.5, date: '2027-01-01' },
    { kind: 'gold', code: 'NW_KEEP', name: 'Vàng', price: 1, date: '2027-01-01' },
  ])
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
afterAll(async () => {
  await pool.query('DELETE FROM app.users WHERE id = ANY($1)', [[A, B]])
  await pool.query('DELETE FROM app.asset_prices')
  await pool.end()
})

describe('net worth in app.assets', () => {
  it('adds stocks, priced and manual assets, subtracts debts, and stores one point a month', async () => {
    await saveAsset(A, priced('fund', 'fund', 'NW_F', 2.5))
    await saveAsset(A, cash('cash', 1_000_000))
    await saveAsset(A, cash('loan', 300_000, 'debt'))
    const v = await netWorthView(A, reader)
    expect(Object.fromEntries(v.net.lines.map((l) => [l.key, l.value]))).toEqual({
      stock: 1_200_000,
      fund: 50_001,
      cash: 1_000_000,
      debt: -300_000,
    })
    expect(v.net.total).toBe(1_950_001)
    expect(v.months).toEqual([{ month: expect.any(String), total: 1_950_001 }])
    // Editing updates the same point instead of adding one.
    await saveAsset(A, cash('cash', 2_000_000))
    expect((await netWorthView(A, reader)).months).toMatchObject([{ total: 2_950_001 }])
  })

  it('keeps past months and never stores a partial or empty total', async () => {
    const { net } = await netWorthView(A, reader)
    const empty = buildNetWorth({
      stocks: { value: 0, unpriced: [], count: 0 },
      assets: [],
      cards: { status: 'off' },
    })
    await recordMonth(A, { ...net, total: 7 }, new Date('2026-12-31T16:59:00Z'))
    await recordMonth(A, { ...net, total: 9, complete: false }, new Date('2026-11-15T00:00:00Z'))
    await recordMonth(A, empty, new Date('2026-10-15T00:00:00Z'))
    await netWorthTick(reader)
    expect((await netWorthView(A, reader)).months).toMatchObject([
      { month: '2026-12', total: 7 },
      { total: 2_950_001 },
    ])
  })

  it('one account cannot read, change or delete the assets of another', async () => {
    await saveAsset(B, cash('cash', 5))
    await deleteAsset(B, 'loan')
    const own = await listAssets(A)
    expect(own.map((a) => a.id)).toEqual(['fund', 'cash', 'loan'])
    expect(own.find((a) => a.id === 'cash')?.unitPrice).toBe(2_000_000)
    expect((await netWorthView(B, reader)).net.total).toBe(5)
  })

  it('refuses a price code that does not exist', async () => {
    await expect(saveAsset(A, priced('x', 'gold', 'NW_NONE', 1))).rejects.toThrow(
      'Nguồn giá này không còn',
    )
  })

  it('reports an asset whose price disappeared and stores no point for it', async () => {
    await storePrices([
      { kind: 'gold', code: 'NW_G', name: 'Vàng NW', price: 1, date: '2027-01-01' },
    ])
    await saveAsset(B, priced('ring', 'gold', 'NW_G', 2))
    await pool.query("DELETE FROM app.asset_prices WHERE code='NW_G'")
    await pool.query('DELETE FROM app.net_worth_months WHERE owner_id=$1', [B])
    const v = await netWorthView(B, reader)
    expect(v.net.complete).toBe(false)
    expect(v.net.lines.find((l) => l.key === 'gold')?.missing).toEqual(['ring'])
    expect(v.months).toEqual([])
  })
})

describe('price sources', () => {
  it('reads NAV and its date, and skips funds without one', () => {
    const at = Date.parse('2026-12-31T17:30:00Z')
    const rows = [
      { shortName: 'DCDS', name: 'Quỹ DCDS', nav: 82961.334, productNavChange: { updateAt: at } },
      { shortName: 'NEW', name: 'Quỹ mới', nav: null, productNavChange: null },
    ]
    expect(parseFunds({ data: { rows } })).toEqual([
      { kind: 'fund', code: 'DCDS', name: 'Quỹ DCDS', price: 82961.33, date: '2027-01-01' },
    ])
    expect(() => parseFunds({ error: 'x' })).toThrow()
  })
  it('stores gold per chỉ from the buying price and drops USD or odd units', () => {
    const p = (buy: number, currency = 'VND') => ({ name: 'Vàng', buy, sell: buy + 4e6, currency })
    const raw = {
      success: true,
      date: '2027-01-01',
      prices: { OK: p(129_900_000), USD: p(3575.39, 'USD'), CHI: p(12_990_000), ZERO: p(0) },
    }
    expect(parseGold(raw)).toEqual([
      { kind: 'gold', code: 'OK', name: 'Vàng', price: 12_990_000, date: '2027-01-01' },
    ])
  })
  it('a failing source keeps the old price and date', async () => {
    await pool.query("UPDATE app.asset_prices SET fetched_at = now() - interval '7 hours'")
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fail = vi.fn(() => Promise.reject(new Error('down')))
    await refreshPrices({ fund: fail, gold: fail })
    expect(fail).toHaveBeenCalledTimes(2)
    log.mockRestore()
    const fund = (await listAssets(A)).find((a) => a.id === 'fund')
    expect(fund).toMatchObject({ price: 20000.5, priceDate: '2027-01-01' })
  })
})

describe('cardDebt', () => {
  const connect = () => {
    vi.stubEnv('CARDS_DEBT_URL', 'http://127.0.0.1:1/debt')
    vi.stubEnv('CARDS_DEBT_KEY', 'k')
    vi.stubEnv('CARDS_DEBT_OWNER_EMAIL', `${A}@test.local`)
  }
  const answer = (body: unknown, status = 200) => {
    const f = vi.fn(async () => new Response(JSON.stringify(body), { status }))
    vi.stubGlobal('fetch', f)
    return f
  }
  const good = { success: true, data: { debt: 4_000_000, asOf: '2027-01-01T00:00:00.000Z' } }

  it('only the verified owner account gets the number; others trigger no request', async () => {
    const f = answer(good)
    expect(await cardDebt(A)).toEqual({ status: 'off' })
    connect()
    expect(await cardDebt(B)).toEqual({ status: 'off' })
    await pool.query('UPDATE app.users SET email_verified=false WHERE id=$1', [A])
    expect(await cardDebt(A)).toEqual({ status: 'off' })
    expect(f).not.toHaveBeenCalled()
    await pool.query('UPDATE app.users SET email_verified=true WHERE id=$1', [A])
    expect(await cardDebt(A)).toMatchObject({ status: 'ok', debt: 4_000_000 })
  })
  it('a wrong answer is an error, never a zero debt', async () => {
    connect()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const [body, status] of [
      [{ success: false }, 401],
      [{ success: true, data: {} }, 200],
      [{ success: true, data: { ...good.data, debt: '4000000' } }, 200],
    ] as const) {
      answer(body, status)
      expect(await cardDebt(A)).toEqual({ status: 'error' })
    }
    expect((await netWorthView(A, reader)).net.complete).toBe(false)
    log.mockRestore()
  })
})
