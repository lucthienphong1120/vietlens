import { describe, expect, it, vi } from 'vitest'
import { gatewayClient } from './gateway'
import {
  loadLandingData,
  loadMacro,
  loadMarketContextFrom,
  loadNews,
  loadNewsArticle,
  loadOverview,
  loadRegimeScreen,
  loadSectorWaves,
  relTime,
  toNews,
  toOverview,
  toRegime,
  toSector,
  type WireOverview,
  type WireRegime,
  type WireSector,
} from './pages.server'

const SECRET = 'a-test-secret-that-is-long-enough-0123'
const ctx = { tier: 'free' as const, user: '' }
const NOW = new Date('2026-11-08T03:00:00Z')
const lockPro = { locked: true as const, upgrade: 'pro' as const }

const wireRegime: WireRegime = {
  key: 'confirmed_uptrend',
  label: 'Uptrend xác nhận',
  exposure: 85,
  since: '2026-10-21',
  sessions: 13,
  distributionDays: 2,
  distributionWindow: 25,
  distributionThreshold: 4,
  reasons: [{ k: 'Độ rộng', v: '62%', text: 'trên MA50' }],
}
const wireSector: WireSector = {
  id: 'steel',
  code: '1700',
  name: 'Thép và Vật liệu',
  short: 'Thép',
  level: 2,
  phase: 'improving',
  rs: 98.5,
  mom: 105.7,
  score: 73,
  delta: 9,
  share: 9.8,
  index: 386.2,
  indexChange: 2.48,
  foreignNet: 74,
  propNet: -38,
  tail: [
    [98.5, 105.7],
    [97, 104],
  ],
  history: ['lagging', 'improving'],
  spark: [380, 386.2],
}
const wireNews = {
  slug: 'hpg-lai-quy-3',
  title: 'HPG lãi quý 3',
  summary: 'Lợi nhuận tăng 30%.',
  sentiment: 'pos' as const,
  category: 'Doanh nghiệp',
  impact: 'Tác động cao',
  publishedAt: '2026-11-08T01:00:00Z',
  source: 'VCI',
  url: 'https://example.vn/hpg',
  symbols: ['HPG'],
}
const wireMover: WireOverview['gainers'][number] = {
  symbol: 'HPG',
  name: 'Hòa Phát',
  exchange: 'HOSE',
  sector: 'Thép và Vật liệu',
  sectorId: 'steel',
  phase: 'improving',
  price: 28.45,
  change: 1.97,
  stage: 'Vượt nền',
  verdict: 'early',
  convergence: 82,
  early: 79,
  vn30: true,
  volX: 1.8,
  pivotDist: 2.1,
  pivot: 27.86,
  rs: [104.2, 101.3],
  scores: [88, 70, 75, 60, 55, 65],
}
const wireOverview: WireOverview = {
  indices: [
    {
      id: 'VNINDEX',
      name: 'VN-Index',
      value: 1284.36,
      change: 0.92,
      points: 11.71,
      traded: 21_480_000_000_000,
      spark: [1270, 1284.36],
    },
  ],
  vnindex: [
    { d: '2026-10-21', v: 1193 },
    { d: '2026-11-06', v: 1284.36 },
  ],
  ftdIndex: 0,
  regime: wireRegime,
  breadth: {
    adv: 248,
    dec: 146,
    unch: 72,
    ceil: 9,
    floor: 2,
    aboveMA50: 62,
    newHigh: 31,
    newLow: 6,
  },
  brief: ['VNINDEX đóng cửa tại 1,284.36'],
  sectors: [wireSector],
  opportunities: [],
  gainers: [wireMover],
  losers: [{ ...wireMover, symbol: 'VNM', change: -0.82, volX: 1 }],
  changes: {
    d: '2026-11-06',
    rows: [
      {
        symbol: 'HPG',
        name: 'Hòa Phát',
        exchange: 'HOSE',
        price: 28.45,
        change: 1.97,
        stage: 'Vượt nền',
        from: 'watch',
        to: 'early',
        breakout: 'confirmed',
      },
    ],
  },
  news: [wireNews],
  totalTickers: 1516,
}
const meta = { freshness: 'closed' as const, asOf: '2026-11-06', source: 'db', missing: [] }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const client = (impl: (url: string) => Response | Promise<Response>) => {
  const fetch = vi.fn(async (url: string | URL | Request) => impl(String(url)))
  return {
    fetch,
    c: gatewayClient({
      baseUrl: 'http://gw',
      secret: SECRET,
      fetch: fetch as typeof globalThis.fetch,
    }),
  }
}

