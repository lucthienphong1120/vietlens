/**
 * Deterministic synthetic series for the snapshot source ONLY (no OHLCV history in
 * src/data yet). gatewaySource replaces all of this with real bars from Timescale.
 * Ported from prototype §2 (pathSeries / genCandles / rrgTail).
 */
import { clamp, hash, rng } from '../format'
import { phaseOf, type PhaseKey } from '../domain'
import type { Bar, FlowDay } from './types'

/** Trading dates (Mon–Fri) ending at `end`, oldest first. Holidays are ignored. */
export function tradingDates(n: number, end: Date) {
  const out: { d: string; y: number; m: number }[] = []
  let d = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  while (out.length < n) {
    const dow = d.getDay()
    if (dow !== 0 && dow !== 6)
      out.unshift({
        d: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
        y: d.getFullYear(),
        m: d.getMonth(),
      })
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)
  }
  return out
}

/** Smooth path through anchors [[index, value]] plus mean-reverting noise. */
export function pathSeries(anchors: [number, number][], n: number, seed: number, noise = 0.01) {
  const r = rng(seed)
  const out: number[] = []
  let dev = 0
  for (let i = 0; i < n; i++) {
    let j = 0
    while (j < anchors.length - 2 && anchors[j + 1][0] <= i) j++
    const [x0, y0] = anchors[j]
    const [x1, y1] = anchors[j + 1]
    const t = clamp((i - x0) / (x1 - x0 || 1), 0, 1)
    const base = y0 + (y1 - y0) * (0.5 - 0.5 * Math.cos(Math.PI * t))
    dev = dev * 0.86 + (r() - 0.5) * noise
    out.push(+(base * (1 + dev)).toFixed(4))
  }
  return out
}

interface CandleOpts {
  symbol: string
  price: number
  change: number
  pivot: number | null
  volX: number
  end: Date
  n?: number
}
const CANDLE_CACHE = new Map<string, Bar[]>()

/** ~5 years of daily bars whose last close equals the snapshot price. */
export function candlesFor({
  symbol,
  price,
  change,
  pivot,
  volX,
  end,
  n = 1250,
}: CandleOpts): Bar[] {
  const key = `${symbol}:${end.toISOString().slice(0, 10)}:${n}`
  const hit = CANDLE_CACHE.get(key)
  if (hit) return hit
  const seed = hash(symbol)
  const r = rng(seed)
  const prevClose = +(price / (1 + change / 100)).toFixed(2)
  const k = prevClose / 32.2
  const anchors = (
    [
      [0, 17.2],
      [160, 26.5],
      [330, 19.8],
      [520, 31.4],
      [700, 21.6],
      [900, 28.2],
      [1060, 23.4],
      [1216, 33.0],
      [1226, 30.6],
      [1236, 32.4],
      [1243, 31.2],
      [1249, 32.2],
    ] as [number, number][]
  ).map(([i, v]) => [Math.round((i / 1250) * n), v * k] as [number, number])
  const closes = pathSeries(anchors, n, seed + 1, 0.03)
  const dates = tradingDates(n, end)
  const out: Bar[] = []
  let prev = closes[0]
  const inBase = (i: number) => pivot != null && i >= n - 130 && i < n - 2
  for (let i = 0; i < n; i++) {
    let c = closes[i]
    if (inBase(i)) c = Math.min(c, pivot! * (i >= n - 34 ? 0.985 : 0.975))
    const o = prev * (1 + (r() - 0.5) * 0.012)
    let h = Math.max(o, c) * (1 + r() * 0.013)
    const l = Math.min(o, c) * (1 - r() * 0.013)
    if (inBase(i)) h = Math.min(h, pivot! * (i >= n - 34 ? 1 : 0.995))
    const v = 18e6 * (0.55 + r() * 0.8) * (c >= o ? 1.12 : 0.88)
    out.push({ ...dates[i], o, h, l, c, v })
    prev = c
  }
  if (pivot != null)
    out[n - 34] = { ...out[n - 34], h: pivot, c: Math.min(out[n - 34].c, pivot * 0.99) }
  const p = out[n - 2]
  out[n - 2] = {
    ...p,
    c: prevClose,
    h: Math.max(p.h, prevClose * 1.004),
    o: Math.min(p.o, prevClose * 0.99),
  }
  const avg20 = out.slice(n - 21, n - 1).reduce((a, b) => a + b.v, 0) / 20
  out[n - 1] = {
    ...out[n - 1],
    o: prevClose,
    h: +(Math.max(prevClose, price) * 1.006).toFixed(2),
    l: +(Math.min(prevClose, price) * 0.994).toFixed(2),
    c: price,
    v: avg20 * volX,
  }
  const bars = out.map((b) => ({
    ...b,
    o: +b.o.toFixed(2),
    h: +b.h.toFixed(2),
    l: +b.l.toFixed(2),
    c: +b.c.toFixed(2),
  }))
  CANDLE_CACHE.set(key, bars)
  return bars
}

