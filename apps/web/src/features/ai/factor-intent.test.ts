import { describe, expect, it } from 'vitest'
import { aiRespond, isFactorQuestion, type AiContext } from './engine'

/** Public performance as the page loader maps it: headline numbers in percent. */
const h = (totalReturn: number, annualReturn: number, sharpe: number, maxDrawdown: number) => ({
  totalReturn,
  annualReturn,
  sharpe,
  maxDrawdown,
  informationRatio: null,
})
const FACTORS = {
  backtests: [
    {
      kind: 'holdout' as const,
      useRegime: false,
      windowStart: '2024-01-02',
      windowEnd: '2026-11-12',
      portfolio: h(4.18, 1.5, 0.2, -20),
      equalWeight: h(12.5, 4.3, 0.4, -25),
      vnindex: h(39.37, 12.8, 0.9, -18),
    },
    {
      kind: 'holdout' as const,
      useRegime: true,
      windowStart: '2024-01-02',
      windowEnd: '2026-11-12',
      portfolio: h(10.89, 3.8, 0.5, -12),
      equalWeight: h(12.5, 4.3, 0.4, -25),
      vnindex: h(39.37, 12.8, 0.9, -18),
    },
  ],
  paper: [],
}

const ctx = (over: Partial<AiContext> & { factors?: unknown } = {}): AiContext =>
  ({
    rows: [],
    bySymbol: new Map(),
    sectors: [],
    sectorById: new Map(),
    regime: null,
    known: new Set<string>(),
    fund: {},
    asOf: '2026-11-12',
    ...over,
  }) as AiContext

const text = (r: ReturnType<typeof aiRespond>) => JSON.stringify(r.parts)

describe('isFactorQuestion', () => {
  it('matches factor / backtest wording with and without diacritics', () => {
    for (const q of [
      'Kết quả kiểm định nhân tố?',
      'backtest thế nào',
      'sổ giấy có lãi không',
      'hold-out so với VNINDEX',
      'walk forward ra sao',
      'factor nào tốt',
    ])
      expect(isFactorQuestion(q), q).toBe(true)
  })
  it('does not match plain market or help questions', () => {
    for (const q of ['Ngành nào đang dẫn sóng tuần này?', 'xin chào', ''])
      expect(isFactorQuestion(q), q).toBe(false)
  })
})

describe('factor intent', () => {
  it('factor question without tickers answers from public metrics with a Factor Lab CTA', () => {
    const r = aiRespond('Kết quả kiểm định nhân tố?', 'free', 'fast', ctx({ factors: FACTORS }))
    expect(r.intent).toBe('factor')
    const t = text(r)
    expect(t).toMatch(/4[.,]2/)
    expect(t).toMatch(/10[.,]9/)
    expect(t).toMatch(/39[.,]4/)
    expect(t).toContain('VNINDEX')
    expect(t).toContain('Không phải khuyến nghị đầu tư.')
    expect(r.parts).toContainEqual({
      type: 'cta',
      label: 'Mở Factor Lab',
      target: { page: 'factor-lab' },
    })
    expect(r.sources.map((s) => s.l).join(' ')).toContain('Factor Lab Horsemoon')
  })

  it('the answer is the same for every tier (public data only, no lock part)', () => {
    const free = aiRespond('backtest nhân tố', 'free', 'fast', ctx({ factors: FACTORS }))
    const max = aiRespond('backtest nhân tố', 'max', 'fast', ctx({ factors: FACTORS }))
    expect(text(free)).toBe(text(max))
    expect(text(free)).not.toContain('"lock"')
  })

  it('a ticker question with "tín hiệu" stays a stock intent', () => {
    const row = { symbol: 'HPG', sectorId: 'steel', scores: [], verdict: 'watch' } as never
    const c = ctx({
      rows: [row],
      bySymbol: new Map([['HPG', row]]),
      known: new Set(['HPG']),
      factors: FACTORS,
    })
    expect(isFactorQuestion('Tín hiệu HPG hôm nay')).toBe(true)
    expect(aiRespond('Tín hiệu HPG hôm nay', 'pro', 'fast', c).intent).toBe('stock')
  })

  it('no factor data says so instead of numbers', () => {
    for (const factors of [null, undefined]) {
      const r = aiRespond('Kết quả kiểm định nhân tố?', 'pro', 'fast', ctx({ factors }))
      expect(r.intent).toBe('factor')
      expect(text(r)).toContain('Chưa có dữ liệu kiểm định nhân tố.')
      expect(text(r)).not.toMatch(/\d[.,]\d\s?%/)
    }
  })

  it('"hold-out so với VNINDEX" is a factor question, not a market one', () => {
    const r = aiRespond('hold-out so với VNINDEX', 'free', 'fast', ctx({ factors: FACTORS }))
    expect(r.intent).toBe('factor')
  })

  it('the source line carries the backtest asOf, not the universe asOf', () => {
    const r = aiRespond(
      'Kết quả kiểm định nhân tố?',
      'free',
      'fast',
      ctx({ factors: { ...FACTORS, asOf: '2026-11-10T00:00:00Z' } }),
    )
    const sub = r.sources.map((s) => s.sub).join(' ')
    expect(sub).toContain('10/11/2026')
    expect(sub).not.toContain('2026-11-12')
  })

  it('a gateway outage says the data server is not responding, not "no data"', () => {
    const r = aiRespond(
      'Kết quả kiểm định nhân tố?',
      'free',
      'fast',
      ctx({ factors: null, factorsDown: true }),
    )
    expect(r.intent).toBe('factor')
    expect(text(r)).toContain('Máy chủ dữ liệu không phản hồi')
    expect(text(r)).not.toContain('Chưa có dữ liệu kiểm định nhân tố.')
  })

  it('English answers translate the CTA label', () => {
    const r = aiRespond('factor backtest results', 'free', 'fast', ctx({ factors: FACTORS }), 'en')
    expect(r.intent).toBe('factor')
    const cta = r.parts.find((p) => p.type === 'cta') as { label: string }
    expect(cta.label).not.toBe('Mở Factor Lab')
  })
})
