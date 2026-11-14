import { describe, expect, it } from 'vitest'
import { baseLegs } from './accBase'

// Measurements only (docs/14 §6): legs from the base high, no "VCP" label.
type B = { h: number; l: number; c: number; v: number }
const mk = (h: number, l = h, v = 1): B => ({ h, l, c: h, v })
// `len` flat bars at 50 (h=l=50), then `over` replaces bars at given indices.
const flat = (len: number, over: Record<number, B> = {}) =>
  Array.from({ length: len }, (_, i) => over[i] ?? mk(50))
// Starts at 100, then for each low: a bar at the low and a bar back at 100. Every step is a
// move of >= 3%, so each low is one confirmed leg from the 100 high.
const legsFrom = (lows: number[]): B[] => [mk(100), ...lows.flatMap((l) => [mk(l), mk(100)])]

describe('baseLegs base start', () => {
  it('starts at the highest high of the 60 bars before the box, latest on ties', () => {
    // b0 = 80: the window is idx 20..80. idx 19 (200) is outside; idx 20 and 40 tie at 150 -> 40;
    // idx 90 (300) is after the box and ignored.
    const bars = flat(100, { 19: mk(200, 50), 20: mk(150, 50), 40: mk(150, 50), 90: mk(300, 50) })
    expect(baseLegs(bars, 80)!.start).toBe(40)
  })

  it("includes the box's first day in the search", () => {
    const bars = flat(100, { 30: mk(150, 50), 80: mk(160, 50) })
    expect(baseLegs(bars, 80)!.start).toBe(80)
  })

  it('short history starts at 0 and sets short', () => {
    const r = baseLegs(flat(30, { 3: mk(70, 50) }), 10)!
    expect(r.start).toBe(3)
    expect(r.short).toBe(true)
  })

  it('exactly 60 bars before the box is not short and still reaches idx 0', () => {
    const bars = flat(100, { 0: mk(70, 50) })
    const r = baseLegs(bars, 60)!
    expect(r.start).toBe(0)
    expect(r.short).toBe(false)
    expect(baseLegs(bars, 59)!.short).toBe(true)
  })

  it('b0 < 0 (box start missing) gives null', () => {
    expect(baseLegs(flat(30), -1)).toBeNull()
  })

  it('flat series has no legs, zero contractions, and starts at the latest tied high', () => {
    const r = baseLegs(flat(30), 10)!
    expect(r.start).toBe(10)
    expect(r.legs).toEqual([])
    expect(r.contractions).toBe(0)
    expect(r.smaller).toBe(0)
  })
})

