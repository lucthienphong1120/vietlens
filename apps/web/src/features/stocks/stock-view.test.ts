import { describe, it, expect } from 'vitest'
import { TIERS } from '../../lib/domain'
import { snapshotSource } from '../../lib/market/snapshot'
import type { Bar } from '../../lib/market/types'
import {
  headerQuote,
  peerRows,
  rowQuote,
  shapeForTier,
  sliceBars,
  splitLead,
  viewClosedAt,
} from './stock-view'

const bar = (i: number): Bar => ({ d: '01/01', y: 2020, m: 0, o: i, h: i, l: i, c: i, v: i })
const barsView = (n: number) => ({
  data: Array.from({ length: n }, (_, i) => bar(i)),
  meta: { freshness: 'closed' as const, asOf: '2026-11-06', source: 'snapshot', missing: [] },
})

describe('stock page shaping', () => {
  // T10: the locked block follows packages/contracts/canonical/locked.schema.json ({ locked, upgrade }).
  it('free plan is locked with upgrade pro', async () => {
    const v = await snapshotSource.stock('SSI', { tier: 'free' })
    expect(v!.data.plan).toEqual({ locked: true, upgrade: 'pro' })
  })

  it('limits chart history by tier', () => {
    const free = sliceBars(barsView(2600), 'free')
    const pro = sliceBars(barsView(2600), 'pro')
    expect(free.data.length).toBeLessThanOrEqual(TIERS.free.chartYears * 250 + 60)
    expect(pro.data.length).toBeGreaterThan(free.data.length)
  })

  it('limits BCTC quarters by tier', async () => {
    const v = (await snapshotSource.stock('SSI', { tier: 'pro' }))!.data
    expect(shapeForTier(v, 'free').company!.financials.quarters).toHaveLength(4)
    expect(shapeForTier(v, 'pro').company!.financials.quarters.length).toBeGreaterThan(4)
  })

  it('splits the invalidation line out of the lead', () => {
    const { thesis, invalid } = splitLead(['a', 'Luận điểm sai nếu giá đóng cửa dưới 32.20.'])
    expect(thesis).toEqual(['a'])
    expect(invalid).toBe('Giá đóng cửa dưới 32.20.')
  })
})

describe('stock header follows the loader view', () => {
  const view = (source: string) => ({
    data: { price: 21.2, change: -1.4 },
    meta: { freshness: 'closed' as const, asOf: '2026-11-06T00:00:00Z', source, missing: [] },
  })
  const ticker = { p: 27.35, c: 2.82 } // snapshot-seeded client quote

  it('header uses the gateway quote, not the live ticker, for db views', () => {
    expect(headerQuote(view('db'), ticker)).toEqual({ p: 21.2, c: -1.4 })
  })

  it('snapshot views keep the live quote', () => {
    expect(headerQuote(view('snapshot'), ticker)).toEqual(ticker)
    expect(headerQuote(view('snapshot'), undefined)).toEqual({ p: 21.2, c: -1.4 })
  })

  it('closing date comes from the db view asOf', () => {
    expect(viewClosedAt(view('db').meta)).toBe('06/11')
    expect(viewClosedAt(view('snapshot').meta)).toBeUndefined()
  })
})

// R13: a quota-locked stock has no scores, so it must not be ranked among its peers.
describe('peerRows', () => {
  const row = (symbol: string, convergence: number) => ({ symbol, convergence }) as never
  it('ranks self with its peers by convergence', () => {
    const r = peerRows(row('AAA', 50), [row('BBB', 80), row('CCC', 20)], false)
    expect(r.map((x: { symbol: string }) => x.symbol)).toEqual(['BBB', 'AAA', 'CCC'])
  })
  it('leaves a quota-locked self out', () => {
    const r = peerRows(row('AAA', 0), [row('BBB', 80)], true)
    expect(r.map((x: { symbol: string }) => x.symbol)).toEqual(['BBB'])
  })
})

// V1: the client demo ticker must not overwrite Gateway (db) prices.
describe('rowQuote', () => {
  const row = { price: 20.4, change: 0 }
  it('db rows keep their own price', () => {
    expect(rowQuote(row, { p: 34.85, c: 4.18 }, 'db')).toEqual({ p: 20.4, c: 0 })
  })
  it('snapshot rows follow the demo ticker', () => {
    expect(rowQuote(row, { p: 34.85, c: 4.18 }, 'snapshot')).toEqual({ p: 34.85, c: 4.18 })
    expect(rowQuote(row, undefined, 'snapshot')).toEqual({ p: 20.4, c: 0 })
  })
})

// V6: "Tỷ trọng gợi ý: —" from scores_daily.plan is no size, not NaN or 0.
describe('parsePlan size', () => {
  it('— parses to null', async () => {
    const { parsePlan } = await import('../../lib/market/plan')
    const plan = parsePlan([
      { label: 'Vùng mua', value: '11.15 – 11.45' },
      { label: 'Tỷ trọng gợi ý', value: '—' },
    ])
    expect(plan?.size).toBeNull()
    expect(parsePlan([{ label: 'Tỷ trọng gợi ý', value: '9% vốn' }])?.size).toBe(9)
  })
})
