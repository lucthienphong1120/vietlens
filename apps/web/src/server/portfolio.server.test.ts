import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dbReader } from './market-reader.server'
import { portfolioView } from './portfolio.server'
import { seedDaily, seedSymbol, testPool } from './fixtures/mkt'
import type { Trade } from '../lib/workspace'

// Symbols prefixed "PF" belong to this file only.
const pool = testPool()
const reader = dbReader(pool)
const trade = (symbol: string, date: string): Trade => ({
  id: symbol + date,
  symbol,
  side: 'buy',
  quantity: 100,
  price: 10,
  fees: 0,
  date,
  note: '',
})

beforeAll(async () => {
  await seedSymbol(pool, { symbol: 'PFA' })
  await seedSymbol(pool, { symbol: 'PFB' })
  await seedDaily(pool, 'PFA', [10000, 11000, 12000], '2026-11-06')
})
afterAll(() => pool.end())

describe('portfolioView', () => {
  it('values holdings from real quotes and flags missing VNINDEX closes instead of simulating', async () => {
    const v = await portfolioView([trade('PFA', '2026-11-04'), trade('PFB', '2026-11-04')], reader)
    expect(v.quotes.find((q) => q.symbol === 'PFA')?.price).toBe(12)
    expect(v.portfolio.positions.find((p) => p.symbol === 'PFA')?.value).toBe(1_200_000)
    expect(v.portfolio.unpriced).toEqual(['PFB'])
    expect(v.meta.missing).toEqual(expect.arrayContaining(['vnindex', 'quotes']))
    // Without a benchmark there is no NAV chart; nothing is invented.
    expect(v.nav.vnindex).toEqual([])
  })
  it('builds the NAV series against VNINDEX when both have closes', async () => {
    await seedDaily(pool, 'VNINDEX', [1250000, 1275000, 1300000], '2026-11-06')
    const v = await portfolioView([trade('PFA', '2026-11-04')], reader)
    expect(v.nav.labels).toEqual(['04/11', '05/11', '06/11'])
    expect(v.nav.portfolio).toEqual([100, 110, 120])
    expect(v.nav.vnindex).toEqual([100, 102, 104])
    expect(v.meta.missing).not.toContain('vnindex')
  })
})
