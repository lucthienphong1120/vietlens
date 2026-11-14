import { describe, expect, it } from 'vitest'
import { radarAxes } from './RadarScore'

// N4: an analyst without data is no vertex of the shape (not a point at 0).
describe('radarAxes', () => {
  it('skips missing axes', () => {
    expect(radarAxes([80, 0, 60, 70, 50, 40], [1])).toEqual([
      [0, 80],
      [2, 60],
      [3, 70],
      [4, 50],
      [5, 40],
    ])
    expect(radarAxes([10, 20], [])).toEqual([
      [0, 10],
      [1, 20],
    ])
  })
})
