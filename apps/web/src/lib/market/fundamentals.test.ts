import { describe, expect, it } from 'vitest'
import { fundamentalsFor, QUARTERS } from './fundamentals'
import { snapshotRows } from './snapshot'

const row = (symbol: string) => {
  const r = snapshotRows.find((x) => x.symbol === symbol)
  if (!r) throw new Error(`missing ${symbol}`)
  return r
}

describe('fundamentals fixture', () => {
  it('covers every snapshot row with 8 quarters and finite ratios', () => {
    for (const r of snapshotRows) {
      const f = fundamentalsFor(r)
      expect(f.quarters).toEqual(QUARTERS)
      expect(f.revenue).toHaveLength(8)
      expect(f.profit).toHaveLength(8)
      for (const v of [f.pe, f.pb, f.roe, f.roa, f.de, f.netM, f.revG, f.epsG])
        expect(Number.isFinite(v)).toBe(true)
      expect(f.roe).toBeGreaterThanOrEqual(3.5)
      expect(f.roe).toBeLessThanOrEqual(29)
      expect(f.grossM === null).toBe(f.fin)
    }
  })
  it('is deterministic per symbol', () => {
    expect(fundamentalsFor(row('HPG'))).toBe(fundamentalsFor(row('HPG')))
  })
  it('uses published quarterly figures where the company fixture has them', () => {
    const f = fundamentalsFor(row('SSI'))
    expect(f.revenue[7]).toBe(2795)
    expect(f.profit[7]).toBe(862)
    expect(f.pe).toBe(18.6)
  })
  it('keeps a thin-margin steel maker below the sector leader on ROE', () => {
    expect(fundamentalsFor(row('HSG')).roe).toBeLessThan(fundamentalsFor(row('HPG')).roe)
  })
})
