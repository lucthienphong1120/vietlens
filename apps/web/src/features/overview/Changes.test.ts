import { describe, expect, it } from 'vitest'
import type { ChangeRow } from '../../lib/market/types'
import { countChanges, watchFirst } from './Changes'

const row = (symbol: string, p: Partial<ChangeRow> = {}): ChangeRow => ({
  symbol,
  name: symbol,
  exchange: 'HOSE',
  price: 10,
  change: 0,
  stage: 'Đi ngang',
  from: 'watch',
  to: 'early',
  breakout: null,
  ...p,
})

describe('session changes', () => {
  it('puts the watchlist first and keeps the order inside both parts', () => {
    const rows = ['A', 'B', 'C', 'D'].map((s) => row(s))
    expect(watchFirst(rows, ['D', 'B', 'ZZ']).map((r) => r.symbol)).toEqual(['B', 'D', 'A', 'C'])
    expect(watchFirst(rows, []).map((r) => r.symbol)).toEqual(['A', 'B', 'C', 'D'])
  })

  it('counts a breakout on an unchanged conclusion as neither better nor worse', () => {
    expect(
      countChanges([
        row('A', { breakout: 'confirmed' }),
        row('B', { from: 'entry', to: 'out' }),
        row('C', { from: null, to: 'early', breakout: 'unconfirmed' }),
      ]),
    ).toEqual({ up: 1, down: 1, breakout: 2 })
  })
})
