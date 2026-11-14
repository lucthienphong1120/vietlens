/** Indicator math for the /dashboard/chart page (Lightweight Charts). Pure, oldest bar first. */
import { rsi, sma } from './synthetic'
import type { Bar } from './types'

type Num = number | null

/** Bar `d` is "dd/mm" with year in `y` → "YYYY-MM-DD" (Lightweight Charts business day). */
export const toTime = (b: Bar) => `${b.y}-${b.d.slice(3, 5)}-${b.d.slice(0, 2)}`

/** Bollinger Bands: SMA(p) ± k·population σ. */
export function bollinger(c: number[], p = 20, k = 2) {
  const mid = sma(c, p)
  const upper: Num[] = []
  const lower: Num[] = []
  mid.forEach((m, i) => {
    if (m == null) return (upper.push(null), lower.push(null))
    const w = c.slice(i - p + 1, i + 1)
    const sd = Math.sqrt(w.reduce((s, x) => s + (x - m) ** 2, 0) / p)
    upper.push(m + k * sd)
    lower.push(m - k * sd)
  })
  return { mid, upper, lower }
}

/** Wilder's Parabolic SAR. First value is null (no prior bar). */
export function parabolicSar(h: number[], l: number[], step = 0.02, max = 0.2): Num[] {
  const n = h.length
  const out: Num[] = n ? [null] : []
  if (n < 2) return out
  let up = h[1] >= h[0]
  let sar = up ? l[0] : h[0]
  let ep = up ? h[1] : l[1]
  let af = step
  for (let i = 1; i < n; i++) {
    if (i > 1) {
      sar = sar + af * (ep - sar)
      // SAR may not enter the prior two bars' range
      sar = up ? Math.min(sar, l[i - 1], l[i - 2]) : Math.max(sar, h[i - 1], h[i - 2])
    }
    if (up && l[i] < sar) {
      up = false
      sar = ep
      ep = l[i]
      af = step
    } else if (!up && h[i] > sar) {
      up = true
      sar = ep
      ep = h[i]
      af = step
    } else if (up && h[i] > ep) {
      ep = h[i]
      af = Math.min(af + step, max)
    } else if (!up && l[i] < ep) {
      ep = l[i]
      af = Math.min(af + step, max)
    }
    out.push(sar)
  }
  return out
}

const clamp20 = (v: Num) => (v == null ? null : Math.min(20, Math.max(0, v)))

/** MCDX Plus: banker = 1.5·(RSI50−50), hot money = 0.7·(RSI40−30), both clamped to 0..20; retail = 20. */
export function mcdx(c: number[]) {
  const r50 = rsi(c, 50)
  const r40 = rsi(c, 40)
  return {
    banker: r50.map((v) => clamp20(v == null ? null : 1.5 * (v - 50))),
    hot: r40.map((v) => clamp20(v == null ? null : 0.7 * (v - 30))),
    retail: c.map(() => 20),
  }
}
