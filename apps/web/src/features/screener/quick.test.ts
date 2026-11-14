/**
 * API pinned by tests (T14) — features/screener/quick.ts, pure, no React.
 *
 * Wire units follow the plan: % fields are percent numbers (5.3 = 5.3%), prices are thousand đồng.
 *  - PERIODS: { v: 'd1'|'w1'|'m1'|'m3'|'ytd', l: '1D'|'1T'|'1Th'|'3Th'|'YTD', n: 1|5|21|63|null, full }
 *    (d1.full === 'Hôm nay').
 *  - SCOPES: { v: 'all'|'vn30'|'HOSE'|'HNX'|'UPCOM', l }[]; MIN_VALUES = [1, 5, 20, 50, 200] (tỷ).
 *  - DEFAULT_QF = { scope: 'all', sector: '', minValue: 5, hideLocked: true }  (type QuickFilter).
 *  - fmtR(pct|null, d = 1): signed percent with the app's MINUS sign; null / NaN / ±Infinity → '—'.
 *  - perfQuery({ period, by, qf }, free), accQuery({ group, sort, qf }, free), bounceQuery({ sort, qf }, free)
 *    return the flat object that loadPerf / loadAcc / loadBounce take: the page keys plus
 *    scope/sector/minValue/hideLocked. free = true forces scope 'vn30'.
 *  - advCount(state, defaults): how many keys of `state` differ from `defaults` (popover badge).
 *  - mergeOrder(order, keys): prototype useFrozenOrder 'shown': keep `order` for keys still present,
 *    append new keys in `keys` order, drop leaving keys.
 *  - rankDelta(i, keys, sym): places `sym` would climb if re-sorted now: i - keys.indexOf(sym)
 *    (>0 = ▲, <0 = ▼, 0 = same or unknown symbol).
 *  - pollMs(page: 'perf'|'acc'|'bounce', freshEff: Freshness, sessionLive: boolean): number | null.
 *  - heatAlpha(period, pct|null): 0..1 = clamp(|pct| / cap, 0.06, 1) * 0.46, caps 7/12/25/50/80 (%).
 *  - accSummary(row): numbers only. accCheckItems(row): [{ key: 'box'|'er'|'vol'|'fails', label, met, value }].
 *  - bounceCheckItems(row): [{ key: 'near5'|'strength'|'closeLoc'|'vol', label, met, value }].
 *  - triggerGap(price, level): percent the price must move to reach the level, (level - price) / price * 100;
 *    null when price <= 0 or level is null.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_QF,
  MIN_VALUES,
  PERIODS,
  SCOPES,
  accCheckItems,
  accQuery,
  accSummary,
  advCount,
  bounceCheckItems,
  bounceQuery,
  fmtR,
  heatAlpha,
  initQuick,
  barsOutcome,
  isMinValue,
  liveFresh,
  mergeOrder,
  perfQuery,
  pollMs,
  quickReducer,
  rankDelta,
  screenersStale,
  scrBadge,
  sessionEndFetches,
  staleDay,
  triggerGap,
} from './quick'

const qf = { scope: 'HNX' as const, sector: 'steel', minValue: 20, hideLocked: false }

const acc = (over: Record<string, unknown> = {}) => ({
  symbol: 'HSG',
  box: { n: 34, from: '2026-09-21', hh: 26.1, ll: 24.5, width: 6.5, found: true },
  er: 0.21,
  volBoost: 1.8,
  cmf: 0.12,
  udv: 0.9,
  failsUp: ['2026-10-05', '2026-10-20'],
  failsDn: ['2026-10-12'],
  pre60: -4.2,
  trigger: 26.15,
  pos: 0.4,
  checks: { box: true, er: true, vol: true, fails: true },
  ...over,
})

const bnc = (over: Record<string, unknown> = {}) => ({
  symbol: 'STB',
  support: { level: 31.2, kind: 'swing', touches: 3, dist: 0.4 },
  strength: 1.84,
  closeLoc: 0.82,
  volX: 1.35,
  ...over,
})

describe('quick helpers', () => {
  it('PERIODS lists the five periods with labels and session counts', () => {
    expect(PERIODS.map((p) => p.v)).toEqual(['d1', 'w1', 'm1', 'm3', 'ytd'])
    expect(PERIODS.map((p) => p.l)).toEqual(['1D', '1T', '1Th', '3Th', 'YTD'])
    expect(PERIODS.map((p) => p.n)).toEqual([1, 5, 21, 63, null])
    expect(PERIODS[0].full).toBe('Hôm nay')
  })

  it('SCOPES lists all, VN30 and the three exchanges', () => {
    expect(SCOPES.map((s) => s.v)).toEqual(['all', 'vn30', 'HOSE', 'HNX', 'UPCOM'])
  })

  it('MIN_VALUES are the selectable liquidity floors in tỷ', () => {
    expect([...MIN_VALUES]).toEqual([1, 5, 20, 50, 200])
  })

  it('DEFAULT_QF is the default filter state (floor 5 tỷ = docs/10 illiquid)', () => {
    expect(DEFAULT_QF).toEqual({ scope: 'all', sector: '', minValue: 5, hideLocked: true })
  })

  it('fmtR formats percent with sign and shows — for null or non-finite', () => {
    expect(fmtR(5.34)).toBe('+5.3%')
    expect(fmtR(-2)).toBe('−2.0%')
    expect(fmtR(0)).toBe('±0.0%')
    expect(fmtR(5.346, 2)).toBe('+5.35%')
    for (const bad of [null, undefined, NaN, Infinity]) expect(fmtR(bad as number | null)).toBe('—')
  })

  it('perfQuery builds the loadPerf query', () => {
    expect(perfQuery({ period: 'm1', by: 'risk', qf }, false)).toEqual({
      period: 'm1',
      by: 'risk',
      ...qf,
    })
  })

  it('accQuery builds the loadAcc query', () => {
    expect(accQuery({ group: 'near', sort: 'top', qf }, false)).toEqual({
      group: 'near',
      sort: 'top',
      ...qf,
    })
  })

  it('bounceQuery builds the loadBounce query', () => {
    expect(bounceQuery({ sort: 'strength', qf }, false)).toEqual({ sort: 'strength', ...qf })
  })

  it('Free query is always vn30', () => {
    expect(perfQuery({ period: 'd1', by: 'ret', qf }, true).scope).toBe('vn30')
    expect(accQuery({ group: 'pass', sort: 'len', qf }, true).scope).toBe('vn30')
    expect(bounceQuery({ sort: 'dip', qf }, true).scope).toBe('vn30')
    // the other filters are untouched
    expect(bounceQuery({ sort: 'dip', qf }, true)).toMatchObject({ sector: 'steel', minValue: 20 })
  })

  it('advCount counts options that differ from their defaults', () => {
    const d = { by: 'ret', minValue: 5, hideLocked: true }
    expect(advCount(d, d)).toBe(0)
    expect(advCount({ ...d, by: 'risk' }, d)).toBe(1)
    expect(advCount({ by: 'risk', minValue: 50, hideLocked: false }, d)).toBe(3)
  })

  it('mergeOrder keeps the frozen order, drops leaving keys and appends entering keys', () => {
    expect(mergeOrder(['A', 'B', 'C', 'D'], ['D', 'B', 'E', 'A'])).toEqual(['A', 'B', 'D', 'E'])
    expect(mergeOrder([], ['X', 'Y'])).toEqual(['X', 'Y'])
    expect(mergeOrder(['A', 'B'], [])).toEqual([])
    expect(mergeOrder(['A', 'B'], ['A', 'B'])).toEqual(['A', 'B'])
  })

  it('rankDelta says how many places a symbol would move if re-sorted now', () => {
    const fresh = ['C', 'A', 'B']
    expect(rankDelta(2, fresh, 'C')).toBe(2) // shown 3rd, now 1st: ▲2
    expect(rankDelta(0, fresh, 'B')).toBe(-2) // shown 1st, now 3rd: ▼2
    expect(rankDelta(1, fresh, 'A')).toBe(0)
    expect(rankDelta(1, fresh, 'ZZZ')).toBe(0) // left the list
  })

  it('pollMs: perf 5 s, acc and bounce 30 s for realtime; 60 s delayed; none outside a live session', () => {
    expect(pollMs('perf', 'realtime', true)).toBe(5000)
    expect(pollMs('acc', 'realtime', true)).toBe(30000)
    expect(pollMs('bounce', 'realtime', true)).toBe(30000)
    for (const page of ['perf', 'acc', 'bounce'] as const) {
      expect(pollMs(page, 'delayed15', true)).toBe(60000)
      expect(pollMs(page, 'delayed', true)).toBe(60000)
      expect(pollMs(page, 'realtime', false)).toBeNull()
      expect(pollMs(page, 'delayed15', false)).toBeNull()
      expect(pollMs(page, 'closed', false)).toBeNull()
    }
  })

  it('heatAlpha scales with |change| up to the period cap (7/12/25/50/80%)', () => {
    const caps = { d1: 7, w1: 12, m1: 25, m3: 50, ytd: 80 } as const
    for (const [p, cap] of Object.entries(caps) as [keyof typeof caps, number][]) {
      expect(heatAlpha(p, cap)).toBeCloseTo(0.46, 5)
      expect(heatAlpha(p, -cap * 3)).toBeCloseTo(0.46, 5) // capped, sign-blind
      expect(heatAlpha(p, cap / 2)).toBeCloseTo(0.23, 5)
      expect(heatAlpha(p, 0)).toBeCloseTo(0.06 * 0.46, 5) // floor so a cell never vanishes
    }
    expect(heatAlpha('d1', null)).toBe(0)
  })

  it('accSummary never says Tích lũy/Phân phối and reports numbers only', () => {
    const s = accSummary(acc())
    expect(s).toContain('34 phiên')
    expect(s).toContain('1.8×')
    expect(s).toContain('0.12')
    expect(s).not.toMatch(/Tích lũy|Phân phối|dòng tiền đang/i)
    const neg = accSummary(acc({ cmf: -0.05 }))
    expect(neg).toContain('−0.05')
    expect(neg).not.toMatch(/Tích lũy|Phân phối|dòng tiền đang/i)
  })

  it('accSummary without volBoost says "chưa đủ 60 phiên trước hộp"', () => {
    const s = accSummary(acc({ volBoost: null }))
    expect(s).toContain('chưa đủ 60 phiên trước hộp')
    expect(s).not.toMatch(/null|NaN|undefined/)
  })

  it('accCheckItems lists the four docs/14 §2 checks with their values', () => {
    const items = accCheckItems(acc())
    expect(items.map((i) => i.key)).toEqual(['box', 'er', 'vol', 'fails'])
    expect(items.every((i) => i.met && i.label.length > 0)).toBe(true)
    expect(items.map((i) => i.value)).toEqual(['34 phiên · 6.5%', '0.21', '1.80×', '2↑ 1↓'])
    const none = accCheckItems(
      acc({ volBoost: null, checks: { box: true, er: false, vol: false, fails: true } }),
    )
    expect(none.map((i) => i.met)).toEqual([true, false, false, true])
    expect(none[2].value).toBe('—')
  })

  it('bounceCheckItems applies 0.5/1.5 ATR, 0.7 and 1.2× thresholds', () => {
    const ok = bounceCheckItems(bnc())
    expect(ok.map((i) => i.key)).toEqual(['near5', 'strength', 'closeLoc', 'vol'])
    expect(ok.map((i) => i.met)).toEqual([true, true, true, true])
    expect(ok.map((i) => i.value)).toEqual(['31.20', '1.8 ATR', '82%', '1.35×'])
    // boundaries: 1.5 ATR, 0.7 and 1.2× count; just below does not
    expect(
      bounceCheckItems(bnc({ strength: 1.5, closeLoc: 0.7, volX: 1.2 })).map((i) => i.met),
    ).toEqual([true, true, true, true])
    expect(
      bounceCheckItems(bnc({ strength: 1.49, closeLoc: 0.69, volX: 1.19 })).map((i) => i.met),
    ).toEqual([true, false, false, false])
  })

  it('bounceCheckItems: null measures are not met and show —', () => {
    const items = bounceCheckItems(
      bnc({ support: null, strength: null, closeLoc: null, volX: null }),
    )
    expect(items.map((i) => i.met)).toEqual([false, false, false, false])
    expect(items.map((i) => i.value)).toEqual(['—', '—', '—', '—'])
  })

  it('triggerGap is the % the price must move to reach the level', () => {
    expect(triggerGap(25, 26)).toBeCloseTo(4, 6)
    expect(triggerGap(26, 25)).toBeCloseTo(-3.846154, 5)
    expect(triggerGap(0, 25)).toBeNull()
    expect(triggerGap(25, null)).toBeNull()
  })
})

describe('quickReducer (which response may be applied)', () => {
  const view = (tag: string, missing: string[] = []) => ({
    data: tag,
    meta: { freshness: 'closed' as const, asOf: '2026-11-06T00:00:00Z', source: 'db', missing },
  })
  const start = (s: ReturnType<typeof initQuick<string>>, id: number) =>
    quickReducer(s, { type: 'start', id })
  const land = (s: ReturnType<typeof initQuick<string>>, id: number, key: string, tag: string) =>
    quickReducer(s, { type: 'land', id, key, view: view(tag) })

  it('starts from the initial view and key, not pending', () => {
    const s = initQuick('k1', view('init'))
    expect(s).toMatchObject({ key: 'k1', pending: false })
    expect(s.view.data).toBe('init')
  })

  it('applies only the latest request: a stale response is ignored', () => {
    let s = initQuick('k1', view('init'))
    s = start(s, 1)
    s = start(s, 2)
    s = land(s, 1, 'k1', 'old')
    expect(s.view.data).toBe('init')
    expect(s.pending).toBe(true)
    s = land(s, 2, 'k2', 'new')
    expect(s.view.data).toBe('new')
    expect(s.pending).toBe(false)
  })

  it('the key of the applied response changes only when that data lands (frozen order reset)', () => {
    let s = initQuick('d1', view('init'))
    s = start(s, 1)
    expect(s.key).toBe('d1')
    s = land(s, 1, 'ytd', 'ytd data')
    expect(s.key).toBe('ytd')
  })

  it('abandon clears pending and drops the in-flight response (back to the first key)', () => {
    let s = initQuick('d1', view('init'))
    s = start(s, 1)
    s = quickReducer(s, { type: 'abandon' })
    expect(s.pending).toBe(false)
    s = land(s, 1, 'w1', 'late')
    expect(s.view.data).toBe('init')
    expect(s.key).toBe('d1')
  })

  it('a failed current request keeps the data, marks screeners missing and clears pending', () => {
    let s = initQuick('d1', view('init'))
    s = start(s, 1)
    s = quickReducer(s, { type: 'fail', id: 1 })
    expect(s.view.data).toBe('init')
    expect(s.view.meta.missing).toEqual(['screeners'])
    expect(s.pending).toBe(false)
    expect(s.key).toBe('d1')
  })

  it('a stale failure is ignored', () => {
    let s = initQuick('d1', view('init'))
    s = start(s, 1)
    s = start(s, 2)
    s = quickReducer(s, { type: 'fail', id: 1 })
    expect(s.view.meta.missing).toEqual([])
    expect(s.pending).toBe(true)
  })
})

describe('sessionEndFetches (final fetch when the session turns off)', () => {
  it('realtime: one fetch right away on live → off', () => {
    expect(sessionEndFetches(true, false, 'realtime')).toEqual([0])
  })
  it('delayed tiers: one now and one 15 minutes later', () => {
    expect(sessionEndFetches(true, false, 'delayed')).toEqual([0, 15 * 60_000])
    expect(sessionEndFetches(true, false, 'delayed15')).toEqual([0, 15 * 60_000])
  })
  it('no fetch without a live → off transition', () => {
    expect(sessionEndFetches(false, false, 'realtime')).toEqual([])
    expect(sessionEndFetches(true, true, 'realtime')).toEqual([])
    expect(sessionEndFetches(false, true, 'delayed')).toEqual([])
  })
})

describe('minValue validator (S4)', () => {
  it('accepts exactly the offered floors', () => {
    for (const v of MIN_VALUES) expect(isMinValue(v)).toBe(true)
    for (const v of [0, 2, 7, 10, 100, 201, 1000, 5.5]) expect(isMinValue(v)).toBe(false)
  })
})

describe('stale screeners (S1)', () => {
  const m = (missing: string[], source = 'db') => ({
    freshness: 'closed' as const,
    asOf: '2026-11-06T00:00:00Z',
    source,
    missing,
  })
  it('screenersStale is true only for screeners_stale, never for the outage flag', () => {
    expect(screenersStale(m(['screeners_stale']))).toBe(true)
    expect(screenersStale(m(['screeners']))).toBe(false)
    expect(screenersStale(m([]))).toBe(false)
  })
  it('staleDay is the measurement day as dd/mm when stale, else null', () => {
    expect(staleDay(m(['screeners_stale']))).toBe('06/11')
    expect(staleDay(m([]))).toBeNull()
  })
})

describe('follow-ups of the Bộ lọc review (S7, S8, N1, N2)', () => {
  const meta = (missing: string[]) => ({
    freshness: 'closed' as const,
    asOf: '2026-11-06T00:00:00Z',
    source: 'db',
    missing,
  })
  // 09/11 23:30 UTC is already 10/11 in Ho Chi Minh.
  const lateUtc = new Date('2026-11-09T23:30:00Z')
  const afternoon = new Date('2026-11-09T08:00:00Z')

  it('scrBadge: stale is closed at the screener day; intraday uses today (VN); else the screener day', () => {
    expect(scrBadge(meta(['screeners_stale']), true, afternoon)).toEqual({
      state: 'closed',
      closedAt: '06/11',
    })
    expect(scrBadge(meta([]), true, afternoon)).toEqual({ closedAt: '09/11' })
    expect(scrBadge(meta([]), true, lateUtc)).toEqual({ closedAt: '10/11' })
    expect(scrBadge(meta([]), false, afternoon)).toEqual({ closedAt: '06/11' })
  })

  it('barsOutcome: missing bars is a failure, empty data alone is not', () => {
    const bar = { d: '06/11', y: 2026, o: 1, h: 1, l: 1, c: 1, v: 1 }
    const view = (data: unknown[], missing: string[]) =>
      ({ data, meta: { ...meta(missing), missing } }) as never
    expect(barsOutcome(view([], ['bars']))).toEqual({ bars: null, failed: true })
    expect(barsOutcome(view([], []))).toEqual({ bars: null, failed: false })
    expect(barsOutcome(view([bar], []))).toEqual({ bars: [bar], failed: false })
  })

  it('session end after delayed15 still schedules the +15 min fetch when freshEff turns closed', () => {
    // The status message flips live → off and delayed15 → closed in the same render.
    const last = liveFresh('delayed15', false, 'closed')
    expect(last).toBe('delayed15')
    expect(sessionEndFetches(true, false, last)).toEqual([0, 15 * 60_000])
    expect(liveFresh('closed', true, 'realtime')).toBe('realtime')
  })

  it('scrBadge invents no date for an outage view (guarded downMeta: source none)', () => {
    const down = {
      freshness: 'down' as const,
      asOf: '2026-11-09T08:00:00Z',
      source: 'none',
      missing: ['screeners'],
    }
    expect(scrBadge(down, false, afternoon)).toEqual({ state: 'down' })
  })

  it('a failed poll keeps screeners_stale next to the outage flag', () => {
    const v = { data: 1, meta: meta(['screeners_stale']) }
    const s = quickReducer(initQuick('k', v), { type: 'start', id: 1 })
    expect(quickReducer(s, { type: 'fail', id: 1 }).view.meta.missing.sort()).toEqual([
      'screeners',
      'screeners_stale',
    ])
  })

  it('init with the same view is a no-op (no extra render on mount)', () => {
    const v = { data: 1, meta: meta([]) }
    const s = initQuick('k', v)
    expect(quickReducer(s, { type: 'init', key: 'k', view: v })).toBe(s)
  })

  it('init replaces the view while idle and is ignored while a fetch is pending', () => {
    const v = (n: number) => ({ data: n, meta: meta([]) })
    const idle = initQuick('k', v(1))
    expect(quickReducer(idle, { type: 'init', key: 'k', view: v(2) }).view.data).toBe(2)
    const busy = quickReducer(idle, { type: 'start', id: 1 })
    expect(quickReducer(busy, { type: 'init', key: 'k', view: v(2) }).view.data).toBe(1)
  })
})
