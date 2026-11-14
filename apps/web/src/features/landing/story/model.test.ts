import { describe, expect, it } from 'vitest'
import type { Bar, SectorWave, StockRow, TradePlan } from '../../../lib/market/types'
import type { LandingData } from '../data'
import { buildStory, planState, SH, SW } from './model'

/** The showcase's own row in `LandingData.rows` (the loader puts it first). */
const row = (over: Partial<StockRow> = {}): StockRow => ({
  symbol: 'SSI',
  name: 'SSI',
  exchange: 'HOSE',
  sector: 'Chứng khoán',
  sectorId: 'ck',
  phase: 'leading',
  price: 22.1,
  change: 1.2,
  stage: 'Sát điểm mua',
  verdict: 'early',
  convergence: 74,
  early: 80,
  vn30: true,
  volX: 1.8,
  pivotDist: 1.4,
  pivot: 21.8,
  rs: [103, 102],
  scores: [80, 62, 71, 77, 55, 68],
  ...over,
})

const bar = (i: number, c: number): Bar => ({
  d: `${String((i % 28) + 1).padStart(2, '0')}/10`,
  y: 2026,
  m: 10,
  o: c - 0.2,
  h: c + 0.5,
  l: c - 0.6,
  c,
  v: 1_000_000 + i * 10_000,
})
const BARS = Array.from({ length: 80 }, (_, i) => bar(i, 20 + Math.sin(i / 5) * 2 + i * 0.03))

const sector = (
  id: string,
  rs: number,
  mom: number,
  over: Partial<SectorWave> = {},
): SectorWave => ({
  id,
  name: id.toUpperCase(),
  short: id,
  phase: 'leading',
  rs,
  mom,
  score: 70,
  delta: 0,
  share: 0,
  index: 0,
  indexChange: 0,
  foreignNet: 0,
  propNet: 0,
  // index 0 = current week, then older
  tail: [
    [rs, mom],
    [rs - 1, mom - 0.5],
    [rs - 2, mom - 1.5],
  ],
  history: [],
  spark: [],
  ...over,
})

const PLAN: TradePlan = {
  zoneLo: 21.8,
  zoneHi: 22.4,
  stop: 20.6,
  stopPct: -5.5,
  t1: 24.2,
  t1Pct: 8,
  t2: 26.5,
  t2Pct: 18,
  rr: 2.4,
  size: 6,
}

function mk(over: Partial<LandingData['showcase']> = {}, sectors?: SectorWave[]): LandingData {
  return {
    totalTickers: 1516,
    asOf: '10/11',
    indices: [],
    regime: null,
    sectors: sectors ?? [sector('ck', 103, 102), sector('nh', 98, 101), sector('bds', 96, 97)],
    rows: [],
    showcase: {
      symbol: 'SSI',
      name: 'SSI',
      exchange: 'HOSE',
      sector: 'Chứng khoán',
      sectorId: 'ck',
      vn30: true,
      price: 22.1,
      change: 1.2,
      pivot: 21.8,
      volX: 1.8,
      convergence: 74,
      verdict: 'early',
      scores: [80, 62, 71, 77, 55, 68],
      plan: PLAN,
      bars: BARS,
      ...over,
    },
  }
}

/** Every number anywhere in the model is finite. */
function allFinite(v: unknown): boolean {
  if (typeof v === 'number') return Number.isFinite(v)
  if (Array.isArray(v)) return v.every(allFinite)
  if (v && typeof v === 'object') return Object.values(v).every(allFinite)
  return true
}

describe('buildStory · chart', () => {
  it('keeps the last 60 candles inside the chart box, in order', () => {
    const { chart } = buildStory(mk())
    expect(chart.candles).toHaveLength(60)
    const { x, y, w, h } = chart.box
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x + w).toBeLessThanOrEqual(SW)
    expect(y + h).toBeLessThanOrEqual(SH)
    let prevX = -Infinity
    for (const c of chart.candles) {
      expect(c.x).toBeGreaterThan(prevX)
      prevX = c.x
      expect(c.x).toBeGreaterThanOrEqual(x)
      expect(c.x + c.w).toBeLessThanOrEqual(x + w + 0.01)
      for (const yy of [c.yHi, c.yLo, c.yTop, c.yBot]) {
        expect(yy).toBeGreaterThanOrEqual(y - 0.01)
        expect(yy).toBeLessThanOrEqual(y + h + 0.01)
      }
      // a higher price is a smaller y; the body sits between the wicks
      expect(c.yHi).toBeLessThanOrEqual(c.yTop)
      expect(c.yTop).toBeLessThanOrEqual(c.yBot)
      expect(c.yBot).toBeLessThanOrEqual(c.yLo)
      expect(c.vH).toBeGreaterThan(0)
      expect(c.vH).toBeLessThanOrEqual(chart.vol.h + 0.01)
    }
    // the last candle of the fixture closes above its open
    expect(chart.candles.at(-1)!.up).toBe(true)
  })

  it('a pivot draws a line inside the box; a null pivot draws none', () => {
    const withPivot = buildStory(mk()).chart
    expect(withPivot.pivotY).not.toBeNull()
    expect(withPivot.pivotY!).toBeGreaterThanOrEqual(withPivot.box.y)
    expect(withPivot.pivotY!).toBeLessThanOrEqual(withPivot.box.y + withPivot.box.h)
    expect(buildStory(mk({ pivot: null, plan: null })).chart.pivotY).toBeNull()
  })

  it('no bars: no candles, no NaN', () => {
    const m = buildStory(mk({ bars: [] }))
    expect(m.chart.candles).toEqual([])
    expect(m.chart.lastY).toBeNull()
    expect(allFinite(m)).toBe(true)
  })
})

