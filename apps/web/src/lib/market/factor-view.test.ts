import { describe, expect, it } from 'vitest'
import {
  asOfDay,
  dropNulls,
  headline,
  holdoutVerdict,
  icView,
  jobParamsSchema,
  navView,
  parseJobDraft,
  sortFactors,
} from './factor-view'

/** n consecutive calendar days starting 2024-01-01 (ISO yyyy-mm-dd). */
const days = (n: number, from = Date.UTC(2024, 0, 1)) =>
  Array.from({ length: n }, (_, i) => new Date(from + i * 86_400_000).toISOString().slice(0, 10))

describe('asOfDay', () => {
  it('formats an ISO date or datetime as dd/mm/yyyy', () => {
    expect(asOfDay('2026-11-12')).toBe('12/11/2026')
    expect(asOfDay('2026-11-12T03:00:00Z')).toBe('12/11/2026')
  })

  it('treats 0001-01-01 as no date', () => {
    expect(asOfDay('0001-01-01T00:00:00Z')).toBeNull()
    expect(asOfDay('0001-01-01')).toBeNull()
  })

  it('treats an empty string as no date', () => {
    expect(asOfDay('')).toBeNull()
  })
})

describe('navView', () => {
  it('rebases every series to 100 and forward-fills null bench values', () => {
    const d = ['2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07']
    const v = navView(d, [50, 55, 60, 45], [200, 210, 220, 230], [1000, null, 1100, null])
    expect(v.labels).toEqual(['02/01/26', '05/01/26', '06/01/26', '07/01/26'])
    expect(v.nav).toEqual([100, 110, 120, 90])
    expect(v.bench).toEqual([100, 100, 110, 110])
    expect(v.ew[0]).toBe(100)
    expect(v.ew[3]).toBeCloseTo(115, 6)
  })

  it('rebases at the first non-null value', () => {
    const v = navView(
      ['2026-01-02', '2026-01-05', '2026-01-06'],
      [10, 11, 12],
      [null, 40, 44],
      [5, 5, 5],
    )
    expect(v.ew[1]).toBe(100)
    expect(v.ew[2]).toBeCloseTo(110, 6)
  })

  it('thins a long series to at most 300 points and keeps the last one', () => {
    const n = 1000
    const d = days(n)
    const nav = Array.from({ length: n }, (_, i) => 100 + i)
    const v = navView(d, nav, nav, nav)
    for (const s of [v.labels, v.nav, v.ew, v.bench]) {
      expect(s.length).toBeLessThanOrEqual(300)
      expect(s.length).toBeGreaterThan(100)
    }
    expect(v.labels.length).toBe(v.nav.length)
    expect(v.labels.at(-1)).toBe('26/09/26')
    expect(v.nav.at(-1)).toBeCloseTo((nav[n - 1] / nav[0]) * 100, 6)
  })

  it('returns empty series for empty input', () => {
    const v = navView([], [], [], [])
    expect(v.labels).toEqual([])
    expect(v.nav).toEqual([])
  })
})

describe('icView', () => {
  it('rolls RankIC over 60 sessions', () => {
    const d = days(100)
    const rankIc = d.map((_, i) => (i < 40 ? 0 : 0.06))
    const v = icView(d, rankIc)
    expect(v.labels.length).toBe(v.rolling.length)
    // the last window covers sessions 40..99, all 0.06
    expect(v.rolling.at(-1)).toBeCloseTo(0.06, 9)
  })

  it('half-year means skip nulls and are labelled YYYY-H1/H2', () => {
    const d = ['2024-02-01', '2024-03-01', '2024-04-01', '2024-09-02', '2024-10-01', '2025-01-02']
    const v = icView(d, [0.1, null, 0.3, 0.05, null, -0.02])
    expect(v.halves.map((h) => h.label)).toEqual(['2024-H1', '2024-H2', '2025-H1'])
    expect(v.halves[0].v).toBeCloseTo(0.2, 9)
    expect(v.halves[1].v).toBeCloseTo(0.05, 9)
    expect(v.halves[2].v).toBeCloseTo(-0.02, 9)
  })

  it('thins a long series to at most 300 points and keeps the last', () => {
    const d = days(1000)
    const rankIc = d.map(() => 0.02)
    const v = icView(d, rankIc)
    expect(v.labels.length).toBeLessThanOrEqual(300)
    expect(v.rolling.length).toBe(v.labels.length)
    expect(v.rolling.at(-1)).toBeCloseTo(0.02, 9)
  })

  it('an empty rolling window is null, not 0', () => {
    const d = days(5)
    const v = icView(d, [null, null, 0.1, 0.1, 0.1])
    expect(v.rolling.slice(0, 2)).toEqual([null, null])
    expect(v.rolling[2]).toBeCloseTo(0.1, 9)
  })

  it('has no halves for an empty series', () => {
    expect(icView([], []).halves).toEqual([])
  })
})

