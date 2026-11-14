import { describe, expect, it } from 'vitest'
import { bollinger, mcdx, parabolicSar, toTime } from './indicators'

describe('chart indicators', () => {
  it('toTime builds ISO date', () => {
    expect(toTime({ d: '05/03', y: 2026, m: 2, o: 1, h: 1, l: 1, c: 1, v: 0 })).toBe('2026-03-05')
  })

  it('bollinger bands match hand-computed values', () => {
    const c = [1, 2, 3, 4, 5]
    const b = bollinger(c, 5, 2)
    expect(b.mid.slice(0, 4)).toEqual([null, null, null, null])
    expect(b.mid[4]).toBeCloseTo(3)
    // population stdev of 1..5 = sqrt(2)
    expect(b.upper[4]).toBeCloseTo(3 + 2 * Math.SQRT2)
    expect(b.lower[4]).toBeCloseTo(3 - 2 * Math.SQRT2)
  })

  it('SAR flips on trend reversal', () => {
    const up = [10, 11, 12, 13, 14, 15]
    const down = [13, 11, 9, 7, 5]
    const h = [...up, ...down].map((x) => x + 0.5)
    const l = [...up, ...down].map((x) => x - 0.5)
    const s = parabolicSar(h, l)
    expect(s).toHaveLength(h.length)
    expect(s[0]).toBeNull()
    // in the uptrend SAR sits below the low
    expect(s[4]!).toBeLessThan(l[4])
    // after the drop SAR sits above the high
    expect(s[h.length - 1]!).toBeGreaterThan(h[h.length - 1])
  })

  it('mcdx clamps to 0..20', () => {
    const rising = Array.from({ length: 120 }, (_, i) => 10 + i)
    const falling = Array.from({ length: 120 }, (_, i) => 200 - i)
    const r = mcdx(rising)
    const f = mcdx(falling)
    const last = r.banker.length - 1
    expect(r.banker[last]).toBe(20)
    expect(r.hot[last]).toBe(20)
    expect(f.banker[last]).toBe(0)
    expect(f.hot[last]).toBe(0)
    expect(r.retail[last]).toBe(20)
    for (const v of [...r.banker, ...f.hot]) if (v != null) expect(v).toBeGreaterThanOrEqual(0)
  })
})