describe('buildStory · plan', () => {
  it('has four levels, top to bottom, only when the showcase has a plan', () => {
    const m = buildStory(mk())
    expect(m.plan).not.toBeNull()
    const lv = m.plan!.levels
    expect(lv.map((l) => l.key)).toEqual(['t2', 't1', 'zone', 'stop'])
    for (let i = 1; i < lv.length; i++) expect(lv[i].y).toBeGreaterThan(lv[i - 1].y)
    const { y, h } = m.chart.box
    for (const l of lv) {
      expect(l.y).toBeGreaterThanOrEqual(y - 0.01)
      expect(l.y).toBeLessThanOrEqual(y + h + 0.01)
    }
    const zone = lv[2]
    expect(zone.price).toBe(22.4)
    expect(zone.price2).toBe(21.8)
    expect(zone.y2).not.toBeNull()
    expect(zone.y2!).toBeGreaterThan(zone.y)
    expect(lv[3].price).toBe(20.6)
    expect(lv[3].pct).toBe(-5.5)
    expect(m.plan!.rr).toBe(2.4)
    expect(m.plan!.size).toBe(6)
    expect(buildStory(mk({ plan: null })).plan).toBeNull()
  })
})

describe('buildStory · sectors', () => {
  it('maps RS to x and momentum to y around the 100/100 centre', () => {
    const { rrg } = buildStory(
      mk({}, [sector('mid', 100, 100), sector('strong', 104, 103), sector('weak', 96, 97)]),
    )
    const by = Object.fromEntries(rrg.sectors.map((s) => [s.id, s]))
    expect(by.mid.x).toBeCloseTo(rrg.cx, 3)
    expect(by.mid.y).toBeCloseTo(rrg.cy, 3)
    expect(by.strong.x).toBeGreaterThan(rrg.cx)
    expect(by.strong.y).toBeLessThan(rrg.cy)
    expect(by.weak.x).toBeLessThan(rrg.cx)
    expect(by.weak.y).toBeGreaterThan(rrg.cy)
    for (const s of rrg.sectors) {
      expect(s.x).toBeGreaterThanOrEqual(rrg.box.x)
      expect(s.x).toBeLessThanOrEqual(rrg.box.x + rrg.box.w)
      expect(s.y).toBeGreaterThanOrEqual(rrg.box.y)
      expect(s.y).toBeLessThanOrEqual(rrg.box.y + rrg.box.h)
    }
  })

  it('tails run oldest → newest and end on the sector dot', () => {
    const { rrg } = buildStory(mk())
    const ck = rrg.sectors.find((s) => s.id === 'ck')!
    expect(ck.tail).toHaveLength(3)
    expect(ck.tail.at(-1)).toEqual([ck.x, ck.y])
    // the fixture tail moved up and to the right over time
    expect(ck.tail[0][0]).toBeLessThan(ck.tail[2][0])
    expect(ck.tail[0][1]).toBeGreaterThan(ck.tail[2][1])
  })

  it('marks the showcase sector and survives an empty sector list', () => {
    const m = buildStory(mk())
    expect(m.rrg.sectors.filter((s) => s.showcase).map((s) => s.id)).toEqual(['ck'])
    const empty = buildStory(mk({}, []))
    expect(empty.rrg.sectors).toEqual([])
    expect(allFinite(empty)).toBe(true)
  })
})

describe('buildStory · desk', () => {
  it('places six analysts with the showcase scores on a ring', () => {
    const { desk } = buildStory(mk())
    expect(desk.nodes).toHaveLength(6)
    expect(desk.nodes.map((n) => n.score)).toEqual([80, 62, 71, 77, 55, 68])
    const seen = new Set(desk.nodes.map((n) => `${Math.round(n.x)}:${Math.round(n.y)}`))
    expect(seen.size).toBe(6)
    for (const n of desk.nodes) {
      expect(Math.hypot(n.x - desk.cx, n.y - desk.cy)).toBeCloseTo(desk.r, 3)
      expect(n.name.length).toBeGreaterThan(0)
    }
  })

  // review S1: a 0 in `scores` can be a placeholder for "no data" (StockRow.missingScores)
  it('an analyst without data is marked missing, never shown as a score of 0', () => {
    const data = mk({ scores: [80, 62, 0, 77, 55, 68] })
    data.rows = [row({ missingScores: [2] })]
    const { desk } = buildStory(data)
    expect(desk.nodes.map((n) => n.missing)).toEqual([false, false, true, false, false, false])
    expect(desk.scored).toBe(5)
    // with no row for the showcase, nothing is known to be missing
    expect(buildStory(mk()).desk.nodes.every((n) => !n.missing)).toBe(true)
    expect(buildStory(mk()).desk.scored).toBe(6)
  })
})

// review S2: `plan: null` also means "not illustrated" or "the lookup failed"
describe('planState', () => {
  it('is "shown" with a plan', () => {
    expect(planState(mk())).toBe('shown')
  })

  it('is "none" only when the stage is one that carries no plan', () => {
    const data = mk({ plan: null })
    data.rows = [row({ stage: 'Xu hướng giảm' })]
    expect(planState(data)).toBe('none')
  })

  it('is "hidden" when the stage could carry a plan, or nothing is known', () => {
    const withStage = mk({ plan: null })
    withStage.rows = [row({ stage: 'Sát điểm mua' })]
    expect(planState(withStage)).toBe('hidden')
    expect(planState(mk({ plan: null }))).toBe('hidden')
  })
})

// review S3: never present another sector as the showcase's
describe('buildStory · no sector match', () => {
  it('highlights nothing when the showcase sector is not on the map', () => {
    const { rrg } = buildStory(mk({ sectorId: 'not-on-the-map' }))
    expect(rrg.sectors.some((s) => s.showcase)).toBe(false)
  })
})
