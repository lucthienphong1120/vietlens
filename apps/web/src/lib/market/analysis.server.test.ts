import { beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ json: vi.fn() }))
vi.mock('./gateway', async (orig) => ({
  ...(await orig<typeof import('./gateway')>()),
  gatewayClient: () => ({ json: fake.json }),
}))
const quota = vi.hoisted(() => ({ unlocked: [] as string[], fail: null as Error | null }))
vi.mock('./quota.server', () => ({
  quotaOwner: async () => 'u:test',
  deskUnlocked: async () => {
    if (quota.fail) throw quota.fail
    return quota.unlocked
  },
  FREE_EXTRA_PER_DAY: 5,
}))

import { GatewayRejected, GatewayUnavailable } from './gateway'
import {
  loadAcc,
  loadBounce,
  loadCompare,
  loadDesk,
  loadPerf,
  loadPerfRrg,
  loadQuotes,
  loadScreenBacktest,
  runScreen,
  searchSymbols,
} from './analysis.server'

const pro = { tier: 'pro' as const, user: '1' }
const free = { tier: 'free' as const, user: '' }
const meta = { freshness: 'closed', asOf: '2026-11-06T00:00:00Z', source: 'db', missing: [] }
const row = (symbol: string, vn30 = false) => ({
  symbol,
  name: `Công ty ${symbol}`,
  exchange: 'HOSE',
  sector: 'Thép',
  sectorId: 'steel',
  phase: 'leading',
  price: 27.35,
  change: 1.3,
  stage: 'Sát điểm mua',
  verdict: 'early',
  convergence: 78,
  early: 74,
  vn30,
  volX: 1.42,
  pivotDist: -1.8,
  pivot: 27.85,
  rs: [102.5, 101.2],
  scores: [82, 71, 77, 64, 58, 69],
})
const deskPage = (over = {}) => ({
  items: [row('HPG', true)],
  teaser: [
    { symbol: 'HSG', name: 'Hoa Sen', exchange: 'HOSE', sector: 'Thép', price: 20.1, change: 3.08 },
  ],
  lockedRest: 0,
  total: 2,
  page: 1,
  pages: 1,
  pageSize: 50,
  universe: 2,
  remaining: 5,
  sectors: [{ id: 'steel', name: 'Thép' }],
  ...over,
})

beforeEach(() => {
  fake.json.mockReset()
  quota.unlocked = []
  quota.fail = null
})

