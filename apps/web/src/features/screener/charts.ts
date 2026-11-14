/** Pure geometry and date helpers of the screener charts (ScrCandles, ScrScatter). */
import { clamp } from '../../lib/format'
import type { Bar } from '../../lib/market/types'

/** Bars from getBars carry d = dd/mm and y = year; the server speaks yyyy-mm-dd. */
export const barIso = (b: Pick<Bar, 'd' | 'y'>) => `${b.y}-${b.d.slice(3, 5)}-${b.d.slice(0, 2)}`

/** Index of the first bar on or after `fromIso`, or -1. */
export const boxStart = (bars: Pick<Bar, 'd' | 'y'>[], fromIso: string) =>
  bars.findIndex((b) => barIso(b) >= fromIso)

/** Bar indices (ascending) of the given dates; dates outside the bars are skipped. */
export function markIndices(bars: Pick<Bar, 'd' | 'y'>[], isoDates: string[]) {
  const at = new Map(bars.map((b, i) => [barIso(b), i]))
  return isoDates
    .map((d) => at.get(d))
    .filter((i): i is number => i != null)
    .sort((a, b) => a - b)
}

/** Linear map [min, max] → [a, b], clamped to the domain. */
export const scale = (min: number, max: number, a: number, b: number) => (v: number) =>
  a + ((clamp(v, min, max) - min) / (max - min || 1)) * (b - a)

export interface LabelPoint {
  id: string
  x: number
  y: number
  r: number
  dim?: boolean
}
export interface Label {
  x: number
  y: number
  a: 'start' | 'end' | 'middle'
}
type Box = { x0: number; x1: number; y0: number; y1: number }

/**
 * Prototype label placement: dots first, then each label tries right, left, above, below
 * of its dot and is dropped when none fits inside [0, W] without touching a dot or a label.
 * Non-dim and bigger points are placed first. `sx`/`sy` map the point's data x/y to pixels.
 */
export function placeLabels<P extends LabelPoint>(
  points: P[],
  sx: (v: number) => number,
  sy: (v: number) => number,
  W: number,
): (P & { lab?: Label })[] {
  const placed: Box[] = []
  const fits = (b: Box) =>
    b.x0 >= 0 &&
    b.x1 <= W &&
    b.y0 >= 0 &&
    !placed.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0)
  const order = points.slice().sort((a, b) => (a.dim ? 1 : 0) - (b.dim ? 1 : 0) || b.r - a.r)
  for (const p of order) {
    const cx = sx(p.x)
    const cy = sy(p.y)
    placed.push({ x0: cx - p.r, x1: cx + p.r, y0: cy - p.r, y1: cy + p.r })
  }
  return order.map((p) => {
    const cx = sx(p.x)
    const cy = sy(p.y)
    const tw = p.id.length * 6.6
    const opts: (Label & { b: Box })[] = [
      {
        x: cx + p.r + 4,
        y: cy + 3.5,
        a: 'start',
        b: { x0: cx + p.r + 3, x1: cx + p.r + 5 + tw, y0: cy - 6, y1: cy + 6 },
      },
      {
        x: cx - p.r - 4,
        y: cy + 3.5,
        a: 'end',
        b: { x0: cx - p.r - 5 - tw, x1: cx - p.r - 3, y0: cy - 6, y1: cy + 6 },
      },
      {
        x: cx,
        y: cy - p.r - 5,
        a: 'middle',
        b: { x0: cx - tw / 2, x1: cx + tw / 2, y0: cy - p.r - 15, y1: cy - p.r - 3 },
      },
      {
        x: cx,
        y: cy + p.r + 12,
        a: 'middle',
        b: { x0: cx - tw / 2, x1: cx + tw / 2, y0: cy + p.r + 2, y1: cy + p.r + 14 },
      },
    ]
    const o = opts.find((q) => fits(q.b))
    if (!o) return p
    placed.push(o.b)
    return { ...p, lab: { x: o.x, y: o.y, a: o.a } }
  })
}

/** Simple moving average; null until `n` values exist. */
export const sma = (v: number[], n: number) =>
  v.map((_, i) => (i + 1 < n ? null : v.slice(i + 1 - n, i + 1).reduce((a, b) => a + b, 0) / n))
