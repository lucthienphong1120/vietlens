import { describe, expect, it } from 'vitest'
import { arcPath, closedPath, dialAngle, fitSeries, polar, smoothPath, type Pt } from './curve'

const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)

describe('fitSeries', () => {
  it('spreads the values over the box: first on the left edge, last on the right', () => {
    const pts = fitSeries([10, 30, 20], 100, 40)
    expect(pts).toEqual([
      [0, 40],
      [50, 0],
      [100, 20],
    ])
  })

  it('stays in the box and puts a flat series on the middle line', () => {
    for (const [, y] of fitSeries([5, 5, 5, 5], 80, 20)) expect(y).toBe(10)
    for (const [x, y] of fitSeries([3, -9, 14, 2, 2, 40], 120, 30)) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(120)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(y).toBeLessThanOrEqual(30)
    }
  })

  it('needs two finite values', () => {
    expect(fitSeries([], 100, 40)).toEqual([])
    expect(fitSeries([7], 100, 40)).toEqual([])
    expect(fitSeries([1, Number.NaN, 3], 100, 40)).toEqual([])
  })
})

describe('smoothPath', () => {
  const pts: Pt[] = [
    [0, 10],
    [20, 0],
    [40, 30],
    [60, 12],
  ]

  it('passes through every point with one cubic per gap', () => {
    const d = smoothPath(pts)
    expect(d.startsWith('M0 10')).toBe(true)
    const segs = d.split('C').slice(1)
    expect(segs).toHaveLength(pts.length - 1)
    segs.forEach((seg, i) => {
      const n = nums(seg)
      expect(n.slice(-2)).toEqual(pts[i + 1])
    })
    expect(d).not.toMatch(/NaN|Infinity/)
  })

  it('is empty for fewer than two points', () => {
    expect(smoothPath([])).toBe('')
    expect(smoothPath([[1, 2]])).toBe('')
  })
})

describe('closedPath', () => {
  it('closes a smooth loop through every point', () => {
    const pts: Pt[] = [
      [0, -10],
      [10, 0],
      [0, 10],
      [-10, 0],
    ]
    const d = closedPath(pts)
    expect(d.startsWith('M0 -10')).toBe(true)
    expect(d.endsWith('Z')).toBe(true)
    expect(d.split('C').slice(1)).toHaveLength(pts.length)
    expect(closedPath(pts.slice(0, 2))).toBe('')
  })
})

describe('polar / arcPath / dialAngle', () => {
  it('0° is twelve o’clock and angles run clockwise', () => {
    const [x0, y0] = polar(50, 50, 40, 0)
    expect([x0, y0]).toEqual([50, 10])
    const [x1, y1] = polar(50, 50, 40, 90)
    expect(x1).toBeCloseTo(90, 6)
    expect(y1).toBeCloseTo(50, 6)
  })

  it('an arc starts and ends on the circle at its two angles', () => {
    const d = arcPath(50, 50, 40, -90, 90)
    const n = nums(d)
    // M x y A r r 0 large sweep x y
    expect(n.slice(0, 2)).toEqual([10, 50])
    expect(n.slice(-2)).toEqual([90, 50])
    expect(d).toMatch(/^M[\d. -]+A40 40 0 0 1 /)
    // more than half a turn takes the large arc
    expect(arcPath(0, 0, 10, -120, 120)).toMatch(/A10 10 0 1 1 /)
  })

  it('dialAngle is the middle of each of n equal zones', () => {
    expect([0, 1, 2, 3].map((i) => dialAngle(i, 4))).toEqual([-67.5, -22.5, 22.5, 67.5])
    expect(dialAngle(0, 1)).toBe(0)
    // out-of-range zones clamp to the first / last
    expect(dialAngle(-3, 4)).toBe(-67.5)
    expect(dialAngle(9, 4)).toBe(67.5)
  })
})
