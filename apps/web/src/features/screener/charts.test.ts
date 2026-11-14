import { describe, expect, it } from 'vitest'
import { barIso, boxStart, markIndices, placeLabels, scale } from './charts'

// Bars as the web gets them from getBars: d = dd/mm, y = year, m = 0-based month.
const bar = (d: string, y: number, m: number) => ({ d, y, m, o: 1, h: 1, l: 1, c: 1, v: 1 })
const bars = [
  bar('30/12', 2025, 11),
  bar('02/01', 2026, 0),
  bar('05/01', 2026, 0),
  bar('06/01', 2026, 0),
  bar('09/01', 2026, 0),
]

describe('barIso', () => {
  it('barIso builds yyyy-mm-dd', () => {
    expect(barIso(bars[0])).toBe('2025-12-30')
    expect(barIso(bars[1])).toBe('2026-01-02')
  })
})

describe('boxStart', () => {
  it('boxStart finds the first bar on or after box.from', () => {
    expect(boxStart(bars, '2026-01-05')).toBe(2)
    expect(boxStart(bars, '2026-01-03')).toBe(2) // from is a non-session day
    expect(boxStart(bars, '2020-01-01')).toBe(0)
    expect(boxStart(bars, '2026-02-01')).toBe(-1) // nothing on or after
  })
})

describe('markIndices', () => {
  it('markIndices skips dates outside the bars', () => {
    expect(markIndices(bars, ['2026-01-06', '2019-01-01', '2025-12-30', '2026-01-07'])).toEqual([
      0, 3,
    ])
    expect(markIndices(bars, [])).toEqual([])
  })
})

describe('scale', () => {
  it('scale clamps', () => {
    const sx = scale(0, 10, 100, 200)
    expect(sx(5)).toBe(150)
    expect(sx(-3)).toBe(100)
    expect(sx(99)).toBe(200)
    const sy = scale(0, 10, 200, 100) // inverted axis (SVG y)
    expect(sy(0)).toBe(200)
    expect(sy(10)).toBe(100)
    expect(sy(50)).toBe(100)
  })
})

describe('placeLabels', () => {
  type Lab = { x: number; y: number; a: 'start' | 'end' | 'middle' }
  const id = (v: number) => v
  const pt = (name: string, x: number, y: number, extra = {}) => ({
    id: name,
    x,
    y,
    r: 5,
    ...extra,
  })
  const tw = (name: string) => name.length * 6.6
  /** Label rectangle from the text anchor; a little narrower in y than the real text box. */
  const rect = (name: string, l: Lab) => {
    const x0 = l.a === 'start' ? l.x : l.a === 'end' ? l.x - tw(name) : l.x - tw(name) / 2
    return { x0, x1: x0 + tw(name), y0: l.y - 9, y1: l.y + 2 }
  }
  const hit = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) =>
    a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0

  it('placeLabels avoids overlap', () => {
    const pts = [
      pt('AAA', 300, 100),
      pt('BBB', 312, 104),
      pt('CCC', 324, 100),
      pt('DDD', 306, 112),
      pt('EEE', 600, 200),
    ]
    const out = placeLabels(pts, id, id, 720)
    expect(out.map((p) => p.id).sort()).toEqual(['AAA', 'BBB', 'CCC', 'DDD', 'EEE'])
    const labelled = out.filter((p) => p.lab)
    expect(labelled.length).toBeGreaterThan(1)
    const rects = labelled.map((p) => ({ id: p.id, r: rect(p.id, p.lab as Lab) }))
    for (const a of rects) {
      // inside the plot width
      expect(a.r.x0).toBeGreaterThanOrEqual(0)
      expect(a.r.x1).toBeLessThanOrEqual(720)
      for (const b of rects) if (a.id < b.id) expect(hit(a.r, b.r), `${a.id}/${b.id}`).toBe(false)
      // and never on top of a dot
      for (const p of pts) {
        const dot = { x0: p.x - p.r, x1: p.x + p.r, y0: p.y - p.r, y1: p.y + p.r }
        expect(hit(a.r, dot), `${a.id} on dot ${p.id}`).toBe(false)
      }
    }
    // an isolated point always gets its label
    expect(out.find((p) => p.id === 'EEE')!.lab).toBeTruthy()
  })

  it('placeLabels keeps a point near the left edge inside the plot', () => {
    const [p] = placeLabels([pt('VNM', 2, 100)], id, id, 720)
    const r = rect('VNM', p.lab as Lab)
    expect(r.x0).toBeGreaterThanOrEqual(0)
  })

  it('placeLabels gives up on a pile instead of overlapping, and favours the non-dim point', () => {
    const pile = Array.from({ length: 12 }, (_, i) =>
      pt(i === 7 ? 'TOP' : `D${String(i).padStart(2, '0')}`, 300, 100, { dim: i !== 7 }),
    )
    const out = placeLabels(pile, id, id, 720)
    expect(out.length).toBe(12)
    expect(out.find((p) => p.id === 'TOP')!.lab).toBeTruthy()
    const labelled = out.filter((p) => p.lab)
    expect(labelled.length).toBeLessThan(12)
    const rects = labelled.map((p) => ({ id: p.id, r: rect(p.id, p.lab as Lab) }))
    for (const a of rects) for (const b of rects) if (a.id < b.id) expect(hit(a.r, b.r)).toBe(false)
  })
})
