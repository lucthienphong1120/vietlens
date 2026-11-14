import { describe, expect, it } from 'vitest'
import { allocPlan, positionSize, SECTOR_CAP } from './allocation'
import { snapshotRows, snapshotSectors } from './market/snapshot'

describe('regime allocation', () => {
  it('only funds leading/improving sectors, caps each and keeps the rest in cash', () => {
    const { alloc, cash } = allocPlan(snapshotSectors, snapshotRows, 85)
    expect(alloc.length).toBeGreaterThan(0)
    for (const a of alloc) {
      expect(['leading', 'improving']).toContain(a.sector.phase)
      expect(a.weight).toBeLessThanOrEqual(SECTOR_CAP)
      for (const p of a.picks) expect(p.sectorId).toBe(a.sector.id)
    }
    expect(cash).toBeGreaterThanOrEqual(15 - 1e-9)
  })
  it('puts everything in cash when exposure is 0', () => {
    const { alloc, cash } = allocPlan(snapshotSectors, snapshotRows, 0)
    expect(alloc.every((a) => a.weight === 0)).toBe(true)
    expect(cash).toBe(100)
  })
})

describe('fixed-risk position size', () => {
  it('rounds down to a 100-share lot', () => {
    // 500tr × 1% = 5tr risk; 2.65k ₫/share → 1.886 → 1.800 shares
    expect(positionSize(500_000_000, 1, 34.85, 32.2).shares).toBe(1800)
  })
  it('returns zero for an invalid stop', () => {
    expect(positionSize(500_000_000, 1, 30, 31).shares).toBe(0)
  })
})
