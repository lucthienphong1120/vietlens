import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fmtP } from '../format'
import { snapshotRows, snapshotSource } from './snapshot'
import { isLocked, type Bar } from './types'

const fake = vi.hoisted(() => ({
  stock: vi.fn(),
  bars: vi.fn(),
  json: vi.fn(),
}))
// Keep the real mappers and GatewayUnavailable; replace only the network client.
vi.mock('./gateway', async (orig) => ({
  ...(await orig<typeof import('./gateway')>()),
  gatewayClient: () => ({ stock: fake.stock, bars: fake.bars, json: fake.json }),
}))
const quota = vi.hoisted(() => ({ spend: vi.fn() }))
vi.mock('./quota.server', () => ({
  quotaOwner: async () => 'u:test',
  spendView: quota.spend,
  FREE_EXTRA_PER_DAY: 5,
}))

import { GatewayRejected, GatewayUnavailable, toBars } from './gateway'
import { loadStockPage } from './market.server'

const fixture = <T>(name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../../packages/contracts/fixtures/gateway/${name}.json`, import.meta.url),
      'utf8',
    ),
  ) as T
const [proEnv] = fixture<{ data: any; meta: any }[]>('stock-view')
const barsEnv = fixture<{ data: any; meta: any }>('bars-columnar')

const pro = { tier: 'pro' as const, user: '1' }
const free = { tier: 'free' as const, user: '' }
const gwBars = () => ({ data: toBars(barsEnv.data) as Bar[], meta: barsEnv.meta })

beforeEach(() => {
  fake.stock.mockReset()
  fake.bars.mockReset()
  vi.stubEnv('HM_GATEWAY_URL', 'http://gw.test')
  vi.stubEnv('HM_INTERNAL_SECRET', 'a-test-secret-that-is-long-enough-0123')
})

describe('loadStockPage: snapshot source', () => {
  it('snapshot: free view never carries plan numbers', async () => {
    for (const row of snapshotRows) {
      const p = (await loadStockPage(row.symbol, pro, 'snapshot'))!.stock.data.plan
      const f = await loadStockPage(row.symbol.toLowerCase(), free, 'snapshot')
      if (!p || isLocked(p)) continue
      const json = JSON.stringify(f!.stock.data)
      expect(isLocked(f!.stock.data.plan)).toBe(true)
      // Zone edges may coincide with public numbers (last price / pivot); skip those.
      const pub = [row.price, row.pivot].filter((x) => x != null).map((x) => fmtP(x))
      for (const v of [p.stop, p.t1, p.t2, p.zoneLo, p.zoneHi]
        .map((x) => fmtP(x))
        .filter((x) => !pub.includes(x)))
        expect(json).not.toContain(`${v}`)
      expect(f!.stock.data.analysts.every((a) => a.points.length === 0)).toBe(true)
    }
  })

  it('snapshot: never shows a plan (the fixture has none; Free sees it locked)', async () => {
    for (const row of snapshotRows) {
      const v = (await loadStockPage(row.symbol, { tier: 'max', user: '1' }, 'snapshot'))!.stock
        .data
      expect(v.plan == null || isLocked(v.plan)).toBe(true)
    }
  })

  it('snapshot: unknown symbol returns null', async () => {
    expect(await loadStockPage('ZZZZ', free, 'snapshot')).toBeNull()
  })

  it('snapshot: no plan file is read any more (plans come from scores_daily.plan)', async () => {
    const { existsSync } = await import('node:fs')
    expect(existsSync(new URL('../../data/stock-plans.json', import.meta.url))).toBe(false)
    expect(existsSync(new URL('./plans.server.ts', import.meta.url))).toBe(false)
  })
})

describe('loadStockPage: gateway source', () => {
  const rationaleView = {
    ...proEnv.data,
    sector: 'Thép',
    sectorId: 'steel',
    phase: 'Sóng mạnh',
    vn30: false,
    pivot: -1.4, // canonical StockRow: % from pivot
    pivotPrice: 21.5,
    relativeVolume: 1.42,
    rs: [102.5, 101.2],
    lead: {
      title: 'HPG sát điểm mua',
      points: ['Nền 7 tuần', 'Luận điểm sai nếu đóng cửa dưới 19.90'],
      conflict: 'Vĩ mô: giá thép yếu',
    },
    guidance: 'Mua thăm dò.',
    missingScores: [1],
    analysts: [
      {
        key: 'tech',
        title: 'Kỹ thuật',
        role: 'Xu hướng',
        score: 82,
        summary: 'Sát pivot',
        points: ['MA50 > MA200'],
      },
    ],
    details: [
      {
        title: 'MA',
        eyebrow: 'Kỹ thuật',
        metrics: [{ label: 'MA50', value: '20.10' }],
        paragraphs: [],
        points: [],
      },
    ],
  }
  const blocks: Record<string, unknown> = {
    financials: {
      quarters: ['Q2/26', 'Q3/26'],
      revenue: [33000, 34000],
      profit: [3300, null],
      ratios: [{ k: 'P/E', v: '12.5', note: 'Q3/26' }],
    },
    company: {
      profile: {
        overview: 'Thép',
        website: 'https://x.vn',
        established: '20/08/1992',
        employees: 32000,
      },
      holders: [{ name: 'Trần Đình Long', type: 'Nội bộ', pct: 25.8, chg: 0 }],
      actions: [],
    },
    flows: { items: [{ d: '06/11', foreign: 80, prop: -1.5 }] },
    news: {
      items: [
        {
          slug: 'a',
          title: 'Tin',
          summary: 's',
          sentiment: 'pos',
          category: 'Doanh nghiệp',
          impact: 'Tác động cao',
          publishedAt: '2026-11-05T02:00:00Z',
          source: 'cafef',
          symbols: ['HPG'],
        },
      ],
    },
    peers: { items: [], lockedRest: 3 },
  }
  const routeJson = (fail: string[] = []) =>
    fake.json.mockImplementation(async (path: string) => {
      const m = /\/stock\/[A-Z0-9]+\/(\w+)/.exec(path)
      if (m) {
        if (fail.includes(m[1])) throw new GatewayUnavailable(503)
        return { data: blocks[m[1]], meta: proEnv.meta }
      }
      if (path.includes('access=teaser'))
        return {
          data: {
            ...rationaleView,
            lead: { title: '', points: [], conflict: '' },
            analysts: [],
            details: [],
            guidance: '',
            plan: { locked: true, upgrade: 'pro' },
            quotaLocked: true,
          },
          meta: proEnv.meta,
        }
      throw new Error(`unexpected ${path}`)
    })

  beforeEach(() => {
    fake.json.mockReset()
    quota.spend.mockReset()
    quota.spend.mockResolvedValue({ granted: true, used: ['HPG'] })
    fake.bars.mockResolvedValue(gwBars())
  })

  it('every block comes from the gateway; nothing from the snapshot', async () => {
    fake.stock.mockResolvedValue({ view: rationaleView, meta: { ...proEnv.meta, missing: [] } })
    routeJson()
    const page = (await loadStockPage('hpg', pro, 'gateway'))!
    expect(fake.stock).toHaveBeenCalledWith('HPG', pro)
    const s = page.stock.data
    expect(s.price).toBe(21.2)
    expect(s.verdict).toBe('early')
    expect(s.sector).toBe('Thép')
    expect(s.sectorId).toBe('steel')
    expect(s.phase).toBe('leading')
    expect(s.volX).toBe(1.42)
    expect(s.pivotDist).toBe(-1.4)
    expect(s.pivot).toBe(21.5)
    expect(s.lead.title).toBe('HPG sát điểm mua')
    expect(s.guidance).toBe('Mua thăm dò.')
    expect(s.analysts[0]).toMatchObject({ key: 'tech', points: ['MA50 > MA200'] })
    expect(s.details[0].metrics[0].value).toBe('20.10')
    // V2: NULL analyst scores stay marked, never a real 0
    expect(s.missingScores).toEqual([1])
    expect(s.company?.financials.quarters).toEqual(['Q2/26', 'Q3/26'])
    expect(s.company?.financials.profit).toEqual([3300, null])
    expect(s.company?.holders[0].name).toBe('Trần Đình Long')
    expect(s.company?.profile?.website).toBe('https://x.vn')
    expect(s.flows).toEqual([{ d: '06/11', foreign: 80, prop: -1.5 }])
    expect(s.news[0]).toMatchObject({ slug: 'a', sentiment: 'pos', source: 'cafef' })
    expect(s.peers).toEqual([])
    // R14: peers hidden from the tier are counted, not reported as "no peers"
    expect(s.peersLocked).toBe(3)
    const plan = s.plan
    expect(plan && !isLocked(plan) && plan.zoneLo).toBe(20.8)
    expect(page.stock.meta.source).toBe('db')
    expect(page.stock.meta.missing).toEqual([])
    expect(page.quota).toBeNull()
    // the snapshot's HPG company/news never leak in
    const snap = (await snapshotSource.stock('HPG', { tier: 'pro' }))!.data
    if (snap.news.length) expect(s.news).not.toEqual(snap.news)
  })

  it('a block outage marks only that block missing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.stock.mockResolvedValue({ view: rationaleView, meta: { ...proEnv.meta, missing: [] } })
    routeJson(['flows', 'news'])
    const page = (await loadStockPage('HPG', pro, 'gateway'))!
    expect(page.stock.meta.missing).toEqual(expect.arrayContaining(['flows', 'news']))
    expect(page.stock.meta.missing).not.toContain('company')
    expect(page.stock.data.flows).toEqual([])
  })

  // V4: a block that answers with no data is empty, not an error.
  it('a block with no data yet is empty, not missing', async () => {
    fake.stock.mockResolvedValue({ view: rationaleView, meta: { ...proEnv.meta, missing: [] } })
    fake.json.mockImplementation(async (path: string) =>
      path.endsWith('/financials')
        ? {
            data: { quarters: [], revenue: [], profit: [], ratios: [] },
            meta: { ...proEnv.meta, missing: ['financials'] },
          }
        : { data: blocks[/\/(\w+)$/.exec(path)![1]], meta: proEnv.meta },
    )
    const page = (await loadStockPage('HPG', pro, 'gateway'))!
    expect(page.stock.meta.missing).not.toContain('financials')
    expect(page.stock.data.company?.financials.quarters).toEqual([])
  })

  it('gateway missing lead/analysts stays missing (no snapshot fill)', async () => {
    fake.stock.mockResolvedValue({ view: proEnv.data, meta: proEnv.meta })
    routeJson()
    const page = (await loadStockPage('HPG', pro, 'gateway'))!
    for (const b of ['lead', 'analysts', 'details']) expect(page.stock.meta.missing).toContain(b)
    expect(page.stock.data.lead.points).toEqual([])
  })

  it('Free, non-VN30, quota left: one view is spent and the page is full', async () => {
    fake.stock.mockResolvedValue({ view: rationaleView, meta: { ...proEnv.meta, missing: [] } })
    routeJson()
    quota.spend.mockResolvedValue({ granted: true, used: ['AAA', 'HPG'] })
    const page = (await loadStockPage('HPG', free, 'gateway'))!
    expect(quota.spend).toHaveBeenCalledWith('u:test', 'HPG', 5)
    expect(page.quota).toEqual({ limit: 5, remaining: 3, locked: false })
    expect(page.stock.data.lead.title).toBe('HPG sát điểm mua')
    expect(fake.json.mock.calls.some(([p]) => String(p).includes('access=teaser'))).toBe(false)
  })

  it('Free, non-VN30, quota used up: the teaser is fetched and no analysis reaches the page', async () => {
    fake.stock.mockResolvedValue({ view: rationaleView, meta: { ...proEnv.meta, missing: [] } })
    routeJson()
    quota.spend.mockResolvedValue({ granted: false, used: ['A', 'B', 'C', 'D', 'E'] })
    const page = (await loadStockPage('HPG', free, 'gateway'))!
    expect(page.quota).toEqual({ limit: 5, remaining: 0, locked: true })
    const json = JSON.stringify(page)
    for (const leak of ['HPG sát điểm mua', 'Mua thăm dò', 'MA50 > MA200', '20.10', '19.90'])
      expect(json).not.toContain(leak)
  })

  it('Free VN30 symbols never touch the quota', async () => {
    fake.stock.mockResolvedValue({ view: { ...rationaleView, vn30: true }, meta: proEnv.meta })
    routeJson()
    const page = (await loadStockPage('HPG', free, 'gateway'))!
    expect(quota.spend).not.toHaveBeenCalled()
    expect(page.quota).toBeNull()
  })

  it('gateway down for the stock itself → generic error, no snapshot fallback', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.stock.mockRejectedValue(new GatewayUnavailable(503))
    routeJson()
    await expect(loadStockPage('HPG', pro, 'gateway')).rejects.toThrow('stock page unavailable')
  })

  // R21: the rethrown error is dehydrated into the SSR HTML, so it must carry no internals.
  it.each([
    new GatewayRejected(401),
    new Error('HM_INTERNAL_SECRET must be at least 32 bytes'),
    new SyntaxError('Unexpected token < in JSON at position 0'),
  ])('rethrown error carries no internals (%s)', async (cause) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fake.stock.mockRejectedValue(cause)
    routeJson()
    const e = await loadStockPage('HPG', pro, 'gateway').catch((x: unknown) => x)
    expect(e).toBeInstanceOf(Error)
    expect((e as Error).message).toBe('stock page unavailable')
    expect(e).not.toBeInstanceOf(GatewayRejected)
  })

  it('gateway 404 returns null', async () => {
    fake.stock.mockResolvedValue(null)
    routeJson()
    expect(await loadStockPage('HPG', pro, 'gateway')).toBeNull()
  })

  it('defaults to the Gateway when HM_MARKET_SOURCE is unset', async () => {
    vi.stubEnv('HM_MARKET_SOURCE', '')
    await loadStockPage('HPG', free)
    expect(fake.stock).toHaveBeenCalled()
  })
})
