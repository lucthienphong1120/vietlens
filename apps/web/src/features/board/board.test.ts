import { describe, expect, it } from 'vitest'
import { boardRowFromWire, depthOf, mergeLive, pxColor } from './board'
import type { BoardWire } from '../../lib/live/wire'

const hpg: BoardWire = {
  s: 'HPG',
  x: 'HOSE',
  t: '2026-11-06T07:45:03Z',
  ref: 21200,
  ceil: 22650,
  floor: 19750,
  p: 21300,
  o: 21150,
  h: 21400,
  l: 21050,
  v: 22105200,
  val: 468685315000,
  lv: 4000,
  ch: 100,
  pct: 0.47,
  bid: [
    [21250, 1104000],
    [21200, 929500],
  ],
  ask: [[21300, 12900]],
  fb: 1940683,
  fs: 3219206,
}

// Wire values are đồng and shares (gateway BoardView); the board renders thousand đồng.
describe('board rows from the gateway', () => {
  it('converts đồng to thousand đồng and keeps shares', () => {
    const r = boardRowFromWire(hpg)
    expect(r).toMatchObject({
      symbol: 'HPG',
      exchange: 'HOSE',
      ref: 21.2,
      ceil: 22.65,
      floor: 19.75,
      p: 21.3,
      d: 0.1,
      c: 0.47,
      hi: 21.4,
      lo: 21.05,
      vol: 22105200,
      last: 4000,
      fb: 1940683,
      fs: 3219206,
    })
    expect(r.bids).toEqual([
      { p: 21.25, v: 1104000 },
      { p: 21.2, v: 929500 },
    ])
    expect(r.asks).toEqual([{ p: 21.3, v: 12900 }])
  })

  it('marks the book locked when the tier has no depth', () => {
    const { bid: _b, ask: _a, ...noBook } = hpg
    const r = boardRowFromWire(noBook)
    expect(r.bids).toBeNull()
    expect(r.asks).toBeNull()
  })

  it('has no price before the first trade', () => {
    const r = boardRowFromWire({ ...hpg, p: 0, ch: 0, pct: 0, v: 0 })
    expect(r.p).toBeNull()
    expect(r.d).toBe(0)
  })

  it('merges a live quote over a row without losing the exchange', () => {
    const row = boardRowFromWire(hpg)
    const next = mergeLive(row, { s: 'HPG', p: 21350, ch: 150, pct: 0.71, v: 22200000 })
    expect(next).toMatchObject({ exchange: 'HOSE', p: 21.35, c: 0.71, vol: 22200000, ref: 21.2 })
    expect(next.bids).toEqual(row.bids) // a quote without a book keeps the last one only for depth tiers
    expect(row.p).toBe(21.3) // input untouched
  })

  // Review C4: [] clears a side (e.g. no sellers at the ceiling); null/absent keeps it.
  it('replaces a book side with an empty one', () => {
    const row = boardRowFromWire(hpg)
    const next = mergeLive(row, { s: 'HPG', ask: [], bid: [[21250, 5]] })
    expect(next.asks).toEqual([])
    expect(next.bids).toEqual([{ p: 21.25, v: 5 }])
    expect(mergeLive(row, { s: 'HPG', p: 21300 }).asks).toEqual(row.asks)
  })

  it('shows 3 levels on HOSE and 10 on HNX/UPCOM', () => {
    expect(depthOf('HOSE')).toBe(3)
    expect(depthOf('HNX')).toBe(10)
    expect(depthOf('UPCOM')).toBe(10)
  })

  it('colours by ceiling, floor and reference', () => {
    const b = { ceil: 22.65, floor: 19.75, ref: 21.2 }
    expect(pxColor(22.65, b)).toBe('var(--mint)')
    expect(pxColor(19.75, b)).toBe('var(--sky)')
    expect(pxColor(21.2, b)).toBe('var(--gold)')
    expect(pxColor(21.3, b)).toBe('var(--lime)')
    expect(pxColor(21.1, b)).toBe('var(--coral)')
  })
})
