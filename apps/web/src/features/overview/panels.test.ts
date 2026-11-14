import { describe, expect, it } from 'vitest'
import { heatmapCols } from './panels'

describe('heatmapCols', () => {
  it('picks the desktop column count that leaves the fewest empty cells, wider on ties', () => {
    expect(heatmapCols(24)).toBe(6)
    expect(heatmapCols(19)).toBe(5)
    expect(heatmapCols(20)).toBe(5)
    expect(heatmapCols(10)).toBe(5)
    expect(heatmapCols(16)).toBe(4)
    expect(heatmapCols(7)).toBe(4)
  })
})