export function toWeekly(d: Bar[]): Bar[] {
  const out: Bar[] = []
  for (let i = d.length % 5; i < d.length; i += 5) {
    const s = d.slice(i, i + 5)
    const last = s[s.length - 1]
    out.push({
      d: last.d,
      y: last.y,
      m: last.m,
      o: s[0].o,
      h: Math.max(...s.map((x) => x.h)),
      l: Math.min(...s.map((x) => x.l)),
      c: last.c,
      v: s.reduce((a, b) => a + b.v, 0),
    })
  }
  return out
}

/** 12-week RRG tail rotating clockwise in time. k=0 is the current week. */
export function rrgTail(rs: number, mom: number, seed: number): [number, number][] {
  const r = rng(seed)
  const dx = rs - 100
  const dy = mom - 100
  const rad = Math.hypot(dx, dy)
  const ang = Math.atan2(dy, dx)
  const pts: [number, number][] = [[rs, mom]]
  for (let k = 1; k <= 12; k++) {
    const a = ang + k * 0.19
    const rr = Math.max(0.6, rad * (1 - k * 0.03) + (r() - 0.5) * 0.4)
    // rounded: Math.cos/sin may differ in the last ulp between server and browser → hydration mismatch
    pts.push([+(100 + rr * Math.cos(a)).toFixed(3), +(100 + rr * Math.sin(a)).toFixed(3)])
  }
  return pts
}
export function tailHistory(tail: [number, number][]): PhaseKey[] {
  return tail
    .slice()
    .reverse()
    .map(([x, y]) => phaseOf(x, y))
}

export function flowsFor(symbol: string, end: Date, n = 20): FlowDay[] {
  const r = rng(hash(symbol) + 77)
  return tradingDates(n, end).map((d, i) => ({
    d: d.d,
    foreign: Math.round((r() - (i > n - 6 ? 0.15 : 0.55)) * 90),
    prop: Math.round((r() - (i > n - 4 ? 0.2 : 0.5)) * 30),
  }))
}

/* ---- indicators (also used by CandleChart) ---- */
export const sma = (a: number[], p: number) =>
  a.map((_, i) => (i < p - 1 ? null : a.slice(i - p + 1, i + 1).reduce((x, y) => x + y, 0) / p))
export function ema(a: number[], p: number) {
  const k = 2 / (p + 1)
  const out: number[] = []
  a.forEach((v, i) => out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k)))
  return out
}
export function rsi(c: number[], p = 14) {
  const out: (number | null)[] = [null]
  let g = 0
  let l = 0
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1]
    const up = Math.max(d, 0)
    const dn = Math.max(-d, 0)
    if (i <= p) {
      g += up / p
      l += dn / p
      out.push(i === p ? 100 - 100 / (1 + g / (l || 1e-9)) : null)
    } else {
      g = (g * (p - 1) + up) / p
      l = (l * (p - 1) + dn) / p
      out.push(100 - 100 / (1 + g / (l || 1e-9)))
    }
  }
  return out
}
export function macd(c: number[]) {
  const e12 = ema(c, 12)
  const e26 = ema(c, 26)
  const m = c.map((_, i) => e12[i] - e26[i])
  const s = ema(m, 9)
  return { m, s, h: m.map((v, i) => v - s[i]) }
}
