import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { dbReader, gatewayReader } from './market-reader.server'
import {
  seedDaily,
  seedScore,
  seedSector,
  seedSnapshot,
  seedSymbol,
  seedWave,
  testPool,
} from './fixtures/mkt'

// Symbols prefixed "MR" belong to this file only.
const pool = testPool()
const reader = dbReader(pool)

beforeAll(async () => {
  await seedSector(pool, { code: 'MR01', slug: 'mr-thep', name: 'Thép MR', short: 'Thép' })
  await seedSymbol(pool, { symbol: 'MRA', name: 'MR Alpha', sector: 'MR01' })
  await seedSymbol(pool, { symbol: 'MRB', name: 'Bê tông MR', sector: 'MR01' })
  await seedSymbol(pool, { symbol: 'MRC', name: 'MR Charlie' })
  await seedDaily(pool, 'MRA', [20000, 21000], '2026-11-06')
  await seedDaily(pool, 'MRB', [10000, 9500], '2026-11-06')
  // MRA has a newer intraday snapshot; MRB only has daily bars.
  await seedSnapshot(pool, { symbol: 'MRA', last: 22050, ref: 21000, ts: '2026-11-09T03:00:00Z' })
  await seedScore(pool, { symbol: 'MRA', convergence: 81, verdict: 'early', stage: 'base_early' })
  await seedWave(pool, { code: 'MR01', phase: 'improving' })
})
afterAll(() => pool.end())

describe('dbReader on mkt.*', () => {
  it("quotes prefer today's snapshot over the last close and convert đồng to nghìn đồng", async () => {
    const v = await reader.quotes(['MRA', 'MRB', 'MRZ'])
    const by = new Map(v.data.map((r) => [r.symbol, r]))
    expect(by.get('MRA')).toMatchObject({ price: 22.05, name: 'MR Alpha', sectorId: 'mr-thep' })
    expect(by.get('MRA')!.change).toBeCloseTo(5, 5)
    expect(by.get('MRB')).toMatchObject({ price: 9.5, asOf: '2026-11-06' })
    expect(by.get('MRB')!.change).toBeCloseTo(-5, 5)
    // No row for a symbol without prices, and the page is told so.
    expect(by.has('MRZ')).toBe(false)
    expect(v.meta.missing).toContain('quotes')
  })

  it('known() rejects symbols absent from mkt.symbols', async () => {
    const known = await reader.known(['MRA', 'MRC', 'NOPE1', 'mra'])
    expect([...known].sort()).toEqual(['MRA', 'MRC'])
  })

  it('search matches symbol prefix and accent-insensitive names', async () => {
    expect((await reader.search('mra')).map((r) => r.symbol)).toContain('MRA')
    expect((await reader.search('be tong mr')).map((r) => r.symbol)).toEqual(['MRB'])
  })

  it('closes() returns the last N sessions oldest first in nghìn đồng', async () => {
    const c = await reader.closes(['MRA', 'MRB'], 1)
    expect(c.MRA).toEqual([{ d: '2026-11-06', c: 21 }])
    expect(c.MRB).toEqual([{ d: '2026-11-06', c: 9.5 }])
  })

  it('universe() lists only scored rows and flags missing regime', async () => {
    const u = await reader.universe()
    const row = u.data.rows.find((r) => r.symbol === 'MRA')
    expect(row).toMatchObject({
      convergence: 81,
      verdict: 'early',
      phase: 'improving',
      price: 22.05,
    })
    expect(u.data.rows.some((r) => r.symbol === 'MRB')).toBe(false)
    expect(u.data.sectors.find((s) => s.id === 'mr-thep')?.phase).toBe('improving')
    expect(u.data.regime).toBeNull()
    expect(u.meta.missing).toContain('regime')
  })

  it('sectors() lists sector slugs with their latest phase', async () => {
    const s = await reader.sectors()
    expect(s.find((x) => x.id === 'mr-thep')).toMatchObject({ name: 'Thép MR', phase: 'improving' })
  })
})