describe('loadDesk', () => {
  it('asks the gateway for the filtered page and maps it 1:1', async () => {
    fake.json.mockResolvedValue({ data: deskPage(), meta })
    const d = await loadDesk('desk', { sector: 'steel', sort: 'early', page: 2 }, pro, 'gateway')
    const [path, ctx] = fake.json.mock.calls[0]
    expect(ctx).toBe(pro)
    const u = new URL(path, 'http://x')
    expect(u.pathname).toBe('/internal/v1/desk')
    expect(Object.fromEntries(u.searchParams)).toEqual({
      sector: 'steel',
      sort: 'early',
      page: '2',
    })
    expect(d.view.data.items[0]).toEqual(row('HPG', true))
    expect(d.view.data.teaser[0].symbol).toBe('HSG')
    expect(d.quota).toBeNull()
  })

  it('Free: sends the symbols unlocked today and reports the quota', async () => {
    quota.unlocked = ['HSG', 'NKG']
    fake.json.mockResolvedValue({ data: deskPage({ remaining: 3 }), meta })
    const d = await loadDesk('desk', {}, free, 'gateway')
    const u = new URL(fake.json.mock.calls[0][0], 'http://x')
    expect(u.searchParams.get('unlocked')).toBe('HSG,NKG')
    expect(d.quota).toEqual({ limit: 5, remaining: 3 })
  })

  // R5: an app-DB error must not reach the SSR HTML.
  it('quota read failure → generic error, logged server-side', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    quota.fail = new Error('password authentication failed for user "hm_web" at db:5432')
    const e = await loadDesk('desk', {}, free, 'gateway').catch((x: unknown) => x)
    expect((e as Error).message).toBe('analysis data unavailable')
    expect(err).toHaveBeenCalled()
    expect(fake.json).not.toHaveBeenCalled()
  })

  it('radar uses /radar and does not touch the quota', async () => {
    quota.unlocked = ['HSG']
    fake.json.mockResolvedValue({ data: deskPage(), meta })
    await loadDesk('radar', {}, free, 'gateway')
    const u = new URL(fake.json.mock.calls[0][0], 'http://x')
    expect(u.pathname).toBe('/internal/v1/radar')
    expect(u.searchParams.has('unlocked')).toBe(false)
  })

  it('gateway down → an empty page with desk missing, not an exception', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayUnavailable(503))
    const d = await loadDesk('desk', {}, pro, 'gateway')
    expect(d.view.meta.missing).toContain('desk')
    expect(d.view.data.items).toEqual([])
    expect(d.view.meta.freshness).toBe('down')
  })

  it('gateway rejection → generic error, details only in the server log', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayRejected(401))
    const e = await loadDesk('desk', {}, pro, 'gateway').catch((x: unknown) => x)
    expect((e as Error).message).toBe('analysis data unavailable')
    expect(e).not.toBeInstanceOf(GatewayRejected)
    expect(err).toHaveBeenCalled()
  })

  it('snapshot source: Free radar shows the top 10 only', async () => {
    const d = await loadDesk('radar', { minEarly: 0 }, free, 'snapshot')
    expect(d.view.data.items.length).toBeLessThanOrEqual(10)
    expect(d.view.data.items.length + d.view.data.lockedRest).toBe(d.view.data.total)
    expect(fake.json).not.toHaveBeenCalled()
  })

  it('snapshot source: Free desk shows VN30 in full and the rest as teasers', async () => {
    const d = await loadDesk('desk', {}, free, 'snapshot')
    expect(d.view.data.items.every((r) => r.vn30)).toBe(true)
    expect(d.view.data.teaser.length).toBeGreaterThan(0)
    expect(JSON.stringify(d.view.data.teaser)).not.toContain('convergence')
  })
})

describe('runScreen', () => {
  it('encodes criteria as key:value and maps the result', async () => {
    fake.json.mockResolvedValue({
      data: {
        funnel: [{ k: 'pe', n: 1 }],
        items: [{ ...row('HPG', true), pe: 12.5, roe: 18.2, epsG: 25, sectorForeignNet: 120 }],
        lockedRest: 0,
        total: 1,
        universe: 3,
      },
      meta,
    })
    const r = await runScreen({ trend: 1, pe: 18 }, pro)
    const u = new URL(fake.json.mock.calls[0][0], 'http://x')
    expect(u.pathname).toBe('/internal/v1/screener')
    expect(u.searchParams.get('c')).toBe('trend:1,pe:18')
    expect(r.data.items[0].pe).toBe(12.5)
    expect(r.data.funnel).toEqual([{ k: 'pe', n: 1 }])
  })

  it('outage → screener missing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayUnavailable('timeout'))
    const r = await runScreen({}, pro)
    expect(r.meta.missing).toContain('screener')
    expect(r.data.items).toEqual([])
  })
})

describe('loadScreenBacktest', () => {
  it('encodes criteria as key:value against the backtest route', async () => {
    fake.json.mockResolvedValue({
      data: {
        d: ['2026-11-13'],
        nav: [100],
        benchNav: [100],
        nNames: [3],
        stats: { total: 0, cagr: null, maxDD: 0, posWeeks: 0 },
        benchStats: { total: 0, cagr: null, maxDD: 0, posWeeks: 0 },
        weeks: 1,
        skipped: 0,
        locked: [],
      },
      meta,
    })
    const r = await loadScreenBacktest({ trend: 1, pe: 18 }, pro)
    const u = new URL(fake.json.mock.calls[0][0], 'http://x')
    expect(u.pathname).toBe('/internal/v1/screener/backtest')
    expect(u.searchParams.get('c')).toBe('trend:1,pe:18')
    expect(r.data.nav).toEqual([100])
  })

  it('outage -> screener_backtest missing with empty columns', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayUnavailable('timeout'))
    const r = await loadScreenBacktest({}, pro)
    expect(r.meta.missing).toContain('screener_backtest')
    expect(r.data.d).toEqual([])
    expect(r.data.nav).toEqual([])
  })
})

