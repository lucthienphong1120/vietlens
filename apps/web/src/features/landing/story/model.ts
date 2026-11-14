/** Pure geometry of the method story: four scenes in one 960 × 600 viewBox, no React, no DOM. */
import { ANALYSTS, PLAN_STAGES, type PhaseKey } from '../../../lib/domain'
import type { LandingData } from '../data'

export const SW = 960
export const SH = 600

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface StorySector {
  id: string
  name: string
  short: string
  phase: PhaseKey
  x: number
  y: number
  /** View coords, oldest → newest; the last point is [x, y]. */
  tail: [number, number][]
  showcase: boolean
}
export interface StoryNode {
  key: string
  name: string
  score: number
  /** The analyst had no data: `score` is a placeholder 0 and must not be drawn as a rating. */
  missing: boolean
  x: number
  y: number
}
export interface StoryCandle {
  x: number
  w: number
  yHi: number
  yLo: number
  yTop: number
  yBot: number
  up: boolean
  vH: number
}
export interface StoryLevel {
  key: 't2' | 't1' | 'zone' | 'stop'
  y: number
  y2: number | null
  price: number
  price2: number | null
  pct: number | null
}
export interface StoryModel {
  rrg: { box: Box; cx: number; cy: number; sectors: StorySector[] }
  /** `scored` = how many analysts actually rated the stock. */
  desk: { cx: number; cy: number; r: number; nodes: StoryNode[]; scored: number }
  chart: {
    box: Box
    vol: Box
    candles: StoryCandle[]
    pivotY: number | null
    lastY: number | null
  }
  plan: { levels: StoryLevel[]; rr: number; size: number | null } | null
}

const r2 = (v: number) => (Number.isFinite(v) ? +v.toFixed(2) : 0)

/** The showcase stock's row in the landing rows (stage, missing scores), when it is there. */
export const showcaseRow = (data: LandingData) =>
  data.rows.find((r) => r.symbol === data.showcase.symbol)

/**
 * What the page may say about the showcase's trade plan. `plan: null` has three causes in the
 * loader (no plan exists; the plan is not illustrated for this symbol or is locked; the lookup
 * failed), so "none" is claimed only when it is certain: the stock's price stage is one that
 * carries no plan (docs/10 §9, PLAN_STAGES). Everything else is "hidden".
 */
export function planState(data: LandingData): 'shown' | 'none' | 'hidden' {
  if (data.showcase.plan) return 'shown'
  const stage = showcaseRow(data)?.stage
  return stage && !(PLAN_STAGES as readonly string[]).includes(stage) ? 'none' : 'hidden'
}
const SLOTS = 60