describe('headline', () => {
  it('maps the writer snake_case decimals to percent', () => {
    const h = headline({
      total_return: 0.0418,
      annual_return: 0.0123,
      sharpe: 0.31,
      max_drawdown: -0.25,
      information_ratio: -0.4,
    })
    expect(h.totalReturn).toBeCloseTo(4.18, 6)
    expect(h.annualReturn).toBeCloseTo(1.23, 6)
    expect(h.maxDrawdown).toBeCloseTo(-25, 6)
    expect(h.sharpe).toBeCloseTo(0.31, 6)
    expect(h.informationRatio).toBeCloseTo(-0.4, 6)
  })

  it('maps the public camelCase decimals the same way', () => {
    const h = headline({ totalReturn: 0.3937, sharpe: 1.1 })
    expect(h.totalReturn).toBeCloseTo(39.37, 6)
    expect(h.sharpe).toBeCloseTo(1.1, 6)
  })

  it('gives null for missing, null and non-numeric fields', () => {
    const h = headline({ total_return: 0.1, sharpe: null, max_drawdown: 'x' })
    expect(h.totalReturn).toBeCloseTo(10, 6)
    expect(h.sharpe).toBeNull()
    expect(h.maxDrawdown).toBeNull()
    expect(h.annualReturn).toBeNull()
    expect(h.informationRatio).toBeNull()
    expect(headline({}).totalReturn).toBeNull()
  })
})

describe('holdoutVerdict', () => {
  const row = (kind: 'walk_forward' | 'holdout', useRegime: boolean, p: number, v: number) => ({
    kind,
    useRegime,
    portfolio: headline({ totalReturn: p / 100 }),
    equalWeight: headline({ totalReturn: 0.2 }),
    vnindex: headline({ totalReturn: v / 100 }),
  })

  it('trails VNINDEX on the dev numbers (4.18/10.89 vs 39.37)', () => {
    const rows = [
      row('walk_forward', false, 30, 20),
      row('holdout', false, 4.18, 39.37),
      row('holdout', true, 10.89, 39.37),
    ]
    const v = holdoutVerdict(rows)
    expect(v.trails).toBe(true)
    expect(v.rows.filter((r) => r.kind === 'holdout')).toHaveLength(2)
  })

  it('does not trail when a hold-out portfolio beats VNINDEX', () => {
    expect(
      holdoutVerdict([row('holdout', false, 4.18, 39.37), row('holdout', true, 45, 39.37)]).trails,
    ).toBe(false)
  })

  it('ignores walk-forward rows for the verdict', () => {
    expect(
      holdoutVerdict([row('walk_forward', false, 90, 10), row('holdout', false, 4.18, 39.37)])
        .trails,
    ).toBe(true)
  })

  it('does not claim a trail without hold-out rows', () => {
    expect(holdoutVerdict([]).trails).toBe(false)
    expect(holdoutVerdict([row('walk_forward', false, 1, 2)]).trails).toBe(false)
  })
})