describe('market page mappers', () => {
  it('maps the overview: dd/mm dates, traded in tỷ, relative news time', () => {
    const o = toOverview(wireOverview, NOW)
    expect(o.indices[0]).toEqual({
      id: 'VNINDEX',
      value: 1284.36,
      change: 0.92,
      points: 11.71,
      traded: '21.480 tỷ',
      spark: [1270, 1284.36],
    })
    expect(o.vnindex).toEqual([
      { d: '21/10', v: 1193 },
      { d: '06/11', v: 1284.36 },
    ])
    expect(o.ftdIndex).toBe(0)
    expect(o.regime).toMatchObject({ key: 'confirmed_uptrend', exposure: 85, since: '21/10' })
    expect(o.regime.exposureLock).toBeUndefined()
    expect(o.breadth.adv).toBe(248)
    expect(o.news[0]).toMatchObject({
      slug: 'hpg-lai-quy-3',
      time: '2 giờ trước',
      sentiment: 'pos',
    })
    expect(o.totalTickers).toBe(1516)
    expect(o.gainers.map((r) => [r.symbol, r.change, r.volX])).toEqual([['HPG', 1.97, 1.8]])
    expect(o.losers.map((r) => [r.symbol, r.change])).toEqual([['VNM', -0.82]])
    expect(o.changes?.rows[0]).toMatchObject({ symbol: 'HPG', from: 'watch', to: 'early' })
  })

  it('keeps locked numbers out of the view and marks the lock', () => {
    const r = toRegime({ ...wireRegime, exposure: lockPro })
    expect(r.exposure).toBe(0)
    expect(r.exposureLock).toEqual(lockPro)
    const s = toSector({
      ...wireSector,
      foreignNet: lockPro,
      propNet: lockPro,
      tail: [[98.5, 105.7]],
    })
    expect(s).toMatchObject({ foreignNet: 0, propNet: 0, flowLock: lockPro })
    expect(s.tail).toEqual([[98.5, 105.7]])
    expect(toSector(wireSector).flowLock).toBeUndefined()
  })

  it('fills absent regime/breadth with empty placeholders (meta.missing tells the page)', () => {
    const o = toOverview(
      { ...wireOverview, regime: null, breadth: null, indices: [], ftdIndex: -1 },
      NOW,
    )
    expect(o.regime.reasons).toEqual([])
    expect(o.breadth.adv).toBe(0)
    expect(o.ftdIndex).toBe(-1)
  })

  it('formats relative news time', () => {
    expect(relTime('2026-11-08T02:48:00Z', NOW)).toBe('12 phút trước')
    expect(relTime('2026-11-07T22:00:00Z', NOW)).toBe('5 giờ trước')
    expect(relTime('2026-11-05T09:00:00Z', NOW)).toBe('05/11')
    expect(toNews({ ...wireNews, impact: '' }, NOW).impact).toBe('')
  })

  it('keeps only http(s) news links', () => {
    expect(toNews({ ...wireNews, url: 'javascript:alert(1)' }, NOW).url).toBe('')
    expect(toNews({ ...wireNews, url: 'https://example.vn/x' }, NOW).url).toBe(
      'https://example.vn/x',
    )
  })
})

