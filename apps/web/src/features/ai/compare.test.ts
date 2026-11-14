import { describe, expect, it } from 'vitest'
import {
  alignQuarters,
  bestOf,
  CMP_METRICS,
  compareInsights,
  fmtCell,
  statementRows,
} from './compare'
import type { Fundamentals, StockRow } from '../../lib/market/types'

const fin = (over: Partial<Fundamentals> = {}): Fundamentals => ({
  quarters: ['Q2/26', 'Q3/26'],
  revenue: [100, 120],
  profit: [10, 12],
  revTTM: 400,
  profTTM: 40,
  fin: false,
  pe: 12,
  pb: 1.5,
  roe: 18,
  roa: 7,
  de: 0.5,
  netM: 10,
  netMPrev: 9,
  grossM: 25,
  mcap: 1000,
  equity: 500,
  debt: 250,
  assets: 1200,
  cash: 50,
  cfo: 60,
  capex: -20,
  fcf: 40,
  revG: 12,
  epsG: 20,
  revYoY: 15,
  profYoY: 18,
  div: null,
  eps: 2100,
  ...over,
})
const row = (symbol: string, convergence: number) =>
  ({ symbol, convergence, verdict: 'early', sectorId: 'steel' }) as StockRow

describe('compare on real (nullable) fundamentals', () => {
  it('leaders skip null metrics instead of treating them as 0', () => {
    const list = [row('AAA', 70), row('BBB', 80)]
    const fins = [fin({ pe: null, epsG: 30 }), fin({ pe: 9, epsG: null })]
    const ins = compareInsights(list, fins, 'vi')
    expect(ins.lines.join('\n')).toContain('BBB rẻ nhất theo P/E (9.0')
    expect(ins.lines.join('\n')).toContain('AAA dẫn đầu')
    expect(ins.lines.join('\n')).toContain('BBB có điểm hội tụ cao nhất')
  })

  it('a metric nobody has is left out of the insight lines', () => {
    const ins = compareInsights(
      [row('AAA', 1), row('BBB', 2)],
      [fin({ pe: null }), fin({ pe: null })],
      'vi',
    )
    expect(ins.lines.join('\n')).not.toContain('P/E')
  })

  it('bestOf ignores nulls', () => {
    const pe = CMP_METRICS.find((m) => m.k === 'pe')!
    expect(bestOf(pe, [fin({ pe: null }), fin({ pe: 20 }), fin({ pe: 15 })])).toBe(2)
  })

  it('statement rows show — for missing items', () => {
    const rows = statementRows(
      fin({ grossM: null, revenue: [100, null], profit: [10, null], equity: null }),
      'is',
    )
    expect(rows.map(fmtCell)).toContain('—')
    const bs = statementRows(fin({ equity: null }), 'bs')
    expect(fmtCell(bs.find((r) => r.l === 'Vốn chủ sở hữu')!)).toBe('—')
    expect(fmtCell(bs.find((r) => r.l === 'VCSH / Tổng tài sản')!)).toBe('—')
  })

  // R10: a loss-maker's negative P/E is not "cheapest".
  it('bestOf skips non-positive P/E and P/B', () => {
    const pe = CMP_METRICS.find((m) => m.k === 'pe')!
    expect(bestOf(pe, [fin({ pe: -4 }), fin({ pe: 12 })])).toBe(1)
  })

  // R6: symbols that report different quarters share one label axis.
  it('alignQuarters maps values by quarter label', () => {
    const a = fin({ quarters: ['Q2/26', 'Q3/26'], revenue: [1, 2], profit: [10, 20] })
    const b = fin({ quarters: ['Q1/26', 'Q2/26'], revenue: [5, 6], profit: [50, 60] })
    const { labels, series } = alignQuarters([a, b], (f) => f.profit)
    expect(labels).toEqual(['Q1/26', 'Q2/26', 'Q3/26'])
    expect(series).toEqual([
      [null, 10, 20],
      [50, 60, null],
    ])
    expect(alignQuarters([fin({ quarters: ['Q4/25', 'Q1/26'] })], (f) => f.revenue).labels).toEqual(
      ['Q4/25', 'Q1/26'],
    )
  })

  // V5: without financial data nobody "stands out".
  it('no winner when no financial metric is reported', () => {
    const empty = fin({
      revG: null,
      epsG: null,
      grossM: null,
      netM: null,
      roe: null,
      roa: null,
      pe: null,
      pb: null,
      de: null,
      div: null,
    })
    const ins = compareInsights([row('AAA', 40), row('BBB', 65)], [empty, empty], 'vi')
    expect(ins.top).toBe(-1)
    expect(ins.verdict).not.toContain('thắng')
  })
})
