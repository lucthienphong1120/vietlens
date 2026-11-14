/**
 * 2D canvas painters for the 3D desk's screens (prototype §8.3b paintRRG / paintChart /
 * paintDesk / paintMac). Colours come from the theme palette (lib/theme usePalette),
 * data from the landing loader (rows + sectors from the Gateway).
 */
import {
  ANALYSTS,
  PHASES,
  VERDICTS,
  phaseOf,
  type PhaseKey,
  type VerdictKey,
} from '../../../lib/domain'
import { clamp, fmtP, fmtPct } from '../../../lib/format'
import { translate } from '../../../lib/i18n'
import { sma } from '../../../lib/market/synthetic'
import type { SectorWave, StockRow } from '../../../lib/market/types'
import type { Palette } from '../../../lib/theme'
import type { LiveQuote } from '../../../lib/hm-state'
import type { Showcase } from '../data'
import { ease } from '../primitives'

export interface PaintEnv {
  pal: Palette
  live: Record<string, LiveQuote>
  sc: Showcase
  sectors: SectorWave[]
  focusSector: string | undefined
  rrg: { lo: number; span: number }
  watch: StockRow[]
  asOf: string
  mono: string
  head: string
  /** English canvas labels. */
  en?: boolean
}
export type Painter = (
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  f: number,
  env: PaintEnv,
) => void