describe('review round 1 regressions', () => {
  it('R1: stage is the Vietnamese label, not the DB key', async () => {
    const row = (await reader.universe()).data.rows.find((r) => r.symbol === 'MRA')!
    expect(row.stage).toBe('Khởi sóng sớm')
  })

  it('R2: missing analyst fields stay missing instead of 0 / lagging', async () => {
    await seedSymbol(pool, { symbol: 'MRN', name: 'MR Null' }) // no sector → no wave
    await seedDaily(pool, 'MRN', [10000, 10100])
    await pool.query(
      `INSERT INTO mkt.scores_daily(symbol,d,tech,convergence,verdict,stage,model_version)
       VALUES('MRN','2026-11-06',45,45,'out','downtrend','test') ON CONFLICT DO NOTHING`,
    )
    const row = (await reader.universe()).data.rows.find((r) => r.symbol === 'MRN')!
    expect(row.scores).toEqual([45, null, null, null, null, null])
    expect(row.phase).toBeNull()
    expect(row.volX).toBeNull()
    expect(row.early).toBeNull()
    expect(row.stage).toBe('Xu hướng giảm')
  })

  it('R3: Free during a session gets the 1-minute close from 15 minutes ago', async () => {
    await seedSymbol(pool, { symbol: 'MRF' })
    await seedDaily(pool, 'MRF', [10000, 10000], '2026-11-06')
    const now = new Date('2026-11-09T03:00:00Z') // 10:00 VN
    await seedSnapshot(pool, { symbol: 'MRF', last: 12000, ref: 10000, ts: '2026-11-09T02:58:00Z' })
    await pool.query(
      `INSERT INTO mkt.ohlcv_1m(symbol,ts,o,h,l,c,v) VALUES
        ('MRF','2026-11-09T02:40:00Z',11000,11000,11000,11000,1),
        ('MRF','2026-11-09T02:50:00Z',11500,11500,11500,11500,1)`,
    )
    const free = await reader.quotes(['MRF'], { tier: 'free', now })
    expect(free.data[0]).toMatchObject({ price: 11, asOf: '2026-11-09' })
    expect(free.meta.freshness).toBe('delayed15')
    const pro = await reader.quotes(['MRF'], { tier: 'pro', now })
    expect(pro.data[0].price).toBe(12)
  })

  it('D1: Free gets no regime exposure and only Max gets sector foreign flows', async () => {
    await pool.query(
      `INSERT INTO mkt.market_regime(d,state,exposure_pct,distribution_days) VALUES('2026-11-06','correction',40,6)
       ON CONFLICT DO NOTHING`,
    )
    await pool.query(`UPDATE mkt.sector_waves SET foreign_net=1234 WHERE sector_code='MR01'`)
    const free = (await reader.universe({ tier: 'free' })).data
    expect(free.regime).toMatchObject({
      exposure: 0,
      exposureLock: { locked: true, upgrade: 'pro' },
    })
    expect(free.sectors.find((s) => s.id === 'mr-thep')).toMatchObject({
      foreignNet: 0,
      flowLock: { locked: true, upgrade: 'pro' },
    })
    const pro = (await reader.universe({ tier: 'pro' })).data
    expect(pro.regime).toMatchObject({ exposure: 40 })
    expect(pro.regime?.exposureLock).toBeFalsy()
    expect(pro.sectors.find((s) => s.id === 'mr-thep')).toMatchObject({
      foreignNet: 0,
      flowLock: { locked: true, upgrade: 'max' },
    })
    const max = (await reader.universe({ tier: 'max' })).data
    expect(max.sectors.find((s) => s.id === 'mr-thep')).toMatchObject({ foreignNet: 1234 })
  })
})

describe('gatewayReader', () => {
  it("reads quotes and search from E's Gateway routes and validates symbols with `unknown`", async () => {
    const meta = { freshness: 'closed', asOf: '2026-11-06', source: 'db', missing: [] }
    const json = vi.fn(async (path: string) =>
      path.startsWith('/internal/v1/quotes')
        ? {
            data: {
              items: [
                {
                  symbol: 'MRA',
                  name: 'GW',
                  exchange: 'HOSE',
                  sector: 'Thép',
                  price: 12.3,
                  change: 1,
                  ref: 12.18,
                  volume: 1,
                  ts: '2026-11-06T07:45:00Z',
                  source: 'eod',
                  vn30: false,
                },
              ],
              unknown: ['NOPE1'],
            },
            meta,
          }
        : {
            data: {
              items: [{ symbol: 'MRA', name: 'GW', exchange: 'HOSE', sector: '', vn30: false }],
            },
            meta,
          },
    )
    const r = gatewayReader({ json } as never, async () => ({ tier: 'free', user: '' }), reader)
    const q = await r.quotes(['MRA', 'NOPE1'])
    expect(json.mock.calls[0][0]).toBe('/internal/v1/quotes?symbols=MRA,NOPE1')
    expect(q.data).toEqual([
      expect.objectContaining({
        symbol: 'MRA',
        price: 12.3,
        sectorId: 'mr-thep',
        asOf: '2026-11-06',
      }),
    ])
    expect(q.meta.missing).toEqual(['quotes'])
    expect([...(await r.known(['MRA', 'NOPE1']))]).toEqual(['MRA'])
    expect(await r.search('gw', 5)).toEqual([{ symbol: 'MRA', name: 'GW', exchange: 'HOSE' }])
    expect(json.mock.calls.at(-1)?.[0]).toBe('/internal/v1/search?q=gw&limit=5')
  })
})