describe('searchSymbols / loadQuotes / loadCompare', () => {
  it('search hits come from the gateway', async () => {
    fake.json.mockResolvedValue({
      data: {
        items: [{ symbol: 'HPG', name: 'Hòa Phát', exchange: 'HOSE', sector: 'Thép', vn30: true }],
      },
      meta,
    })
    const hits = await searchSymbols('hoa phat', 8, free, 'gateway')
    expect(new URL(fake.json.mock.calls[0][0], 'http://x').searchParams.get('q')).toBe('hoa phat')
    expect(hits[0].symbol).toBe('HPG')
  })

  it('search outage → no hits, no throw', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayUnavailable(503))
    expect(await searchSymbols('hp', 8, free, 'gateway')).toEqual([])
  })

  it('quotes pass the symbol list through', async () => {
    fake.json.mockResolvedValue({ data: { items: [], unknown: ['ZZZ'] }, meta })
    const q = await loadQuotes(['HPG', 'ZZZ'], pro)
    expect(new URL(fake.json.mock.calls[0][0], 'http://x').searchParams.get('symbols')).toBe(
      'HPG,ZZZ',
    )
    expect(q.data.unknown).toEqual(['ZZZ'])
  })

  it('compare: Free gets the locked block as is', async () => {
    fake.json.mockResolvedValue({ data: { locked: true, upgrade: 'pro' }, meta })
    const c = await loadCompare(['HPG', 'HSG'], free)
    expect(c.data).toEqual({ locked: true, upgrade: 'pro' })
  })

  it('compare: no symbols → no gateway call', async () => {
    const c = await loadCompare([], pro)
    expect(fake.json).not.toHaveBeenCalled()
    expect(c.data).toMatchObject({ items: [] })
  })
})

