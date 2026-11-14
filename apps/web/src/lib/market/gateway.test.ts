import { afterEach, describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  GatewayRejected,
  GatewayUnavailable,
  __HM_SERVER_ONLY__,
  gatewayClient,
  toBars,
  toGatewayFields,
  toPlan,
} from './gateway'
import { isLocked } from './types'

const fixture = <T>(name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../../packages/contracts/fixtures/gateway/${name}.json`, import.meta.url),
      'utf8',
    ),
  ) as T
// stock-view.json is [pro envelope, free envelope]; bars-columnar.json is one envelope.
const [proEnv, freeEnv] = fixture<{ data: any; meta: any }[]>('stock-view')
const barsEnv = fixture<{ data: any; meta: any }>('bars-columnar')

const SECRET = 'a-test-secret-that-is-long-enough-0123'
const ctx = { tier: 'pro' as const, user: '42' }
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('gateway mappers', () => {
  it('maps columnar bars to Bar[] in thousand đồng', () => {
    const bars = toBars(barsEnv.data)
    expect(bars).toHaveLength(barsEnv.data.t.length)
    const last = bars[bars.length - 1]
    expect(last).toEqual({
      d: '06/11',
      y: 2026,
      m: 10,
      o: 20.9,
      h: 21.3,
      l: 20.85,
      c: 21.2,
      v: 28412300,
    })
    expect(toBars({ ...barsEnv.data, t: [], o: [], h: [], l: [], c: [], v: [] })).toEqual([])
  })

  it('toBars keeps intraday timestamp', () => {
    const one = { o: [21000], h: [21100], l: [20900], c: [21050], v: [1200] }
    const [b] = toBars({ ...barsEnv.data, tf: '1m', t: ['2026-11-06T02:15:00Z'], ...one })
    expect(b.ts).toBe(Date.UTC(2026, 10, 6, 2, 15) / 1000)
    expect(b.d).toBe('06/11')
    // daily rows carry no ts
    expect('ts' in toBars(barsEnv.data)[0]).toBe(false)
  })

  it('maps plan labels to TradePlan', () => {
    const plan = toPlan(proEnv.data.plan)
    expect(plan).toMatchObject({
      zoneLo: 20.8,
      zoneHi: 21.3,
      stop: 19.9,
      stopPct: -6.1,
      t1: 24.5,
      t1Pct: 15.6,
      t2: 27.1,
      t2Pct: 27.8,
      rr: 2.6,
      size: 9,
    })
    expect(toPlan(null)).toBeNull()
    expect(toPlan([])).toBeNull()
  })

  it('maps a locked plan to LockedBlock with upgrade', () => {
    const plan = toPlan(freeEnv.data.plan)
    expect(isLocked(plan)).toBe(true)
    expect(plan).toEqual({ locked: true, upgrade: 'pro' })
    expect(JSON.stringify(plan)).not.toContain('20.80')
  })

  it('maps verdict label to key', () => {
    const f = toGatewayFields(proEnv.data)
    expect(f.verdict).toBe('early')
    expect(Object.keys(f).sort()).toEqual(
      [
        'symbol',
        'name',
        'exchange',
        'price',
        'change',
        'volume',
        'plan',
        'verdict',
        'stage',
        'scores',
        'convergence',
        'early',
      ].sort(),
    )
    expect(f).toMatchObject({ symbol: 'HPG', price: 21.2, stage: 'Khởi sóng sớm', early: 71 })
    // Fields the Gateway does not own must not leak through the allowlist.
    expect(f).not.toHaveProperty('sector')
    expect(f).not.toHaveProperty('lead')
    expect(f).not.toHaveProperty('details')
  })
})

describe('gateway client', () => {
  afterEach(() => vi.restoreAllMocks())
  const client = (fetch: typeof globalThis.fetch, timeoutMs?: number) =>
    gatewayClient({ baseUrl: 'http://gw.test:8080', secret: SECRET, fetch, timeoutMs })

  it('exports the server-only marker', () => {
    expect(__HM_SERVER_ONLY__).toBe(true)
  })

  it('signs each request with X-HM-Token', async () => {
    const seen: { url: string; token: string | null; signal: unknown }[] = []
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({
        url: String(url),
        token: new Headers(init?.headers).get('X-HM-Token'),
        signal: init?.signal,
      })
      return String(url).includes('/bars') ? json(barsEnv) : json(proEnv)
    }) as unknown as typeof globalThis.fetch
    const c = client(fetch)
    const s = await c.stock('HPG', ctx)
    expect(s!.view.symbol).toBe('HPG')
    expect(s!.meta.source).toBe('db')
    const b = await c.bars('HPG', '1D', ctx)
    expect(b.data).toHaveLength(5)
    expect(b.meta.missing).toEqual([])

    expect(seen[0].url).toBe('http://gw.test:8080/internal/v1/stock/HPG')
    expect(seen[1].url).toContain('/internal/v1/stock/HPG/bars')
    expect(seen[1].url).toContain('tf=1D')
    for (const r of seen) {
      expect(r.signal).toBeInstanceOf(AbortSignal)
      const [h, p, sig] = (r.token ?? '').split('.')
      expect(h && p && sig).toBeTruthy()
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
      expect(claims).toMatchObject({ iss: 'hm-web', aud: 'hm-gateway', sub: '42', tier: 'pro' })
    }
    // A fresh token per request: exp/iat are recomputed, never cached across calls.
    expect(seen).toHaveLength(2)
  })

  it('sends X-HM-User-Token when signed in and omits it for guests', async () => {
    const seen: (string | null)[] = []
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('X-HM-User-Token'))
      return String(url).includes('/bars') ? json(barsEnv) : json(proEnv)
    }) as unknown as typeof globalThis.fetch
    const c = client(fetch)
    const signedIn = { ...ctx, userJwt: 'ey.user.jwt' }
    await c.stock('HPG', signedIn)
    await c.bars('HPG', '1D', signedIn)
    await c.stock('HPG', { tier: 'free', user: '' })
    await c.bars('HPG', '1D', { tier: 'free', user: '' })
    expect(seen).toEqual(['ey.user.jwt', 'ey.user.jwt', null, null])
  })

  it('stock 404 returns null', async () => {
    const c = client(async () => json({ error: { code: 'not_found', message: 'x' } }, 404))
    expect(await c.stock('ZZZ', ctx)).toBeNull()
  })

  it('stock 503 and timeout throw GatewayUnavailable', async () => {
    await expect(
      client(async () => json({ error: { code: 'unavailable', message: 'x' } }, 503)).stock(
        'HPG',
        ctx,
      ),
    ).rejects.toBeInstanceOf(GatewayUnavailable)
    await expect(
      client(async () => {
        throw new TypeError('fetch failed')
      }).stock('HPG', ctx),
    ).rejects.toBeInstanceOf(GatewayUnavailable)
    // Hangs until the abort signal fires.
    const hang = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(init.signal!.reason))
      })) as unknown as typeof globalThis.fetch
    await expect(client(hang, 20).stock('HPG', ctx)).rejects.toBeInstanceOf(GatewayUnavailable)
  })

  it('stock body-read timeout is GatewayUnavailable; a real parse error still throws', async () => {
    const slow = (name: string) =>
      ({
        ok: true,
        status: 200,
        json: async () => {
          throw new DOMException('aborted', name)
        },
      }) as unknown as Response
    for (const name of ['AbortError', 'TimeoutError'])
      await expect(client(async () => slow(name)).stock('HPG', ctx)).rejects.toBeInstanceOf(
        GatewayUnavailable,
      )
    const bad = async () => new Response('not json', { status: 200 })
    const e = await client(bad)
      .stock('HPG', ctx)
      .catch((x) => x)
    expect(e).toBeInstanceOf(SyntaxError)
  })

  it('bars 503/timeout/network become missing bars', async () => {
    const hang = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(init.signal!.reason))
      })) as unknown as typeof globalThis.fetch
    const failing = [
      client(async () => json({ error: { code: 'unavailable', message: 'x' } }, 503)),
      client(async () => {
        throw new TypeError('fetch failed')
      }),
      client(hang, 20),
      client(async () => json({ error: { code: 'not_found', message: 'x' } }, 404)),
      client(async () =>
        json({ ...barsEnv, data: { ...barsEnv.data, t: [], o: [], h: [], l: [], c: [], v: [] } }),
      ),
    ]
    for (const c of failing) {
      const r = await c.bars('HPG', '1D', ctx)
      expect(r.data).toEqual([])
      expect(r.meta.missing).toEqual(['bars'])
    }
  })

  it('stock 401/400 throw GatewayRejected, not GatewayUnavailable', async () => {
    for (const status of [401, 400]) {
      const err = await client(async () => json({ error: { code: 'x', message: 'x' } }, status))
        .stock('HPG', ctx)
        .catch((e) => e)
      expect(err).toBeInstanceOf(GatewayRejected)
      expect(err).not.toBeInstanceOf(GatewayUnavailable)
      expect(err.status).toBe(status)
    }
  })

  it('a missing or short secret throws a config error, not GatewayUnavailable', async () => {
    const c = gatewayClient({
      baseUrl: 'http://gw.test:8080',
      secret: 'short',
      fetch: async () => json(proEnv),
    })
    const err = await c.stock('HPG', ctx).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(GatewayUnavailable)
    expect(err.message).toContain('HM_INTERNAL_SECRET')
  })

  it('bars 401/400/parse errors warn with symbol, tf and status but still return missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const status of [401, 400]) {
      const r = await client(async () => json({ error: { code: 'x', message: 'x' } }, status)).bars(
        'HPG',
        '1D',
        ctx,
      )
      expect(r.meta.missing).toEqual(['bars'])
      expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('HPG'), expect.anything())
      expect(String(warn.mock.lastCall![0])).toContain('1D')
      expect(String(warn.mock.lastCall![0])).toContain(String(status))
    }
    warn.mockClear()
    const bad = await client(async () => json({ data: { t: 5 }, meta: barsEnv.meta })).bars(
      'HPG',
      '1D',
      ctx,
    )
    expect(bad.data).toEqual([])
    expect(bad.meta.missing).toEqual(['bars'])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('bars 503/network errors stay silent', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await client(async () => json({}, 503)).bars('HPG', '1D', ctx)
    await client(async () => {
      throw new TypeError('fetch failed')
    }).bars('HPG', '1D', ctx)
    expect(warn).not.toHaveBeenCalled()
  })

  it('bars locked intraday gives no data and no missing', async () => {
    const c = client(async () =>
      json({ data: { locked: true, upgrade: 'max' }, meta: barsEnv.meta }),
    )
    const r = await c.bars('HPG', '1m', { tier: 'free', user: '' })
    expect(r.data).toEqual([])
    expect(r.meta.missing).toEqual([])
  })

  describe('post', () => {
    const jobMeta = { freshness: 'closed', asOf: '2026-11-13', source: 'db', missing: [] }
    const postClient = (fetch: typeof globalThis.fetch, postTimeoutMs?: number) =>
      gatewayClient({ baseUrl: 'http://gw.test:8080', secret: SECRET, fetch, postTimeoutMs })

    it('sends a signed JSON POST and returns data and meta on 202', async () => {
      const seen: { url: string; init?: RequestInit }[] = []
      const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        seen.push({ url: String(url), init })
        return json({ data: { id: 17, status: 'queued' }, meta: jobMeta }, 202)
      }) as unknown as typeof globalThis.fetch
      const r = await postClient(fetch).post<{ id: number; status: string }>(
        '/internal/v1/jobs/backtest',
        { max_factors: 8 },
        { ...ctx, userJwt: 'ey.user.jwt' },
      )
      expect(r).toEqual({ ok: true, data: { id: 17, status: 'queued' }, meta: jobMeta })
      expect(seen[0].url).toBe('http://gw.test:8080/internal/v1/jobs/backtest')
      expect(seen[0].init?.method).toBe('POST')
      expect(JSON.parse(String(seen[0].init?.body))).toEqual({ max_factors: 8 })
      const h = new Headers(seen[0].init?.headers)
      expect(h.get('content-type')).toContain('application/json')
      expect(h.get('X-HM-User-Token')).toBe('ey.user.jwt')
      const [hd, pl, sig] = (h.get('X-HM-Token') ?? '').split('.')
      expect(hd && pl && sig).toBeTruthy()
      expect(JSON.parse(Buffer.from(pl, 'base64url').toString())).toMatchObject({
        iss: 'hm-web',
        aud: 'hm-gateway',
        sub: '42',
        tier: 'pro',
      })
      expect(seen[0].init?.signal).toBeInstanceOf(AbortSignal)
    })

    it('omits X-HM-User-Token for a guest', async () => {
      let user: string | null = 'unset'
      const fetch = vi.fn(async (_u: unknown, init?: RequestInit) => {
        user = new Headers(init?.headers).get('X-HM-User-Token')
        return json({ error: { code: 'unauthorized', message: 'x' } }, 401)
      }) as unknown as typeof globalThis.fetch
      await postClient(fetch).post('/internal/v1/jobs/backtest', {}, { tier: 'free', user: '' })
      expect(user).toBeNull()
    })

    it('post returns the error code on 409 and throws GatewayUnavailable on 503', async () => {
      const c409 = postClient(async () =>
        json({ error: { code: 'job_active', message: 'one at a time' } }, 409),
      )
      expect(await c409.post('/internal/v1/jobs/backtest', {}, ctx)).toEqual({
        ok: false,
        status: 409,
        code: 'job_active',
      })
      await expect(
        postClient(async () => json({ error: { code: 'unavailable', message: 'x' } }, 503)).post(
          '/internal/v1/jobs/backtest',
          {},
          ctx,
        ),
      ).rejects.toBeInstanceOf(GatewayUnavailable)
    })

    it.each([400, 401, 403, 409, 413])('status %i is a result, not a throw', async (status) => {
      const r = await postClient(async () =>
        json({ error: { code: `code_${status}`, message: 'x' } }, status),
      ).post('/internal/v1/jobs/backtest', {}, ctx)
      expect(r).toEqual({ ok: false, status, code: `code_${status}` })
    })

    it('an unreadable error body gives an empty code', async () => {
      const r = await postClient(
        async () => new Response('<html>nope</html>', { status: 403 }),
      ).post('/internal/v1/jobs/backtest', {}, ctx)
      expect(r).toEqual({ ok: false, status: 403, code: '' })
    })

    it('a network error and a timeout throw GatewayUnavailable', async () => {
      await expect(
        postClient(async () => {
          throw new TypeError('fetch failed')
        }).post('/internal/v1/jobs/backtest', {}, ctx),
      ).rejects.toBeInstanceOf(GatewayUnavailable)
      const hang = ((_u: unknown, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(init.signal!.reason))
        })) as unknown as typeof globalThis.fetch
      await expect(
        postClient(hang, 20).post('/internal/v1/jobs/backtest', {}, ctx),
      ).rejects.toBeInstanceOf(GatewayUnavailable)
    })
  })
})