describe('market page loaders', () => {
  it('loadOverview calls /overview with the tier token and maps it', async () => {
    const { c, fetch } = client(() => json({ data: wireOverview, meta }))
    const v = await loadOverview(ctx, c)
    expect(fetch.mock.calls[0][0]).toBe('http://gw/internal/v1/overview')
    expect(v.data.indices[0].traded).toBe('21.480 tỷ')
    expect(v.meta).toEqual(meta)
  })

  it('loadOverview degrades to an all-missing view when the gateway is down', async () => {
    const { c } = client(() => json({}, 503))
    const v = await loadOverview(ctx, c)
    expect(v.meta.freshness).toBe('down')
    expect(v.meta.missing).toEqual(
      expect.arrayContaining([
        'indices',
        'regime',
        'vnindex',
        'sectors',
        'breadth',
        'brief',
        'news',
      ]),
    )
    expect(v.data.indices).toEqual([])
  })

  it('a contract error is rethrown generic (no upstream detail in the SSR payload)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { c } = client(() => json({ error: { code: 'bad' } }, 400))
    await expect(loadOverview(ctx, c)).rejects.toThrow(/^market data unavailable$/)
    err.mockRestore()
  })

  it('loadSectorWaves passes the level and maps level/maxLevel/stocks', async () => {
    const { c, fetch } = client(() =>
      json({ data: { level: 1, maxLevel: 1, sectors: [wireSector], stocks: [] }, meta }),
    )
    const v = await loadSectorWaves(ctx, 3, c)
    expect(fetch.mock.calls[0][0]).toBe('http://gw/internal/v1/sectors/waves?level=3')
    expect(v.data).toMatchObject({ level: 1, maxLevel: 1, stocks: [] })
    expect(v.data.sectors[0].id).toBe('steel')
  })

  it('loadRegimeScreen maps history or its lock', async () => {
    const { c } = client(() =>
      json({
        data: {
          regime: wireRegime,
          history: [{ d: '2026-11-06', key: 'confirmed_uptrend' }],
          vnindex: wireOverview.vnindex,
          ftdIndex: 0,
        },
        meta,
      }),
    )
    const v = await loadRegimeScreen(ctx, c)
    expect(v.data.history).toEqual([{ d: '06/11', key: 'confirmed_uptrend' }])
    const { c: c2 } = client(() =>
      json({
        data: {
          regime: wireRegime,
          history: { locked: true, upgrade: 'max' },
          vnindex: [],
          ftdIndex: -1,
        },
        meta,
      }),
    )
    expect((await loadRegimeScreen(ctx, c2)).data.history).toEqual({ locked: true, upgrade: 'max' })
  })

  it('loadMacro maps series points to dd/mm', async () => {
    const { c } = client(() =>
      json({
        data: {
          series: [
            {
              code: 'VN_OVERNIGHT',
              name: 'LS liên NH qua đêm',
              unit: '%',
              freq: 'daily',
              source: 'SBV',
              points: [{ d: '2026-11-06', v: 3.82 }],
            },
          ],
          sectorLinks: { locked: true, upgrade: 'max' },
        },
        meta: { ...meta, missing: ['events'] },
      }),
    )
    const v = await loadMacro(ctx, c)
    expect(v.data.series[0].points).toEqual([{ d: '06/11', v: 3.82 }])
    expect(v.data.sectorLinks).toEqual({ locked: true, upgrade: 'max' })
    expect(v.meta.missing).toEqual(['events'])
  })

  it('loadNews builds the query string; loadNewsArticle returns null on 404', async () => {
    const { c, fetch } = client((url) =>
      url.includes('/news/')
        ? json({}, 404)
        : json({ data: { items: [wireNews], total: 41, page: 2, limit: 20 }, meta }),
    )
    const v = await loadNews(ctx, { symbol: 'HPG', sentiment: 'neg', impact: 'high', page: 2 }, c)
    expect(fetch.mock.calls[0][0]).toBe(
      'http://gw/internal/v1/news?symbol=HPG&sentiment=neg&impact=high&page=2',
    )
    expect(v.data).toMatchObject({ total: 41, page: 2, limit: 20 })
    expect(v.data.items[0].url).toBe('https://example.vn/hpg')
    expect(await loadNewsArticle(ctx, 'khong-co', c)).toBeNull()
  })

  it('loadMarketContextFrom maps /universe into MarketContext', async () => {
    const row = {
      symbol: 'HPG',
      name: 'Hòa Phát',
      exchange: 'HOSE',
      sector: 'Thép và Vật liệu',
      sectorId: 'steel',
      phase: 'improving',
      price: 28.45,
      change: 1.97,
      stage: 'Vượt nền',
      verdict: 'early',
      convergence: 82,
      early: 79,
      vn30: true,
      volX: 1.8,
      pivotDist: 2.1,
      pivot: 27.86,
      rs: [104.2, 101.3],
      scores: [88, 70, 75, 60, 55, 65],
    }
    const { c, fetch } = client(() =>
      json({
        data: {
          rows: [row],
          sectors: [wireSector],
          indices: wireOverview.indices,
          regime: wireRegime,
          vnindex: wireOverview.vnindex,
          ftdIndex: 0,
        },
        meta,
      }),
    )
    const m = await loadMarketContextFrom(ctx, c)
    expect(fetch.mock.calls[0][0]).toBe('http://gw/internal/v1/universe')
    expect(m.rows).toEqual([row])
    expect(m.sectors[0].id).toBe('steel')
    expect(m.regime.since).toBe('21/10')
    expect(m.vnindex[1]).toEqual({ d: '06/11', v: 1284.36 })
    expect(m.indices[0].traded).toBe('21.480 tỷ')
    expect(m.meta).toEqual(meta)
  })
})

