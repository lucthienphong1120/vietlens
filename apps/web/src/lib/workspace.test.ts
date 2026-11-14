import { describe, it, expect } from 'vitest'
import {
  calculatePortfolio,
  demoWorkspace,
  emptyWorkspace,
  workspaceSchema,
  tradeSchema,
  type Trade,
} from './workspace'
const trade = (
  id: string,
  side: 'buy' | 'sell',
  quantity: number,
  price: number,
  fees = 0,
  date = '2026-11-05',
): Trade => ({ id, symbol: 'FPT', side, quantity, price, fees, date, note: '' })
describe('portfolio ledger', () => {
  it('computes weighted cost, fees, partial sales and realized profit', () => {
    const result = calculatePortfolio(
      [
        trade('a', 'buy', 100, 100, 10000),
        trade('b', 'buy', 100, 120, 10000),
        trade('c', 'sell', 100, 150, 15000),
      ],
      new Map([['FPT', 142.8]]),
    )
    expect(result.positions[0].quantity).toBe(100)
    expect(result.cost).toBe(11010000)
    expect(result.positions[0].average).toBeCloseTo(110.1)
    expect(result.realized).toBe(3975000)
    expect(result.value).toBe(14280000)
  })
  it('sorts trades chronologically and rejects selling before ownership', () => {
    expect(() =>
      calculatePortfolio([
        trade('sell', 'sell', 100, 150, 0, '2026-01-01'),
        trade('buy', 'buy', 100, 100, 0, '2026-02-01'),
      ]),
    ).toThrow('Không đủ')
    expect(
      calculatePortfolio([
        trade('sell', 'sell', 100, 150, 0, '2026-02-01'),
        trade('buy', 'buy', 100, 100, 0, '2026-01-01'),
      ]).realized,
    ).toBe(5000000)
  })
  it('removes a fully closed position while preserving realized profit', () => {
    const p = calculatePortfolio([trade('a', 'buy', 100, 10), trade('b', 'sell', 100, 12)])
    expect(p.positions).toEqual([])
    expect(p.value).toBe(0)
    expect(p.realized).toBe(200000)
  })
  it('validates real demo ledger independently of summary markup', () => {
    const trades = demoWorkspace().trades
    const prices = new Map(trades.map((t) => [t.symbol, 10]))
    const p = calculatePortfolio(trades, prices)
    const shares = p.positions.reduce((a, h) => a + h.quantity, 0)
    expect(p.value).toBe(shares * 10 * 1000)
    expect(p.unpriced).toEqual([])
    expect(p.positions).toHaveLength(5)
    expect(p.positions.find((h) => h.symbol === 'HPG')?.quantity).toBe(2000)
    expect(p.realized).toBe(2496300)
  })
})
describe('workspace validation', () => {
  it('rejects negative prices, fractional lots and invalid dates', () => {
    expect(tradeSchema.safeParse(trade('a', 'buy', 100, -1)).success).toBe(false)
    expect(tradeSchema.safeParse(trade('a', 'buy', 101, 1)).success).toBe(false)
    expect(tradeSchema.safeParse(trade('a', 'buy', 100, 1, 0, '2026-02-30')).success).toBe(false)
  })
  it('rejects duplicate records and unknown symbols', () => {
    const w = emptyWorkspace()
    w.watchlist = [
      { symbol: 'FPT', target: null, note: '' },
      { symbol: 'FPT', target: null, note: '' },
    ]
    expect(workspaceSchema.safeParse(w).success).toBe(false)
    w.watchlist = [{ symbol: 'bad sym', target: null, note: '' }]
    expect(workspaceSchema.safeParse(w).success).toBe(false)
  })
  it('accepts any well-formed symbol beyond the snapshot; the server checks mkt.symbols', () => {
    const w = emptyWorkspace()
    w.watchlist = [{ symbol: 'ZZZ1', target: null, note: '' }]
    expect(workspaceSchema.safeParse(w).success).toBe(true)
    // The old 39-row cap is gone; the tier limit lives on the server.
    w.watchlist = Array.from({ length: 60 }, (_, i) => ({
      symbol: `S${String(i).padStart(2, '0')}X`,
      target: null,
      note: '',
    }))
    expect(workspaceSchema.safeParse(w).success).toBe(true)
  })
  it('values positions from a price map and lists symbols without a price', () => {
    const t = (id: string, symbol: string): Trade => ({
      id,
      symbol,
      side: 'buy',
      quantity: 100,
      price: 10,
      fees: 0,
      date: '2026-11-05',
      note: '',
    })
    const p = calculatePortfolio([t('a', 'AAA'), t('b', 'BBB')], new Map([['AAA', 12]]))
    expect(p.positions.find((h) => h.symbol === 'AAA')?.value).toBe(1200000)
    // Unpriced positions are carried at cost, never at an invented price.
    expect(p.positions.find((h) => h.symbol === 'BBB')?.value).toBe(1000000)
    expect(p.unpriced).toEqual(['BBB'])
  })
  it('does not seed personal accounts with shared demo holdings', () => {
    expect(emptyWorkspace('Rin')).toEqual({
      watchlist: [],
      trades: [],
      journal: [],
      settings: { name: 'Rin', style: 'medium', capital: 0 },
      screens: [],
      comparisons: [],
    })
  })
  it('reads workspaces saved before screens/alerts/agents existed', () => {
    const legacy = {
      watchlist: [],
      trades: [],
      journal: [],
      settings: { name: 'Cũ', style: 'medium', capital: 0 },
    }
    const w = workspaceSchema.parse(legacy)
    expect(w.screens).toEqual([])
    expect(w.comparisons).toEqual([])
  })
  it('strips alerts, notify, agents and agentRuns (they live in app tables now)', () => {
    const w = workspaceSchema.parse({
      ...emptyWorkspace(),
      alerts: [{ id: 'x' }],
      notify: { linked: ['Email'] },
      agents: [],
      agentRuns: [],
    })
    expect(Object.keys(w).sort()).toEqual([
      'comparisons',
      'journal',
      'screens',
      'settings',
      'trades',
      'watchlist',
    ])
  })
  it('reads plain journal notes saved before thesis fields existed', () => {
    const w = demoWorkspace()
    const note = workspaceSchema.parse({
      ...w,
      journal: [
        {
          id: 'n1',
          title: 'Ghi chú cũ',
          symbol: 'FPT',
          body: '',
          status: 'Đang theo dõi',
          tags: [],
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    }).journal[0]
    expect(note).toMatchObject({ invalid: '', entry: null, stop: null, outcome: null, events: [] })
  })
  it('seeds the demo with a saved screen and no alerts or agents', () => {
    const w = demoWorkspace() as Record<string, unknown>
    expect((w.screens as unknown[]).length).toBe(1)
    expect('alerts' in w || 'agents' in w).toBe(false)
  })
  it('rejects comparisons with fewer than two symbols', () => {
    const w = demoWorkspace()
    expect(
      workspaceSchema.safeParse({
        ...w,
        comparisons: [{ ...w.comparisons[0], symbols: ['HPG'] }],
      }).success,
    ).toBe(false)
  })
  it('prevents deletion of a buy that would make a later sell invalid', () => {
    const w = demoWorkspace()
    w.trades = w.trades.filter((t) => !(t.symbol === 'HPG' && t.side === 'buy'))
    expect(workspaceSchema.safeParse(w).success).toBe(false)
  })
})