export const withAlpha = (color: string, a: number) => {
  if (!color.startsWith('#') || color.length < 7) return color
  const n = parseInt(color.slice(1, 7), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
const VERDICT_TOKEN: Record<VerdictKey, keyof Palette> = {
  early: 'lime',
  entry: 'mint',
  pullback: 'gold',
  watch: 'sky',
  out: 'coral',
}
const phaseHex = (pal: Palette, ph: PhaseKey) => pal[PHASES[ph].token]

function header(
  ctx: CanvasRenderingContext2D,
  env: PaintEnv,
  w: number,
  left: string,
  right: string,
  s = 1,
) {
  const { pal, mono } = env
  ctx.fillStyle = pal['panel-2']
  ctx.fillRect(0, 0, w, 44 * s)
  ctx.font = `500 ${17 * s}px ${mono}`
  ctx.fillStyle = pal['lime-soft']
  ctx.textBaseline = 'middle'
  ctx.fillText(left, 18 * s, 23 * s)
  ctx.textAlign = 'right'
  ctx.fillStyle = pal.subtle
  ctx.fillText(right, w - 18 * s, 23 * s)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = withAlpha(pal.foreground, 0.12)
  ctx.fillRect(0, 44 * s - 1, w, 1)
}

function tailAt(s: SectorWave, k: number): [number, number] {
  const max = s.tail.length - 1
  const kk = clamp(k, 0, max)
  const k0 = Math.floor(kk)
  const k1 = Math.min(max, k0 + 1)
  const f = kk - k0
  return [
    s.tail[k0][0] + (s.tail[k1][0] - s.tail[k0][0]) * f,
    s.tail[k0][1] + (s.tail[k1][1] - s.tail[k0][1]) * f,
  ]
}

export const paintRRG: Painter = (ctx, w, h, t, f, env) => {
  const { pal, mono } = env
  ctx.fillStyle = pal.panel
  ctx.fillRect(0, 0, w, h)
  header(
    ctx,
    env,
    w,
    env.en ? 'RRG · SECTOR WAVES' : 'RRG · SÓNG NGÀNH',
    env.en ? `WEEK TO ${env.asOf}` : `TUẦN ĐẾN ${env.asOf}`,
  )
  const box = { x: 20, y: 60, w: w - 40, h: h - 76 }
  const { lo, span } = env.rrg
  const sx = (v: number) => box.x + ((clamp(v, lo, lo + span) - lo) / span) * box.w
  const sy = (v: number) => box.y + (1 - (clamp(v, lo, lo + span) - lo) / span) * box.h
  const cx0 = sx(100)
  const cy0 = sy(100)
  const quads: [PhaseKey, number, number, number, number][] = [
    ['improving', box.x, box.y, cx0 - box.x, cy0 - box.y],
    ['leading', cx0, box.y, box.x + box.w - cx0, cy0 - box.y],
    ['weakening', cx0, cy0, box.x + box.w - cx0, box.y + box.h - cy0],
    ['lagging', box.x, cy0, cx0 - box.x, box.y + box.h - cy0],
  ]
  for (const [ph, x, y, ww, hh] of quads) {
    ctx.fillStyle = withAlpha(phaseHex(pal, ph), 0.07)
    ctx.fillRect(x, y, ww, hh)
    ctx.font = `500 13px ${mono}`
    ctx.fillStyle = withAlpha(phaseHex(pal, ph), 0.85)
    ctx.fillText(PHASES[ph].code, x + 10, y + 18)
  }
  ctx.strokeStyle = withAlpha(pal.foreground, 0.25)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(cx0, box.y)
  ctx.lineTo(cx0, box.y + box.h)
  ctx.moveTo(box.x, cy0)
  ctx.lineTo(box.x + box.w, cy0)
  ctx.stroke()
  const k = 2.2 + 2.2 * Math.cos(t * 0.45)
  for (const s of env.sectors) {
    const maxK = s.tail.length - 1
    const pts: [number, number][] = [tailAt(s, k)]
    for (let i = Math.ceil(k + 0.001); i <= Math.min(maxK, k + 4); i++) pts.push(s.tail[i])
    const [x, y] = pts[0]
    const col = phaseHex(pal, phaseOf(x, y))
    ctx.strokeStyle = withAlpha(col, 0.55)
    ctx.lineWidth = 2
    ctx.beginPath()
    pts.forEach((p, i) => (i ? ctx.lineTo(sx(p[0]), sy(p[1])) : ctx.moveTo(sx(p[0]), sy(p[1]))))
    ctx.stroke()
    const hi = s.id === env.focusSector
    const sz = hi ? 14 : 10
    ctx.fillStyle = col
    ctx.fillRect(sx(x) - sz / 2, sy(y) - sz / 2, sz, sz)
    ctx.font = `${hi ? 500 : 400} ${hi ? 16 : 13}px ${mono}`
    ctx.fillStyle = hi ? pal.lime : withAlpha(pal.foreground, 0.8)
    ctx.fillText(env.en ? translate('en', s.short) : s.short, sx(x) + 10, sy(y) - 8)
    if (hi && f > 0.4) {
      ctx.strokeStyle = withAlpha(pal.lime, f)
      ctx.lineWidth = 2
      ctx.strokeRect(sx(x) - 14, sy(y) - 14, 28, 28)
    }
  }
}

export const paintChart: Painter = (ctx, w, h, t, f, env) => {
  const { pal, mono, sc } = env
  ctx.fillStyle = pal.panel
  ctx.fillRect(0, 0, w, h)
  const q = env.live[sc.symbol] ?? { p: sc.price, c: sc.change }
  header(ctx, env, w, `${sc.symbol} · ${sc.exchange}`, `${fmtP(q.p)}  ${fmtPct(q.c)}`, 1.2)
  const rows = sc.bars.slice(-64)
  if (!rows.length) return
  const lastRow = rows[rows.length - 1]
  const data = [
    ...rows.slice(0, -1),
    { ...lastRow, c: q.p, h: Math.max(lastRow.h, q.p), l: Math.min(lastRow.l, q.p) },
  ]
  const box = { x: 20, y: 72, w: w - 110, h: h - 170 }
  const lo = Math.min(...data.map((r) => r.l), sc.plan?.stop ?? Infinity) * 0.99
  const hi = Math.max(...data.map((r) => r.h), sc.plan?.zoneHi ?? -Infinity) * 1.01
  const y = (v: number) => box.y + (1 - (v - lo) / (hi - lo)) * box.h
  const step = box.w / data.length
  const plan = sc.plan
  if (plan && f > 0.05) {
    ctx.fillStyle = withAlpha(pal.lime, 0.1 * f)
    ctx.fillRect(
      box.x + box.w - step * 14,
      y(plan.zoneHi),
      step * 14,
      y(plan.zoneLo) - y(plan.zoneHi),
    )
    ctx.font = `500 15px ${mono}`
    ctx.fillStyle = withAlpha(pal.lime, f)
    ctx.fillText(
      env.en ? 'BUY ZONE' : 'VÙNG MUA',
      box.x + box.w - step * 14 + 6,
      y(plan.zoneHi) - 8,
    )
  }
  if (sc.pivot != null) {
    ctx.setLineDash([8, 6])
    ctx.strokeStyle = pal.gold
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(box.x, y(sc.pivot))
    ctx.lineTo(box.x + box.w, y(sc.pivot))
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = `500 15px ${mono}`
    ctx.fillStyle = pal.gold
    ctx.fillText(fmtP(sc.pivot), box.x + box.w + 10, y(sc.pivot) + 5)
  }
  const ma = sma(
    data.map((r) => r.c),
    20,
  )
  ctx.strokeStyle = pal.lime
  ctx.lineWidth = 2
  ctx.beginPath()
  ma.forEach((v, i) => {
    if (v == null) return
    const x = box.x + i * step + step / 2
    if (ma[i - 1] == null) ctx.moveTo(x, y(v))
    else ctx.lineTo(x, y(v))
  })
  ctx.stroke()
  const vmax = Math.max(...data.map((r) => r.v), 1)
  data.forEach((r, i) => {
    const up = r.c >= r.o
    const col = up ? pal.lime : pal.coral
    const x = box.x + i * step + step / 2
    ctx.strokeStyle = col
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(x, y(r.h))
    ctx.lineTo(x, y(r.l))
    ctx.stroke()
    const top = y(Math.max(r.o, r.c))
    const bh = Math.max(2, Math.abs(y(r.o) - y(r.c)))
    if (up) {
      ctx.fillStyle = col
      ctx.fillRect(x - step * 0.32, top, step * 0.64, bh)
    } else {
      ctx.fillStyle = pal.panel
      ctx.fillRect(x - step * 0.32, top, step * 0.64, bh)
      ctx.strokeRect(x - step * 0.32, top, step * 0.64, bh)
    }
    const vh = (r.v / vmax) * 56
    ctx.fillStyle = withAlpha(col, i === data.length - 1 ? 0.95 : 0.35)
    ctx.fillRect(x - step * 0.32, h - 24 - vh, step * 0.64, vh)
  })
  const blink = 0.55 + 0.45 * Math.sin(t * 6)
  ctx.fillStyle = withAlpha(pal.lime, blink)
  ctx.fillRect(box.x + box.w + 4, y(q.p) - 12, 80, 24)
  ctx.fillStyle = pal.background
  ctx.font = `500 15px ${mono}`
  ctx.fillText(fmtP(q.p), box.x + box.w + 12, y(q.p) + 5)
}

export const paintDesk: Painter = (ctx, w, h, _t, f, env) => {
  const { pal, mono, head, sc } = env
  ctx.fillStyle = pal.panel
  ctx.fillRect(0, 0, w, h)
  header(
    ctx,
    env,
    w,
    `${env.en ? 'ANALYSIS DESK' : 'BÀN PHÂN TÍCH'} · ${sc.symbol}`,
    env.en ? 'CONVERGENCE' : 'HỘI TỤ',
  )
  const g = 0.3 + 0.7 * ease(clamp(f, 0, 1))
  ANALYSTS.forEach((a, i) => {
    const v = sc.scores[i] ?? 0
    const yy = 78 + i * 42
    ctx.font = `14px ${mono}`
    ctx.fillStyle = withAlpha(pal.foreground, 0.78)
    ctx.fillText((env.en ? translate('en', a.name) : a.name).split(' ')[0], 20, yy)
    ctx.fillStyle = withAlpha(pal.foreground, 0.08)
    ctx.fillRect(20, yy + 9, 250, 8)
    ctx.fillStyle = v >= 70 ? pal.lime : v >= 45 ? pal.gold : pal.coral
    ctx.fillRect(20, yy + 9, 250 * (v / 100) * g, 8)
    ctx.font = `500 15px ${mono}`
    ctx.fillText(String(Math.round(v * g)), 282, yy + 17)
  })
  const cx = w - 150
  const cy = h / 2 + 18
  const R = 104
  const ang = (i: number) => -Math.PI / 2 + (i * Math.PI * 2) / 6
  ctx.strokeStyle = withAlpha(pal.foreground, 0.12)
  ctx.lineWidth = 1
  for (const lv of [0.5, 1]) {
    ctx.beginPath()
    for (let i = 0; i < 6; i++) {
      const x = cx + Math.cos(ang(i)) * R * lv
      const y = cy + Math.sin(ang(i)) * R * lv
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
    ctx.closePath()
    ctx.stroke()
  }
  ctx.beginPath()
  ANALYSTS.forEach((_, i) => {
    const v = sc.scores[i] ?? 0
    const x = cx + Math.cos(ang(i)) * R * (v / 100) * g
    const y = cy + Math.sin(ang(i)) * R * (v / 100) * g
    if (i) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  })
  ctx.closePath()
  ctx.fillStyle = withAlpha(pal.lime, 0.16)
  ctx.fill()
  ctx.strokeStyle = pal.lime
  ctx.lineWidth = 2.5
  ctx.stroke()
  ctx.fillStyle = pal.background
  ctx.fillRect(cx - 38, cy - 26, 76, 52)
  ctx.strokeStyle = withAlpha(pal.lime, 0.5)
  ctx.lineWidth = 1.5
  ctx.strokeRect(cx - 38, cy - 26, 76, 52)
  ctx.font = `500 36px ${head}`
  ctx.fillStyle = pal.lime
  ctx.textAlign = 'center'
  ctx.fillText(String(Math.round(sc.convergence * g)), cx, cy + 13)
  ctx.textAlign = 'left'
  if (f > 0.6) {
    const a = clamp((f - 0.6) / 0.3, 0, 1)
    ctx.fillStyle = withAlpha(pal[VERDICT_TOKEN[sc.verdict]], a)
    ctx.fillRect(w - 188, 58, 170, 38)
    ctx.font = `500 22px ${head}`
    ctx.fillStyle = withAlpha(pal.background, a)
    const verdict = VERDICTS[sc.verdict].label
    ctx.fillText(env.en ? translate('en', verdict) : verdict, w - 176, 84)
  }
}

export const paintMac: Painter = (ctx, w, h, _t, f, env) => {
  const { pal, mono, head, sc } = env
  ctx.fillStyle = pal.background
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = pal.sidebar
  ctx.fillRect(0, 0, w, 36)
  ctx.font = `600 19px ${head}`
  ctx.fillStyle = pal.foreground
  ctx.fillText('horse', 16, 25)
  ctx.fillStyle = pal.lime
  ctx.fillText('moon', 16 + ctx.measureText('horse').width, 25)
  ctx.font = `13px ${mono}`
  ctx.fillStyle = pal['lime-soft']
  ctx.fillText('WATCHLIST', w - 104, 23)
  env.watch.forEach((row, i) => {
    const yy = 50 + i * 40
    const lv = env.live[row.symbol] ?? { p: row.price, c: row.change }
    const hl = row.symbol === sc.symbol && f > 0.3
    if (hl) {
      ctx.fillStyle = withAlpha(pal.lime, 0.12 * f)
      ctx.fillRect(0, yy, w, 40)
      ctx.fillStyle = pal.lime
      ctx.fillRect(0, yy, 3, 40)
    }
    ctx.font = `500 16px ${mono}`
    ctx.fillStyle = hl ? pal.lime : pal.foreground
    ctx.fillText(row.symbol, 16, yy + 26)
    ctx.textAlign = 'right'
    ctx.fillStyle = pal.foreground
    ctx.fillText(fmtP(lv.p), w - 120, yy + 26)
    ctx.fillStyle = lv.c > 0 ? pal.lime : lv.c < 0 ? pal.coral : pal.gold
    ctx.fillText(fmtPct(lv.c), w - 16, yy + 26)
    ctx.textAlign = 'left'
    ctx.fillStyle = withAlpha(pal.foreground, 0.08)
    ctx.fillRect(0, yy + 39, w, 1)
  })
  if (f > 0.65) {
    const a = clamp((f - 0.65) / 0.3, 0, 1)
    const lv = env.live[sc.symbol] ?? { p: sc.price, c: sc.change }
    ctx.fillStyle = withAlpha(pal.accent, a)
    ctx.fillRect(16, h - 64, w - 32, 48)
    ctx.strokeStyle = withAlpha(pal.lime, a)
    ctx.lineWidth = 2
    ctx.strokeRect(16, h - 64, w - 32, 48)
    ctx.font = `500 15px ${mono}`
    ctx.fillStyle = withAlpha(pal.lime, a)
    ctx.fillText(
      `✓ ${env.en ? 'Alert set' : 'Đã đặt cảnh báo'} · ${sc.symbol} > ${fmtP(Math.ceil(lv.p))}`,
      30,
      h - 34,
    )
  }
}
