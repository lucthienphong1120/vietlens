import { describe, expect, it } from 'vitest'
import { snapshotRows } from '../../lib/market/snapshot'
import { demoWorkspace, type JournalNote } from '../../lib/workspace'
import { critique, isBreached, journalStats, rewardRisk } from './thesis'

const row = (s: string) => snapshotRows.find((r) => r.symbol === s)!
const note = (o: Partial<JournalNote>): JournalNote => ({
  ...demoWorkspace().journal[0],
  ...o,
})

describe('thesis helpers', () => {
  it('computes R:R only for a consistent plan', () => {
    expect(rewardRisk(30, 28, 36)).toBeCloseTo(3)
    expect(rewardRisk(30, 31, 36)).toBeNull()
    expect(rewardRisk(30, null, 36)).toBeNull()
  })
  it('flags an open thesis whose stop is hit, never a closed one', () => {
    expect(isBreached(note({ status: 'Đã vào lệnh', stop: 30 }), 29.9)).toBe(true)
    expect(isBreached(note({ status: 'Đã vào lệnh', stop: 30 }), 30.1)).toBe(false)
    expect(isBreached(note({ status: 'Đã đóng', stop: 30 }), 20)).toBe(false)
    expect(isBreached(note({ status: 'Đang theo dõi', stop: null }), 1)).toBe(false)
  })
  it('critiques against sector phase, pivot, R:R and convergence', () => {
    const items = critique(row('KDH'), 32.4, 30.2, 37)
    expect(items.map((i) => i.k)).toEqual(['Ngành', 'Điểm mua', 'Lợi nhuận / rủi ro', 'Hội tụ'])
    expect(items[0].ok).toBe(false) // BĐS Ngoài sóng
    expect(items[1].ok).toBe(false) // no pivot
    expect(items[2].ok).toBe(true) // 4.6 / 2.2 ≈ 2.09
    expect(critique(undefined, 1, 1, 1)).toEqual([])
  })
  it('summarises the demo closed theses', () => {
    const s = journalStats(demoWorkspace().journal)
    expect(s.closed).toBe(3)
    expect(s.wins).toBe(2)
    expect(s.avgLoss).toBeCloseTo(-6.8)
    expect(s.byTag.find((t) => t.tag === 'Bắt đáy')?.avg).toBeCloseTo(-6.8)
  })
})
