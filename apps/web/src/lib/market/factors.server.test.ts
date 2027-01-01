import { afterEach, describe, expect, it, vi } from 'vitest'
import type { components } from '@horsemoon/contracts/gateway'
import { gatewayClient } from './gateway'
import {
  JOB_ERRORS,
  __HM_SERVER_ONLY__,
  loadBacktestNav,
  loadFactorIc,
  loadFactorLab,
  loadLatestJob,
  loadPublicPerformance,
  submitBacktestJob,
} from './factors.server'
import { UserError } from '../../server/workspace'
import { isLocked } from './types'

type S = components['schemas']

const SECRET = 'a-test-secret-that-is-long-enough-0123'
const pro = { tier: 'pro' as const, user: '42', userJwt: 'ey.user.jwt' }
const max = { tier: 'max' as const, user: '1', userJwt: 'ey.max.jwt' }
const free = { tier: 'free' as const, user: '7', userJwt: 'ey.free.jwt' }
const guest = { tier: 'free' as const, user: '' }
const lockPro = { locked: true as const, upgrade: 'pro' as const }
const lockMax = { locked: true as const, upgrade: 'max' as const }
const ZERO = '0001-01-01T00:00:00Z'
const meta = { freshness: 'closed' as const, asOf: '2026-11-12', source: 'db', missing: [] }
const metaMissing = (missing: string[]) => ({ ...meta, asOf: ZERO, missing })

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Routes by pathname (query ignored); unknown paths answer 404. */
function gw(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: string; method: string; body?: unknown; headers: Headers }[] = []
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url))
    calls.push({
      url: u.pathname + u.search,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: new Headers(init?.headers),
    })
    const h = routes[`${init?.method ?? 'GET'} ${u.pathname}`]
    return h ? h() : json({ error: { code: 'not_found', message: 'x' } }, 404)
  })
  const c = gatewayClient({
    baseUrl: 'http://gw',
    secret: SECRET,
    fetch: fetch as typeof globalThis.fetch,
  })
  return { c, calls, fetch }
}

const metric = (horizon: 5 | 10 | 20, rankIcir: number): S['FactorMetric'] => ({
  horizon,
  windowStart: '2020-01-01',
  windowEnd: '2026-11-12',
  ic: 0.02,
  rankIc: 0.03,
  icir: 0.4,
  rankIcir,
  hit: 0.55,
  coverage: 0.9,
  turnover: 0.2,
  nDays: 1500,
  direction: 1,
  accepted: true,
  validatedAt: '2026-11-12T00:00:00Z',
})
const library: S['FactorLibrary'] = [
  {
    name: 'mom_20',
    expression: 'ts_rank(close, 20)',
    source: 'seed',
    status: 'active',
    metrics: [metric(5, 0.7)],
  },
  {
    name: 'vol_60',
    expression: 'ts_std(ret, 60)',
    source: 'seed',
    status: 'retired',
    metrics: [metric(5, 0.2)],
  },
]
const ensemble: S['EnsembleView'] = {
  d: '2026-11-12',
  members: [
    { horizon: 5, factor: 'vol_60', weight: 0.1, direction: -1 },
    { horizon: 5, factor: 'mom_20', weight: 0.6, direction: 1 },
  ],
  market: { d: '2026-11-12', regimeState: 'uptrend', exposurePct: 80, trend: 0.4, breadth: 0.6 },
  cycle: {
    d: '2026-11-12',
    status: 'ok',
    startedAt: '2026-11-12T01:00:00Z',
    finishedAt: '2026-11-12T01:05:00Z',
  },
}
const snake = (total: number, annual: number) => ({
  total_return: total,
  annual_return: annual,
  sharpe: 0.3,
  max_drawdown: -0.2,
  information_ratio: -0.5,
})
const bt = (
  id: number,
  kind: 'walk_forward' | 'holdout',
  useRegime: boolean,
  total: number,
): S['Backtest'] => ({
  id,
  kind,
  useRegime,
  suitabilitySessions: 120,
  windowStart: '2024-01-01',
  windowEnd: '2026-11-12',
  metrics: {
    portfolio: snake(total, total / 2),
    equal_weight: snake(0.2, 0.1),
    vnindex: snake(0.3937, 0.15),
  },
  config: {},
  createdAt: '2026-11-12T02:00:00Z',
})
const backtests: S['BacktestList'] = [
  bt(13, 'walk_forward', false, 0.3),
  bt(14, 'walk_forward', true, 0.28),
  bt(15, 'holdout', false, 0.0418),
  bt(16, 'holdout', true, 0.1089),
]
const ic: S['FactorIC'] = {
  name: 'mom_20',
  horizon: 5,
  d: ['2026-11-10', '2026-11-11', '2026-11-12'],
  ic: [0.01, 0.02, 0.03],
  rankIc: [0.02, null, 0.04],
}
const nav: S['BacktestNav'] = {
  backtestId: 15,
  d: ['2026-11-10', '2026-11-11', '2026-11-12'],
  nav: [1, 1.01, 1.02],
  benchNav: [1000, 1010, null],
  ewNav: [1, 1.02, 1.04],
  gross: [0.9, 0.9, 0.9],
  nNames: [10, 10, 10],
}
const paperEmpty: S['PaperBookList'] = []