export function buildStory(data: LandingData): StoryModel {
  const sc = data.showcase

  // ---- rotation map ----
  // the box leaves a band above and below for the quadrant names
  const box: Box = { x: 110, y: 58, w: 740, h: 484 }
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  // each axis gets its own symmetric range around 100, so one runaway sector on one axis
  // does not squeeze every other sector into the centre on the other
  let devX = 4
  let devY = 4
  for (const s of data.sectors)
    for (const [x, y] of [[s.rs, s.mom], ...s.tail]) {
      devX = Math.max(devX, Math.abs(x - 100))
      devY = Math.max(devY, Math.abs(y - 100))
    }
  const halfX = Math.ceil(devX * 1.12 * 2) / 2
  const halfY = Math.ceil(devY * 1.12 * 2) / 2
  const vx = (rs: number) => r2(cx + ((rs - 100) / halfX) * (box.w / 2))
  const vy = (mom: number) => r2(cy - ((mom - 100) / halfY) * (box.h / 2))
  const sectors: StorySector[] = data.sectors.map((s) => {
    const x = vx(s.rs)
    const y = vy(s.mom)
    const tail = s.tail
      .map(([a, b]): [number, number] => [vx(a), vy(b)])
      .reverse()
      .slice(0, -1)
    tail.push([x, y])
    return {
      id: s.id,
      name: s.name,
      short: s.short,
      phase: s.phase,
      x,
      y,
      tail,
      // exact match only: another sector is never presented as the showcase's
      showcase: s.id === sc.sectorId,
    }
  })

  // ---- analyst desk ----
  const dr = 212
  // the showcase's own row says which of its scores are placeholders
  const missing = showcaseRow(data)?.missingScores ?? []
  const nodes: StoryNode[] = ANALYSTS.map((a, i) => {
    const ang = (-90 + (i * 360) / ANALYSTS.length) * (Math.PI / 180)
    return {
      key: a.key,
      name: a.name,
      score: sc.scores[i] ?? 0,
      missing: sc.scores[i] == null || missing.includes(i),
      x: +(SW / 2 + Math.cos(ang) * dr).toFixed(4),
      y: +(SH / 2 + Math.sin(ang) * dr).toFixed(4),
    }
  })

  // ---- chart ----
  const cbox: Box = { x: 24, y: 28, w: 770, h: 408 }
  const vol: Box = { x: 24, y: 456, w: 770, h: 116 }
  const bars = sc.bars.slice(-SLOTS)
  const pl = sc.plan
  const prices = [
    ...bars.flatMap((b) => [b.l, b.h]),
    ...(sc.pivot != null ? [sc.pivot] : []),
    ...(pl ? [pl.zoneLo, pl.zoneHi, pl.stop, pl.t1, pl.t2] : []),
  ]
  let lo = prices.length ? Math.min(...prices) : 0
  let hi = prices.length ? Math.max(...prices) : 1
  if (!(hi > lo)) hi = lo + Math.max(Math.abs(lo) * 0.1, 1)
  const pad = (hi - lo) * 0.06
  lo -= pad
  hi += pad
  const py = (p: number) => r2(cbox.y + ((hi - p) / (hi - lo)) * cbox.h)
  const maxV = Math.max(0, ...bars.map((b) => b.v))
  const step = cbox.w / SLOTS
  const candles: StoryCandle[] = bars.map((b, i) => {
    const yO = py(b.o)
    const yC = py(b.c)
    let yTop = Math.min(yO, yC)
    let yBot = Math.max(yO, yC)
    if (yBot - yTop < 1) {
      const mid = (yTop + yBot) / 2
      yTop = mid - 0.5
      yBot = mid + 0.5
    }
    return {
      x: r2(cbox.x + i * step + step * 0.15),
      w: r2(step * 0.7),
      yHi: r2(Math.min(py(b.h), yTop)),
      yLo: r2(Math.max(py(b.l), yBot)),
      yTop: r2(yTop),
      yBot: r2(yBot),
      up: b.c >= b.o,
      vH: r2(maxV > 0 ? Math.max(1, (b.v / maxV) * vol.h) : 1),
    }
  })

  const plan: StoryModel['plan'] = pl
    ? {
        levels: [
          { key: 't2', y: py(pl.t2), y2: null, price: pl.t2, price2: null, pct: pl.t2Pct },
          { key: 't1', y: py(pl.t1), y2: null, price: pl.t1, price2: null, pct: pl.t1Pct },
          {
            key: 'zone',
            y: py(pl.zoneHi),
            y2: py(pl.zoneLo),
            price: pl.zoneHi,
            price2: pl.zoneLo,
            pct: null,
          },
          { key: 'stop', y: py(pl.stop), y2: null, price: pl.stop, price2: null, pct: pl.stopPct },
        ],
        rr: pl.rr,
        size: pl.size ?? null,
      }
    : null

  return {
    rrg: { box, cx, cy, sectors },
    desk: { cx: SW / 2, cy: SH / 2, r: dr, nodes, scored: nodes.filter((n) => !n.missing).length },
    chart: {
      box: cbox,
      vol,
      candles,
      pivotY: sc.pivot != null ? py(sc.pivot) : null,
      lastY: bars.length ? py(bars[bars.length - 1].c) : null,
    },
    plan,
  }
}
