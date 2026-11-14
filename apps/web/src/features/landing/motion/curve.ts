/** Pure SVG curve helpers for the landing's figures: fitted series, smooth paths, dial arcs. */

export type Pt = [number, number]

const n2 = (v: number) => +v.toFixed(2)

/**
 * Spread `values` over a `w` × `h` box: first value on the left edge, last on the right, the
 * highest at y = 0 and the lowest at y = h. A flat series sits on the middle line.
 * Needs at least two values, all finite; otherwise there is nothing honest to draw.
 */
export function fitSeries(values: number[], w: number, h: number): Pt[] {
  if (values.length < 2 || !values.every(Number.isFinite)) return []
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min
  return values.map((v, i) => [
    n2((i / (values.length - 1)) * w),
    n2(span > 0 ? h - ((v - min) / span) * h : h / 2),
  ])
}

/** Catmull-Rom control points for the segment p1 → p2. */
const seg = (p0: Pt, p1: Pt, p2: Pt, p3: Pt) =>
  `C${n2(p1[0] + (p2[0] - p0[0]) / 6)} ${n2(p1[1] + (p2[1] - p0[1]) / 6)} ${n2(
    p2[0] - (p3[0] - p1[0]) / 6,
  )} ${n2(p2[1] - (p3[1] - p1[1]) / 6)} ${n2(p2[0])} ${n2(p2[1])}`

/** Smooth open path through every point. Empty for fewer than two points. */
export function smoothPath(pts: Pt[]): string {
  const n = pts.length
  if (n < 2) return ''
  let d = `M${n2(pts[0][0])} ${n2(pts[0][1])}`
  for (let i = 0; i < n - 1; i++)
    d += seg(pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(n - 1, i + 2)])
  return d
}

/** Smooth closed loop through every point. Empty for fewer than three points. */
export function closedPath(pts: Pt[]): string {
  const n = pts.length
  if (n < 3) return ''
  let d = `M${n2(pts[0][0])} ${n2(pts[0][1])}`
  for (let i = 0; i < n; i++)
    d += seg(pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n])
  return `${d}Z`
}

/**
 * Point on a circle; 0° is twelve o'clock and angles run clockwise. Rounded to 2 decimals: the
 * server and the browser disagree on the last digit of a sine, which would break hydration.
 */
export function polar(cx: number, cy: number, r: number, deg: number): Pt {
  const a = (deg * Math.PI) / 180
  return [n2(cx + r * Math.sin(a)), n2(cy - r * Math.cos(a))]
}

/** Clockwise arc of a circle from `a0` to `a1` degrees (same convention as `polar`). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(cx, cy, r, a0)
  const [x1, y1] = polar(cx, cy, r, a1)
  return `M${n2(x0)} ${n2(y0)}A${n2(r)} ${n2(r)} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${n2(x1)} ${n2(y1)}`
}

/** Angle of the middle of zone `i` when `[from, to]` degrees is cut into `n` equal zones. */
export function dialAngle(i: number, n: number, from = -90, to = 90): number {
  const k = Math.max(0, Math.min(n - 1, i))
  return from + ((to - from) * (k + 0.5)) / n
}