const proRoutes = {
  'GET /internal/v1/factors': () => json({ data: library, meta }),
  'GET /internal/v1/factors/ensemble': () => json({ data: ensemble, meta }),
  'GET /internal/v1/backtests': () => json({ data: backtests, meta }),
  'GET /internal/v1/paper/book': () =>
    json({ data: paperEmpty, meta: metaMissing(['paper_book']) }),
  'GET /internal/v1/factors/mom_20/ic': () => json({ data: ic, meta }),
  'GET /internal/v1/backtests/15/nav': () => json({ data: nav, meta }),
  'GET /internal/v1/jobs/backtest/latest': () => json({ data: null, meta }),
}

describe('factors.server', () => {
  afterEach(() => vi.restoreAllMocks())

  it('exports the server-only marker', () => {
    expect(__HM_SERVER_ONLY__).toBe(true)
  })

  describe('loadFactorLab', () => {
    it('free factor lab payload carries lock markers and no numbers', async () => {
      // a misbehaving upstream: Pro fields next to the marker must not reach the payload
      const leaky = { ...lockPro, name: 'mom_20', expression: 'ts_rank(close)', rankIc: [0.0418] }
      const lockedEnv =
        (m = meta) =>
        () =>
          json({ data: leaky, meta: m })
      const { c, calls } = gw({
        'GET /internal/v1/factors': lockedEnv(),
        'GET /internal/v1/factors/ensemble': lockedEnv(),
        'GET /internal/v1/backtests': lockedEnv(),
        'GET /internal/v1/paper/book': lockedEnv(),
        'GET /internal/v1/jobs/backtest/latest': () => json({ data: lockMax, meta }),
      })
      const lab = await loadFactorLab(free, c)
      for (const part of [lab.factors, lab.ensemble, lab.backtests, lab.paper, lab.ic, lab.nav]) {
        expect(part.data).toEqual(lockPro)
        expect(part.meta.missing).toEqual([])
      }
      expect(lab.job.data).toEqual(lockMax)
      // locked parts make no follow-up call (no default factor to look up)
      expect(calls.some((x) => x.url.includes('/ic') || x.url.includes('/nav'))).toBe(false)
      // nothing but markers and meta in the payload
      expect(JSON.stringify(lab)).not.toMatch(/mom_20|ts_rank|0\.0418|4\.18/)
    })

    it('a guest lab is locked and never asks for the latest job', async () => {
      const lockedEnv = () => json({ data: lockPro, meta })
      const { c, calls } = gw({
        'GET /internal/v1/factors': lockedEnv,
        'GET /internal/v1/factors/ensemble': lockedEnv,
        'GET /internal/v1/backtests': lockedEnv,
        'GET /internal/v1/paper/book': lockedEnv,
      })
      const lab = await loadFactorLab(guest, c)
      expect(lab.factors.data).toEqual(lockPro)
      expect(lab.job.data).toEqual(lockMax)
      expect(calls.some((x) => x.url.includes('/jobs/'))).toBe(false)
    })

    it('outage gives downMeta with every block missing', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { c } = gw({
        'GET /internal/v1/factors': () => json({}, 503),
        'GET /internal/v1/factors/ensemble': () => json({}, 503),
        'GET /internal/v1/backtests': () => json({}, 503),
        'GET /internal/v1/paper/book': () => json({}, 503),
        'GET /internal/v1/jobs/backtest/latest': () => json({}, 503),
      })
      const lab = await loadFactorLab(pro, c)
      const named = {
        factors: lab.factors,
        ensemble: lab.ensemble,
        backtests: lab.backtests,
        paper_book: lab.paper,
        ic: lab.ic,
        nav: lab.nav,
        job: lab.job,
      }
      for (const [name, part] of Object.entries(named)) {
        expect(part.meta.freshness, name).toBe('down')
        expect(part.meta.missing, name).toContain(name)
        expect(part.meta.source, name).toBe('none')
      }
    })

    it('400 from the gateway is rethrown as a generic error', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { c } = gw({
        ...proRoutes,
        'GET /internal/v1/factors': () => json({ error: { code: 'bad', message: 'secret' } }, 400),
      })
      const err = await loadFactorLab(pro, c).then(
        () => null,
        (e: Error) => e,
      )
      expect(err).toBeInstanceOf(Error)
      expect(err!.message).toMatch(/unavailable/i)
      expect(err!.message).not.toMatch(/gateway|400|secret/i)
    })

    it('401 from the gateway is rethrown as a generic error', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { c } = gw({
        ...proRoutes,
        'GET /internal/v1/backtests': () => json({ error: { code: 'unauthorized' } }, 401),
      })
      await expect(loadFactorLab(pro, c)).rejects.toThrow(/unavailable/i)
    })

    it('pro library maps snake_case backtest metrics to percent', async () => {
      const { c } = gw(proRoutes)
      const lab = await loadFactorLab(pro, c)
      const rows = lab.backtests.data
      if (isLocked(rows)) throw new Error('unexpected lock')
      expect(rows.map((r) => r.id)).toEqual([13, 14, 15, 16])
      const h = rows.find((r) => r.id === 15)!
      expect(h.kind).toBe('holdout')
      expect(h.useRegime).toBe(false)
      expect(h.portfolio.totalReturn).toBeCloseTo(4.18, 6)
      expect(h.portfolio.maxDrawdown).toBeCloseTo(-20, 6)
      expect(h.equalWeight.totalReturn).toBeCloseTo(20, 6)
      expect(h.vnindex.totalReturn).toBeCloseTo(39.37, 6)
      expect(lab.backtests.meta.asOf).toBe('2026-11-12')
      expect(lab.job.data).toBeNull()
    })

    it('loads the default factor IC (highest ensemble weight) and the hold-out NAV', async () => {
      const { c, calls } = gw(proRoutes)
      const lab = await loadFactorLab(pro, c)
      const icCall = calls.find((x) => x.url.startsWith('/internal/v1/factors/mom_20/ic'))
      expect(icCall?.url).toContain('horizon=5')
      expect(calls.some((x) => x.url.startsWith('/internal/v1/backtests/15/nav'))).toBe(true)
      expect(isLocked(lab.ic.data)).toBe(false)
      expect(isLocked(lab.nav.data)).toBe(false)
      expect(lab.ic.meta.missing).toEqual([])
      expect(lab.nav.meta.missing).toEqual([])
    })

    it('flagged-missing paper book keeps meta.missing and zero asOf', async () => {
      const { c } = gw(proRoutes)
      const lab = await loadFactorLab(pro, c)
      expect(lab.paper.meta.missing).toEqual(['paper_book'])
      expect(lab.paper.meta.asOf).toBe(ZERO)
      expect(lab.paper.data).toEqual([])
    })

    it('a failing IC follow-up marks only the ic block', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { c } = gw({ ...proRoutes, 'GET /internal/v1/factors/mom_20/ic': () => json({}, 503) })
      const lab = await loadFactorLab(pro, c)
      expect(lab.ic.meta.missing).toContain('ic')
      expect(lab.nav.meta.missing).toEqual([])
      expect(lab.factors.meta.missing).toEqual([])
    })
  })

  describe('loadFactorIc / loadBacktestNav', () => {
    it('a 404 maps to missing ic', async () => {
      const { c } = gw({})
      const r = await loadFactorIc(pro, 'nope', 5, c)
      expect(r.meta.missing).toEqual(['ic'])
      expect(r.meta.freshness).toBe('down')
    })

    it('a 404 maps to missing nav', async () => {
      const { c } = gw({})
      const r = await loadBacktestNav(pro, 99, c)
      expect(r.meta.missing).toEqual(['nav'])
      expect(r.meta.freshness).toBe('down')
    })

    it('asks the gateway for the requested horizon and backtest', async () => {
      const { c, calls } = gw({
        'GET /internal/v1/factors/mom_20/ic': () => json({ data: { ...ic, horizon: 10 }, meta }),
        'GET /internal/v1/backtests/15/nav': () => json({ data: nav, meta }),
      })
      const r = await loadFactorIc(pro, 'mom_20', 10, c)
      expect(r.meta.missing).toEqual([])
      expect(calls[0].url).toBe('/internal/v1/factors/mom_20/ic?horizon=10')
      const n = await loadBacktestNav(pro, 15, c)
      expect(isLocked(n.data)).toBe(false)
      expect(n.meta.missing).toEqual([])
    })

    it('a locked IC is only the marker', async () => {
      const { c } = gw({
        'GET /internal/v1/factors/mom_20/ic': () => json({ data: lockPro, meta }),
      })
      const r = await loadFactorIc(free, 'mom_20', 5, c)
      expect(r.data).toEqual(lockPro)
    })

    it('an outage on IC gives downMeta', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { c } = gw({ 'GET /internal/v1/factors/mom_20/ic': () => json({}, 503) })
      const r = await loadFactorIc(pro, 'mom_20', 5, c)
      expect(r.meta.freshness).toBe('down')
      expect(r.meta.missing).toEqual(['ic'])
    })
  })

  describe('loadPublicPerformance', () => {
    const pub: S['PublicPerformance'] = {
      backtests: [
        {
          kind: 'holdout',
          useRegime: false,
          windowStart: '2025-06-01',
          windowEnd: '2026-11-12',
          portfolio: { totalReturn: 0.0418, annualReturn: 0.03, sharpe: 0.3, maxDrawdown: -0.2 },
          equalWeight: { totalReturn: 0.2 },
          vnindex: { totalReturn: 0.3937, annualReturn: 0.25 },
        },
        {
          kind: 'holdout',
          useRegime: true,
          windowStart: '2025-06-01',
          windowEnd: '2026-11-12',
          portfolio: { totalReturn: 0.1089 },
          equalWeight: { totalReturn: 0.2 },
          vnindex: { totalReturn: 0.3937 },
        },
      ],
      paper: [],
      verdicts: null,
    }

    it('maps the camelCase decimals to percent for every tier', async () => {
      const { c } = gw({
        'GET /internal/v1/performance/public': () =>
          json({ data: pub, meta: metaMissing(['paper_book']) }),
      })
      const r = await loadPublicPerformance(guest, c)
      expect(r.data.backtests).toHaveLength(2)
      const [a] = r.data.backtests
      expect(a.kind).toBe('holdout')
      expect(a.portfolio.totalReturn).toBeCloseTo(4.18, 6)
      expect(a.vnindex.totalReturn).toBeCloseTo(39.37, 6)
      expect(a.portfolio.informationRatio).toBeNull()
      expect(r.data.paper).toEqual([])
      expect(r.meta.missing).toEqual(['paper_book'])
      expect(r.meta.asOf).toBe(ZERO)
    })

    it('passes the verdict block on, and a gateway without it gives null', async () => {
      const verdicts = {
        history: 'filling' as const,
        computedAt: '2027-01-03T06:00:00+07:00',
        targetFrom: '2023-01-03',
        filledTo: null,
        scoresFrom: '2025-11-20',
        scoresTo: '2026-12-31',
        rows: [],
      }
      const load = async (data: unknown) => {
        const { c } = gw({
          'GET /internal/v1/performance/public': () => json({ data, meta: metaMissing([]) }),
        })
        return (await loadPublicPerformance(guest, c)).data.verdicts
      }
      expect(await load({ ...pub, verdicts })).toEqual(verdicts)
      expect(await load({ backtests: [], paper: [] })).toBeNull()
    })

    it('outage gives downMeta', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { c } = gw({ 'GET /internal/v1/performance/public': () => json({}, 503) })
      const r = await loadPublicPerformance(guest, c)
      expect(r.meta.freshness).toBe('down')
      expect(r.meta.missing.length).toBeGreaterThan(0)
      expect(r.data.backtests).toEqual([])
    })
  })

  describe('loadLatestJob', () => {
    const job: S['Job'] = {
      id: 17,
      kind: 'custom_backtest',
      status: 'ok',
      params: { max_factors: 8 },
      attempts: 1,
      createdAt: '2026-11-13T01:00:00Z',
      startedAt: '2026-11-13T01:00:05Z',
      finishedAt: '2026-11-13T01:03:00Z',
      result: { report: 'x'.repeat(20_000) },
      error: null,
    }

    it('guest latest job is locked max without a gateway call', async () => {
      const { c, fetch } = gw({})
      expect((await loadLatestJob(guest, c)).data).toEqual(lockMax)
      expect(fetch).not.toHaveBeenCalled()
    })

    it('a Free or Pro user gets the gateway lock marker', async () => {
      const { c } = gw({
        'GET /internal/v1/jobs/backtest/latest': () => json({ data: lockMax, meta }),
      })
      expect((await loadLatestJob(pro, c)).data).toEqual(lockMax)
    })

    it('no job yet is null', async () => {
      const { c } = gw({
        'GET /internal/v1/jobs/backtest/latest': () => json({ data: null, meta }),
      })
      const r = await loadLatestJob(max, c)
      expect(r.data).toBeNull()
      expect(r.meta.missing).toEqual([])
    })

    it('an outage is a down marker, not "no backtest yet"', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { c } = gw({ 'GET /internal/v1/jobs/backtest/latest': () => json({}, 503) })
      const r = await loadLatestJob(max, c)
      expect(r.data).toBeNull()
      expect(r.meta.freshness).toBe('down')
      expect(r.meta.missing).toEqual(['job'])
    })

    it('maps the job and cuts the report to 16 KiB', async () => {
      const { c } = gw({ 'GET /internal/v1/jobs/backtest/latest': () => json({ data: job, meta }) })
      const j = (await loadLatestJob(max, c)).data
      if (!j || isLocked(j)) throw new Error('expected a job')
      expect(j).toMatchObject({ id: 17, status: 'ok', params: { max_factors: 8 }, error: null })
      expect(j.report?.length).toBeLessThanOrEqual(16_384)
      expect(j.report?.startsWith('xxxx')).toBe(true)
    })
  })

  describe('submitBacktestJob', () => {
    const queued: S['Job'] = {
      id: 18,
      kind: 'custom_backtest',
      status: 'queued',
      params: { max_factors: 8 },
      attempts: 0,
      createdAt: '2026-11-13T02:00:00Z',
    }
    const submit = (status: number, code = '') => {
      const g = gw({
        'POST /internal/v1/jobs/backtest': () =>
          status === 202
            ? json({ data: queued, meta }, 202)
            : json({ error: { code, message: 'x' } }, status),
      })
      return { ...g, run: () => submitBacktestJob(max, { max_factors: 8 }, g.c) }
    }
    const userError = async (p: Promise<unknown>) => {
      const e = await p.then(
        () => null,
        (x: unknown) => x,
      )
      expect(e).toBeInstanceOf(UserError)
      return (e as UserError).message
    }

    it('202 maps the queued job', async () => {
      const { run, calls } = submit(202)
      const j = await run()
      expect(j).toMatchObject({ id: 18, status: 'queued', params: { max_factors: 8 } })
      expect(calls[0].method).toBe('POST')
      expect(calls[0].url).toBe('/internal/v1/jobs/backtest')
      expect(calls[0].body).toEqual({ max_factors: 8 })
      expect(calls[0].headers.get('X-HM-User-Token')).toBe('ey.max.jwt')
    })

    it('409 job_active becomes the one-active-job message', async () => {
      const msg = await userError(submit(409, 'job_active').run())
      expect(msg).toBe('Bạn đang có một backtest chờ hoặc đang chạy.')
    })

    it('429 job_quota becomes the daily-limit message', async () => {
      const msg = await userError(submit(429, 'job_quota').run())
      expect(msg).toBe('Bạn đã đạt giới hạn backtest trong ngày.')
    })

    it('403 becomes the Max message', async () => {
      expect(await userError(submit(403, 'forbidden').run())).toBe(
        'Backtest tùy chỉnh cần gói Max.',
      )
    })

    it('400 becomes the invalid-params message', async () => {
      expect(await userError(submit(400, 'invalid_params').run())).toBe('Tham số không hợp lệ.')
    })

    it('401 becomes the sign-in message', async () => {
      expect(await userError(submit(401, 'unauthorized').run())).toBe(
        'Đăng nhập để dùng tính năng này.',
      )
    })

    it('413 becomes the too-large message', async () => {
      expect(await userError(submit(413, 'too_large').run())).toBe('Tham số quá lớn.')
    })

    it('an outage becomes the retry message, on a 503 and on a network error', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const msg = JOB_ERRORS.submitOutage
      expect(msg).toMatch(/xếp hàng/)
      expect(msg).toMatch(/Làm mới/)
      expect(await userError(submit(503).run())).toBe(msg)
      const { c } = gw({
        'POST /internal/v1/jobs/backtest': () => {
          throw new TypeError('fetch failed')
        },
      })
      expect(await userError(submitBacktestJob(max, {}, c))).toBe(msg)
    })

    it('logs the status and code of a 401, 400 or 413 so a secret drift is visible', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      for (const [status, code] of [
        [401, 'unauthorized'],
        [400, 'invalid_params'],
        [413, 'too_large'],
      ] as const)
        await userError(submit(status, code).run())
      const logged = warn.mock.calls.map((x) => x.join(' ')).join('\n')
      expect(logged).toMatch(/401.*unauthorized/)
      expect(logged).toMatch(/400.*invalid_params/)
      expect(logged).toMatch(/413.*too_large/)
    })

    it('JOB_ERRORS holds the user messages for the form', () => {
      const all = JSON.stringify(JOB_ERRORS)
      for (const m of [
        'Tham số không hợp lệ.',
        'Backtest tùy chỉnh cần gói Max.',
        'Bạn đang có một backtest chờ hoặc đang chạy.',
        'Tham số quá lớn.',
        'Máy chủ dữ liệu không phản hồi. Thử lại sau.',
        JOB_ERRORS.submitOutage,
      ])
        expect(all).toContain(m)
    })
  })
})
