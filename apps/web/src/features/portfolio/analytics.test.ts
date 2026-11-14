import { describe, expect, it } from 'vitest'
import { snapshotRows, snapshotSectors } from '../../lib/market/snapshot'
import type { JournalNote } from '../../lib/workspace'
import type { Trade } from '../../lib/workspace'
import { navSeries, openRisk, reviewStatus, sectorComparison, stopFor } from './analytics'

const note = (symbol: string, stop: number | null, updatedAt: string): JournalNote => ({
  id: symbol + updatedAt,
  title: 't',
  symbol,
  body: '',
  status: 'Đã vào lệnh',
  tags: [],
  updatedAt,
  invalid: '',
  entry: null,
  stop,
  target: null,
  outcome: null,
  result: null,
  lesson: '',
  events: [],
})
const row = (symbol: string) => snapshotRows.find((r) => r.symbol === symbol)!

describe('portfolio stops and review', () => {
  it('uses the latest journal stop for the symbol, else 7% under the price', () => {
    const journal = [
      note('HPG', 25, '2026-11-01T00:00:00.000Z'),
      note('HPG', 26, '2026-11-03T00:00:00.000Z'),
      note('HPG', null, '2026-11-05T00:00:00.000Z'),
    ]
    expect(stopFor('HPG', 27, journal)).toEqual({ stop: 26, fromJournal: true })
    expect(stopFor('FPT', 100, journal)).toEqual({ stop: 93, fromJournal: false })
  })
  it('classifies breached, near-stop, take-profit and on-plan positions', () => {
    expect(reviewStatus(42.3, 46, 43)).toBe('breached')
    expect(reviewStatus(44, 40, 43)).toBe('near')
    expect(reviewStatus(50, 40, 43)).toBe('take')
    expect(reviewStatus(46, 44, 43)).toBe('ok')
  })
  it('counts open risk only above the stop', () => {
    expect(openRisk({ symbol: 'X', quantity: 1000, average: 30, price: 32 }, 30)).toBe(2_000_000)
    expect(openRisk({ symbol: 'X', quantity: 1000, average: 30, price: 29 }, 30)).toBe(0)
  })
})

describe('portfolio comparisons', () => {
  it('splits actual weights by sector and adds the recommendation', () => {
    const out = sectorComparison(
      [
        { symbol: 'HPG', quantity: 1000, average: 25, price: row('HPG').price },
        { symbol: 'SSI', quantity: 1000, average: 30, price: row('SSI').price },
      ],
      snapshotRows,
      snapshotSectors,
      85,
    )
    const total = out.reduce((a, x) => a + x.actual, 0)
    expect(total).toBeCloseTo(100)
    expect(out.find((x) => x.sector.id === 'steel')?.actual).toBeGreaterThan(0)
  })
})

const buy = (
  id: string,
  date: string,
  quantity: number,
  price: number,
  side: Trade['side'] = 'buy',
): Trade => ({
  id,
  symbol: 'AAA',
  side,
  quantity,
  price,
  fees: 0,
  date,
  note: '',
})
describe('navSeries on real closes', () => {
  const days = ['2026-11-04', '2026-11-05', '2026-11-06']
  const closes = {
    AAA: [
      { d: days[0], c: 10 },
      { d: days[1], c: 11 },
      { d: days[2], c: 12 },
    ],
  }
  const vnindex = [
    { d: days[0], c: 1250 },
    { d: days[1], c: 1275 },
    { d: days[2], c: 1300 },
  ]

  it('navSeries replays buys and sells over real closes and normalises to 100', () => {
    const s = navSeries(
      [buy('a', days[0], 100, 10), buy('b', days[2], 100, 12, 'sell')],
      closes,
      vnindex,
    )
    expect(s.labels).toEqual(['04/11', '05/11', '06/11'])
    // Time-weighted: +10% on day 2, the sell at 12 locks +9.09% on day 3.
    expect(s.portfolio).toEqual([100, 110, 120])
    expect(s.vnindex).toEqual([100, 102, 104])
    expect(s.missing).toEqual([])
  })
  it('a buy mid-window is a cash flow, not a gain', () => {
    const s = navSeries([buy('a', days[0], 100, 10), buy('b', days[1], 100, 11)], closes, vnindex)
    expect(s.portfolio).toEqual([100, 110, 120])
  })
  it('R6: a holding without a close yet is carried at its trade price, not 0', () => {
    const closesB = { AAA: closes.AAA, BBB: [{ d: days[2], c: 10 }] }
    const t = [buy('a', days[0], 100, 10), { ...buy('b', days[1], 100, 10), symbol: 'BBB' }]
    const s = navSeries(t, closesB, vnindex)
    // Day 2: AAA +10% on 1M, BBB bought at 10 (flow) and carried at 10 → index 110, not ~55.
    expect(s.portfolio[1]).toBe(110)
    expect(s.portfolio[2]).toBeCloseTo(115.24, 1)
  })
  it('reports missing VNINDEX or holding closes instead of simulating them', () => {
    const s = navSeries([buy('a', days[0], 100, 10)], { AAA: [] }, [])
    expect(s.missing).toEqual(expect.arrayContaining(['vnindex', 'closes:AAA']))
    expect(s.portfolio).toEqual([])
  })
})
