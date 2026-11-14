import { describe, expect, it } from 'vitest'
import { closeVsPoc, pocPrice, volumeProfile } from './accProfile'

// Tiny hand-computed bars. Range [100,104] with 4 bins gives step 1: bin i covers [100+i, 101+i).
type B = { h: number; l: number; c: number; v: number }
const bar = (h: number, l: number, v: number, c = (h + l) / 2): B => ({ h, l, c, v })
// A zero-range bar sitting in the middle of bin `i` (lo = 0, step 1): puts all of `v` there.
const inBin = (i: number, v: number): B => bar(i + 0.5, i + 0.5, v)

describe('volumeProfile bins', () => {
  it("spreads a bar's volume across bins by overlap", () => {
    // 100 over [101,103] = 50 in bin 1 + 50 in bin 2; 40 over [100,104] = 10 per bin.
    const p = volumeProfile([bar(103, 101, 100), bar(104, 100, 40)], 100, 104, 4)!
    expect(p.bins).toHaveLength(4)
    ;[10, 60, 60, 10].forEach((v, i) => expect(p.bins[i]).toBeCloseTo(v, 10))
    expect(p.total).toBeCloseTo(140, 10)
    expect(p.lo).toBe(100)
    expect(p.step).toBeCloseTo(1, 10)
  })

  it('a bar covering part of a bin only fills that share of the bin', () => {
    // [100.5, 101.5] with v=10: half in bin 0, half in bin 1.
    const p = volumeProfile([bar(101.5, 100.5, 10)], 100, 104, 4)!
    expect(p.bins[0]).toBeCloseTo(5, 10)
    expect(p.bins[1]).toBeCloseTo(5, 10)
    expect(p.bins[2]).toBeCloseTo(0, 10)
  })

  it('defaults to 28 bins', () => {
    const p = volumeProfile([bar(10, 5, 1)], 0, 28)!
    expect(p.bins).toHaveLength(28)
    expect(p.step).toBeCloseTo(1, 10)
  })

  it('h==l puts all volume in the close bin', () => {
    const p = volumeProfile([bar(102.5, 102.5, 30, 102.5)], 100, 104, 4)!
    expect(p.bins).toEqual([0, 0, 30, 0])
  })

  it('h==l at the top edge of the range lands in the last bin, not out of range', () => {
    const p = volumeProfile([bar(104, 104, 30, 104)], 100, 104, 4)!
    expect(p.bins).toEqual([0, 0, 0, 30])
  })

  it('skips v=0 bars and returns null when total volume is 0', () => {
    const p = volumeProfile([bar(104, 100, 0), bar(103, 103, 20, 103)], 100, 104, 4)!
    expect(p.total).toBe(20)
    expect(p.bins).toEqual([0, 0, 0, 20])
    expect(volumeProfile([bar(104, 100, 0), bar(103, 101, 0)], 100, 104, 4)).toBeNull()
    expect(volumeProfile([], 100, 104, 4)).toBeNull()
  })
})

describe('volumeProfile POC and value area', () => {
  it('POC is the max bin, lowest index on a tie', () => {
    const p = volumeProfile([bar(103, 101, 100), bar(104, 100, 40)], 100, 104, 4)!
    expect(p.bins[1]).toBeCloseTo(p.bins[2], 10)
    expect(p.poc).toBe(1)
    const q = volumeProfile([inBin(0, 5), inBin(3, 9), inBin(2, 4)], 0, 4, 4)!
    expect(q.poc).toBe(3)
  })

  it('value area expands toward the larger neighbour until >= 70%', () => {
    // bins [30,35,40,5,0], total 110, need 77. POC 2 (40); below 35 > above 5 -> 75 (<77);
    // below 30 > above 5 -> 105. Value area = bins 0..2.
    const p = volumeProfile([inBin(0, 30), inBin(1, 35), inBin(2, 40), inBin(3, 5)], 0, 5, 5)!
    expect(p.total).toBe(110)
    expect(p.poc).toBe(2)
    expect(p.va).toEqual([0, 2])
  })

  it('value area stops as soon as 70% is reached', () => {
    // bins [5,10,40,30,15], total 100. POC 2 (40); above 30 > below 10 -> 70 = 70%. Stop: bins 2..3.
    const p = volumeProfile(
      [inBin(0, 5), inBin(1, 10), inBin(2, 40), inBin(3, 30), inBin(4, 15)],
      0,
      5,
      5,
    )!
    expect(p.va).toEqual([2, 3])
  })

  it('a tie between neighbours goes above', () => {
    // bins [0,30,40,30,0], total 100. POC 2; below 30 = above 30 -> take above -> 70. Bins 2..3.
    const p = volumeProfile([inBin(1, 30), inBin(2, 40), inBin(3, 30)], 0, 5, 5)!
    expect(p.va).toEqual([2, 3])
  })

  it('value area stops at the range edges and keeps growing on the side that is left', () => {
    // bins [30,0,0,0,40], total 70, need 49. POC 4 (40) is at the top edge, so only below is left:
    // bins 3,2,1 add 0, then bin 0 adds 30 -> 70. Bins 0..4.
    const p = volumeProfile([inBin(0, 30), inBin(4, 40)], 0, 5, 5)!
    expect(p.poc).toBe(4)
    expect(p.va).toEqual([0, 4])
  })

  it('a POC holding 70% alone is the whole value area', () => {
    const p = volumeProfile([inBin(2, 80), inBin(0, 20)], 0, 5, 5)!
    expect(p.va).toEqual([2, 2])
  })
})

describe('pocPrice and closeVsPoc', () => {
  it('POC price is the bin midpoint', () => {
    // bin 2 of 100..104 is [102,103), midpoint 102.5.
    const q = volumeProfile(
      [bar(102.5, 102.5, 50, 102.5), bar(101.5, 101.5, 10, 101.5)],
      100,
      104,
      4,
    )!
    expect(q.poc).toBe(2)
    expect(pocPrice(q)).toBeCloseTo(102.5, 10)
  })

  it('close vs POC is close / POC midpoint - 1', () => {
    const q = volumeProfile([bar(102.5, 102.5, 50, 102.5)], 100, 104, 4)!
    expect(closeVsPoc(q, 105)).toBeCloseTo(105 / 102.5 - 1, 10)
    expect(closeVsPoc(q, 100)).toBeCloseTo(100 / 102.5 - 1, 10)
    expect(closeVsPoc(q, 102.5)).toBeCloseTo(0, 10)
  })
})