describe('landing data (public, Max)', () => {
  const row = (symbol: string) => ({
    symbol,
    name: symbol,
    exchange: 'HOSE',
    sector: 'Thép và Vật liệu',
    sectorId: 'steel',
    phase: 'improving',
    price: 28.45,
    change: 1.97,
    stage: 'Sát điểm mua',
    verdict: 'entry',
    convergence: 82,
    early: 79,
    vn30: true,
    volX: 1.8,
    pivotDist: 2.1,
    pivot: 27.86,
    rs: [104.2, 101.3],
    scores: [88, 70, 75, 60, 55, 65],
  })
  const universe = (rows: unknown[], regime: unknown = wireRegime, missing: string[] = []) =>
    json({
      data: {
        rows,
        sectors: [wireSector],
        indices: wireOverview.indices,
        regime,
        vnindex: [],
        ftdIndex: -1,
      },
      meta: { ...meta, missing },
    })
  const planWire = [{ label: 'Vùng mua', value: '27.80–28.40' }]
  const route = (rows: unknown[], opts: { regime?: unknown; missing?: string[] } = {}) =>
    client((url) => {
      if (url.endsWith('/universe'))
        return universe(rows, 'regime' in opts ? opts.regime : wireRegime, opts.missing)
      if (url.endsWith('/overview'))
        return json({
          data: {
            ...wireOverview,
            regime: 'regime' in opts ? opts.regime : wireRegime,
            opportunities: rows,
          },
          meta: { ...meta, missing: opts.missing ?? [] },
        })
      if (url.includes('/bars')) return json({}, 404)
      return json({ data: { ...row('X'), plan: planWire, earlyScore: 79 }, meta })
    })

  it('never fetches a Pro plan for a stock other than the showcase symbol', async () => {
    const { c, fetch } = route([row('HPG')])
    const d = await loadLandingData(c)
    expect(d?.showcase.symbol).toBe('HPG')
    expect(d?.showcase.plan).toBeNull()
    expect(d?.showcase.pivot).toBe(27.86)
    expect(fetch.mock.calls.map((x) => String(x[0])).some((u) => /\/stock\/HPG$/.test(u))).toBe(
      false,
    )
  })

  it('shows the showcase symbol plan (Pro illustration)', async () => {
    const { c } = route([row('HPG'), row('SSI')])
    const d = await loadLandingData(c)
    expect(d?.showcase.symbol).toBe('SSI')
    expect(d?.showcase.plan).toMatchObject({ zoneLo: 27.8, zoneHi: 28.4 })
  })

  it('returns null (static landing) when the gateway is down or nothing is scored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await loadLandingData(client(() => json({}, 503)).c)).toBeNull()
    expect(await loadLandingData(route([]).c)).toBeNull()
    warn.mockRestore()
  })

  it('keeps the regime key so the landing dial can point at it', async () => {
    const { c } = route([row('HPG')])
    expect((await loadLandingData(c))?.regime).toMatchObject({
      key: 'confirmed_uptrend',
      label: 'Uptrend xác nhận',
    })
  })

  // review S1: the dial only knows four regimes; a fifth must leave a trace in the logs
  it('logs a regime key the landing dial does not know, and still passes it on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { c } = route([row('HPG')], { regime: { ...wireRegime, key: 'sideways' } })
    expect((await loadLandingData(c))?.regime).toMatchObject({ key: 'sideways' })
    expect(warn).toHaveBeenCalledWith('landing: unknown regime key', 'sideways')
    warn.mockClear()
    await loadLandingData(route([row('HPG')]).c)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  // VietLens is free: the public landing shows the real Max figures, not Free shaping.
  it('asks the gateway for every landing block at tier max', async () => {
    const { c, fetch } = route([row('HPG'), row('SSI')])
    await loadLandingData(c)
    const tiers = fetch.mock.calls.map((x) => {
      const h = ((x as unknown[])[1] as RequestInit).headers as Record<string, string>
      return JSON.parse(Buffer.from(h['X-HM-Token'].split('.')[1], 'base64url').toString()).tier
    })
    expect(tiers.length).toBeGreaterThan(0)
    expect(new Set(tiers)).toEqual(new Set(['max']))
  })

  it('drops the regime when it is missing instead of showing a placeholder', async () => {
    const { c } = route([row('HPG')], { regime: null, missing: ['regime'] })
    expect((await loadLandingData(c))?.regime).toBeNull()
  })
})

describe('lock helpers (docs/13 §3.1)', () => {
  it('tell a locked placeholder from a real value', async () => {
    const { isExposureLocked, isFlowLocked, isRegimeMissing } = await import('./context')
    expect(isExposureLocked(toRegime({ ...wireRegime, exposure: lockPro }))).toBe(true)
    expect(isExposureLocked(toRegime(wireRegime))).toBe(false)
    const free = toSector({
      ...wireSector,
      foreignNet: { locked: true, upgrade: 'max' },
      propNet: lockPro,
    })
    const pro = toSector({ ...wireSector, foreignNet: { locked: true, upgrade: 'max' } })
    expect([isFlowLocked(free, 'prop'), isFlowLocked(free, 'foreign')]).toEqual([true, true])
    expect([isFlowLocked(pro, 'prop'), isFlowLocked(pro, 'foreign')]).toEqual([false, true])
    expect(isFlowLocked(toSector(wireSector))).toBe(false)
    expect(isRegimeMissing({ meta: { ...meta, missing: ['regime'] } })).toBe(true)
  })
})