describe('screeners (Bộ lọc nhanh)', () => {
  const scr = (path: string) => {
    const u = new URL(fake.json.mock.calls[0][0], 'http://x')
    expect(u.pathname).toBe(path)
    return Object.fromEntries(u.searchParams)
  }
  const perfData = {
    period: 'm1',
    by: 'risk',
    items: [],
    total: 0,
    thin: 0,
    lockedRest: 0,
    universe: 0,
    intraday: false,
    breadth: { n: 0, up: 0, median: null, withCeil: 0 },
    sectors: [],
  }

  it('loadPerf passes period/by/scope/sector/minValue/hideLocked', async () => {
    fake.json.mockResolvedValue({ data: perfData, meta })
    const r = await loadPerf(
      { period: 'm1', by: 'risk', scope: 'HOSE', sector: 'steel', minValue: 20, hideLocked: false },
      pro,
    )
    expect(fake.json.mock.calls[0][1]).toBe(pro)
    expect(scr('/internal/v1/screeners/performance')).toEqual({
      period: 'm1',
      by: 'risk',
      scope: 'HOSE',
      sector: 'steel',
      minValue: '20',
      hideLocked: '0',
    })
    expect(r.data.by).toBe('risk')
  })

  it('loadPerf hideLocked true is sent as 1; an empty sector is not sent', async () => {
    fake.json.mockResolvedValue({ data: perfData, meta })
    await loadPerf(
      { period: 'd1', by: 'ret', scope: 'all', sector: '', minValue: 5, hideLocked: true },
      pro,
    )
    const q = scr('/internal/v1/screeners/performance')
    expect(q.hideLocked).toBe('1')
    expect('sector' in q).toBe(false)
  })

  it('loadPerfRrg calls /screeners/performance/rrg with the board query', async () => {
    fake.json.mockResolvedValue({ data: { items: [], asOf: '2026-11-06' }, meta })
    const res = await loadPerfRrg(
      { period: 'm1', by: 'risk', scope: 'HOSE', sector: 'steel', minValue: 20, hideLocked: false },
      pro,
    )
    expect(res.data.asOf).toBe('2026-11-06')
    expect(fake.json.mock.calls[0][1]).toBe(pro)
    expect(scr('/internal/v1/screeners/performance/rrg')).toEqual({
      period: 'm1',
      by: 'risk',
      scope: 'HOSE',
      sector: 'steel',
      minValue: '20',
      hideLocked: '0',
    })
  })

  it("loadPerfRrg falls back to empty items with missing 'screeners_rrg' on a 503", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayUnavailable(503))
    const r = await loadPerfRrg(
      { period: 'd1', by: 'ret', scope: 'all', sector: '', minValue: 5, hideLocked: true },
      pro,
    )
    expect(r.data.items).toEqual([])
    expect(r.data.asOf).toBeNull()
    expect(r.meta.missing).toContain('screeners_rrg')
  })

  it('loadAcc passes group/sort and the common filters to /accumulation', async () => {
    fake.json.mockResolvedValue({ data: { items: [] }, meta })
    await loadAcc(
      { group: 'near', sort: 'vol', scope: 'vn30', sector: '', minValue: 50, hideLocked: true },
      free,
    )
    expect(scr('/internal/v1/screeners/accumulation')).toEqual({
      group: 'near',
      sort: 'vol',
      scope: 'vn30',
      minValue: '50',
      hideLocked: '1',
    })
  })

  it('loadBounce passes sort and the common filters to /bounce', async () => {
    fake.json.mockResolvedValue({ data: { items: [] }, meta })
    await loadBounce(
      { sort: 'support', scope: 'HNX', sector: 'bank', minValue: 1, hideLocked: false },
      pro,
    )
    expect(scr('/internal/v1/screeners/bounce')).toEqual({
      sort: 'support',
      scope: 'HNX',
      sector: 'bank',
      minValue: '1',
      hideLocked: '0',
    })
  })

  it("screeners outage gives missing ['screeners'] and empty arrays", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayUnavailable(503))
    const base = { scope: 'all' as const, sector: '', minValue: 5, hideLocked: true }
    const p = await loadPerf({ ...base, period: 'd1', by: 'ret' }, pro)
    expect(p.meta.missing).toEqual(['screeners'])
    expect(p.meta.freshness).toBe('down')
    expect(p.data.items).toEqual([])
    expect(p.data.sectors).toEqual([])
    expect(p.data.breadth).toMatchObject({ n: 0, up: 0, median: null })
    const a = await loadAcc({ ...base, group: 'pass', sort: 'len' }, pro)
    expect(a.meta.missing).toEqual(['screeners'])
    expect(a.data.items).toEqual([])
    expect(a.data.sectors).toEqual([])
    expect(a.data.counts).toEqual({ pass: 0, near: 0 })
    const b = await loadBounce({ ...base, sort: 'dip' }, pro)
    expect(b.meta.missing).toEqual(['screeners'])
    expect(b.data.items).toEqual([])
    expect(b.data.points).toEqual([])
    expect(b.data.sectors).toEqual([])
    expect(b.data.lockedSymbols).toEqual([])
  })

  it('screeners rejection throws a generic Error', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    fake.json.mockRejectedValue(new GatewayRejected(401))
    const base = { scope: 'all' as const, sector: '', minValue: 5, hideLocked: true }
    for (const call of [
      () => loadPerf({ ...base, period: 'd1', by: 'ret' }, pro),
      () => loadAcc({ ...base, group: 'pass', sort: 'len' }, pro),
      () => loadBounce({ ...base, sort: 'dip' }, pro),
    ]) {
      const e = await call().catch((x: unknown) => x)
      expect((e as Error).message).toBe('analysis data unavailable')
      expect(e).not.toBeInstanceOf(GatewayRejected)
    }
    expect(err).toHaveBeenCalled()
  })
})