describe('sortFactors', () => {
  const f = (name: string, status: string, rankIcir: number | null | undefined, h = 5) => ({
    name,
    expression: `expr(${name})`,
    source: 'seed',
    status,
    metrics:
      rankIcir === undefined
        ? []
        : [
            {
              horizon: h,
              rankIcir,
              windowStart: '2020-01-01',
              windowEnd: '2026-11-12',
              direction: 1,
              accepted: true,
              validatedAt: '2026-11-12T00:00:00Z',
            },
          ],
  })
  const rows = [
    f('low', 'active', 0.1),
    f('nometric', 'active', undefined),
    f('high_neg', 'active', -0.9),
    f('nullicir', 'active', null),
    f('gone', 'retired', 2),
    f('mid', 'active', 0.5),
  ] as Parameters<typeof sortFactors>[0]

  it('puts null rankIcir last and filters retired', () => {
    const names = sortFactors(rows, 5, 'active').map((r) => r.name)
    expect(names.slice(0, 3)).toEqual(['high_neg', 'mid', 'low'])
    expect(names.slice(3).sort()).toEqual(['nometric', 'nullicir'])
    expect(names).not.toContain('gone')
  })

  it('"all" keeps retired factors and sorts by |rankIcir|', () => {
    const names = sortFactors(rows, 5, 'all').map((r) => r.name)
    expect(names.slice(0, 4)).toEqual(['gone', 'high_neg', 'mid', 'low'])
    expect(names).toHaveLength(6)
  })

  it('uses the metric of the requested horizon and does not mutate the input', () => {
    const mixed = [f('a', 'active', 0.9, 10), f('b', 'active', 0.2, 5)] as Parameters<
      typeof sortFactors
    >[0]
    const before = mixed.map((r) => r.name)
    expect(sortFactors(mixed, 5, 'all').map((r) => r.name)).toEqual(['b', 'a'])
    expect(sortFactors(mixed, 10, 'all').map((r) => r.name)).toEqual(['a', 'b'])
    expect(mixed.map((r) => r.name)).toEqual(before)
  })
})

describe('jobParamsSchema', () => {
  const ok = (v: unknown) => jobParamsSchema.safeParse(v).success

  it('accepts an empty object and the defaults-only form', () => {
    expect(ok({})).toBe(true)
    expect(ok({ max_factors: 8 })).toBe(true)
  })

  it('rejects max_factors 31 and 0, accepts 1 and 30', () => {
    expect(ok({ max_factors: 31 })).toBe(false)
    expect(ok({ max_factors: 0 })).toBe(false)
    expect(ok({ max_factors: 1 })).toBe(true)
    expect(ok({ max_factors: 30 })).toBe(true)
  })

  it('rejects start 2016-12-31 and accepts 2017-01-01', () => {
    expect(ok({ start: '2016-12-31' })).toBe(false)
    expect(ok({ start: '2017-01-01' })).toBe(true)
  })

  it('bounds suitability_sessions to 20..500', () => {
    expect(ok({ suitability_sessions: 19 })).toBe(false)
    expect(ok({ suitability_sessions: 20 })).toBe(true)
    expect(ok({ suitability_sessions: 500 })).toBe(true)
    expect(ok({ suitability_sessions: 501 })).toBe(false)
  })

  it('bounds max_adv to (0, 0.2]', () => {
    expect(ok({ max_adv: 0 })).toBe(false)
    expect(ok({ max_adv: 0.01 })).toBe(true)
    expect(ok({ max_adv: 0.2 })).toBe(true)
    expect(ok({ max_adv: 0.21 })).toBe(false)
  })
})

describe('dropNulls', () => {
  it('drops the points whose value is null, keeping labels aligned', () => {
    expect(dropNulls(['a', 'b', 'c'], [null, 1, 2])).toEqual({ labels: ['b', 'c'], values: [1, 2] })
  })
})

describe('parseJobDraft', () => {
  const blank = { start: '', max_factors: '', suitability_sessions: '', max_adv: '' }
  it('leaves empty fields out and converts max ADV percent to a fraction', () => {
    expect(parseJobDraft({ ...blank, max_factors: '8', max_adv: '5' })).toEqual({
      ok: true,
      params: { max_factors: 8, max_adv: 0.05 },
    })
  })
  it('accepts a comma decimal', () => {
    expect(parseJobDraft({ ...blank, max_adv: '0,5' })).toEqual({
      ok: true,
      params: { max_adv: 0.005 },
    })
  })
  it('names the field that is not a number', () => {
    expect(parseJobDraft({ ...blank, max_factors: 'abc' })).toEqual({
      ok: false,
      field: 'max_factors',
    })
  })
  it('names the field that is out of range', () => {
    expect(parseJobDraft({ ...blank, suitability_sessions: '5' })).toEqual({
      ok: false,
      field: 'suitability_sessions',
    })
    expect(parseJobDraft({ ...blank, max_adv: '30' })).toEqual({ ok: false, field: 'max_adv' })
  })
})