describe('baseLegs zigzag legs', () => {
  it('lists legs with depth and mean volume, high to low inclusive', () => {
    // idx: 0:100 v10, 1:90 v20 (confirms the 100 high), 2:95 v30 (confirms the 90 low), 3:100 v40,
    // 4:94 v50 (confirms high), 5:97 v60 (97 >= 94*1.03 confirms low), 6:100 v70,
    // 7:96 v80 (confirms high), 8:99 v90 (99 >= 96*1.03 = 98.88 confirms low).
    const bars = [
      mk(100, 100, 10),
      mk(90, 90, 20),
      mk(95, 95, 30),
      mk(100, 100, 40),
      mk(94, 94, 50),
      mk(97, 97, 60),
      mk(100, 100, 70),
      mk(96, 96, 80),
      mk(99, 99, 90),
    ]
    const r = baseLegs(bars, 0)!
    expect(r.start).toBe(0)
    expect(r.legs).toHaveLength(3)
    const [a, b, c] = r.legs
    expect([a.hi, a.lo, a.iHi, a.iLo]).toEqual([100, 90, 0, 1])
    expect(a.depth).toBeCloseTo(-0.1, 10)
    expect(a.vol).toBeCloseTo(15, 10) // mean(10,20)
    expect([b.hi, b.lo, b.iHi, b.iLo]).toEqual([100, 94, 3, 4])
    expect(b.depth).toBeCloseTo(94 / 100 - 1, 10)
    expect(b.vol).toBeCloseTo(45, 10) // mean(40,50)
    expect([c.hi, c.lo, c.iHi, c.iLo]).toEqual([100, 96, 6, 7])
    expect(c.depth).toBeCloseTo(96 / 100 - 1, 10)
    expect(c.vol).toBeCloseTo(75, 10) // mean(70,80)
    expect([a.open, b.open, c.open]).toEqual([false, false, false])
  })

  it('a leg runs on the high/low of the bars, not the close', () => {
    // 100 high, then a bar with l=90 but c=99: the low of the bar counts.
    const bars = [mk(100), { h: 99, l: 90, c: 99, v: 1 }, mk(95)]
    const r = baseLegs(bars, 0)!
    expect(r.legs[0].lo).toBe(90)
    expect(r.legs[0].iLo).toBe(1)
  })

  it('ignores swings under 3%', () => {
    const r = baseLegs([mk(100), mk(98), mk(100), mk(97.1), mk(100)], 0)!
    expect(r.legs).toEqual([])
    expect(r.contractions).toBe(0)
  })

  it('a trailing decline past 3% that is not yet confirmed is an open leg', () => {
    // 100 -> 98 -> 96 -> 95 and the series ends. 96 is past -3%, so one open leg to the low so far.
    const r = baseLegs([mk(100, 100, 10), mk(98, 98, 20), mk(96, 96, 30), mk(95, 95, 40)], 0)!
    expect(r.legs).toHaveLength(1)
    const [l] = r.legs
    expect(l.open).toBe(true)
    expect([l.hi, l.lo, l.iHi, l.iLo]).toEqual([100, 95, 0, 3])
    expect(l.depth).toBeCloseTo(-0.05, 10)
    expect(l.vol).toBeCloseTo(25, 10) // mean(10,20,30,40)
  })

  it('an open leg follows confirmed ones and counts in the contractions', () => {
    // leg 1 closed (-10%), then 100 -> 95 (-5%) still open.
    const r = baseLegs([mk(100), mk(90), mk(100), mk(95)], 0)!
    expect(r.legs.map((l) => l.open)).toEqual([false, true])
    expect(r.legs[1].depth).toBeCloseTo(-0.05, 10)
    expect(r.contractions).toBe(1)
  })

  it('a decline under 3% at the end is not a leg', () => {
    expect(baseLegs([mk(100), mk(99), mk(98)], 0)!.legs).toEqual([])
  })
})

describe('baseLegs contractions', () => {
  it('contractions count the trailing run of shrinking depths', () => {
    // depths -10%, -6%, -4%: two steps in a row, each smaller than the one before.
    const r = baseLegs(legsFrom([90, 94, 96]), 0)!
    expect(r.legs.map((l) => Math.round(l.depth * 100))).toEqual([-10, -6, -4])
    expect(r.contractions).toBe(2)
    expect(r.smaller).toBe(2)
  })

  it('smaller counts all shrinking pairs, contractions only the trailing run', () => {
    // lows 90, 94, 92, 95 -> depths 10, 6, 8, 5%. Pairs: 6<10 yes, 8<6 no, 5<8 yes -> smaller = 2.
    // The run ending at the last leg is just 5<8 -> 1.
    const r = baseLegs(legsFrom([90, 94, 92, 95]), 0)!
    expect(r.legs).toHaveLength(4)
    expect(r.smaller).toBe(2)
    expect(r.contractions).toBe(1)
  })

  it('a last leg that is deeper than the one before gives 0 contractions', () => {
    // depths 6, 4, 9%: 4<6 counts in smaller, but the run ending at 9% is broken.
    const r = baseLegs(legsFrom([94, 96, 91]), 0)!
    expect(r.smaller).toBe(1)
    expect(r.contractions).toBe(0)
  })

  it('a single leg has no contraction', () => {
    const r = baseLegs(legsFrom([90]), 0)!
    expect(r.legs).toHaveLength(1)
    expect(r.contractions).toBe(0)
    expect(r.smaller).toBe(0)
  })

  it('equal depths are not a contraction', () => {
    const r = baseLegs(legsFrom([94, 94]), 0)!
    expect(r.contractions).toBe(0)
    expect(r.smaller).toBe(0)
  })
})
