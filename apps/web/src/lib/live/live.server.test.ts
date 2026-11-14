import { describe, expect, it, vi } from 'vitest'
import { gatewayClient } from '../market/gateway'
import { boardPath, loadBoard } from './live.server'

const SECRET = 'a-test-secret-that-is-long-enough-0123'
const ctx = { tier: 'max' as const, user: '' }
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const env = {
  data: {
    rows: [
      {
        s: 'HPG',
        x: 'HOSE',
        t: '2026-11-06T07:45:03Z',
        ref: 21200,
        ceil: 22650,
        floor: 19750,
        p: 21200,
        o: 21150,
        h: 21400,
        l: 21050,
        v: 22105200,
        val: 468685315000,
        lv: 4000,
        ch: 0,
        pct: 0,
        bid: [[21150, 1104000]],
        ask: [[21200, 12900]],
        fb: 1940683,
        fs: 3219206,
      },
    ],
    indices: [{ c: 'VNINDEX', t: '2026-11-06T08:05:05Z', v: 1725.36, ch: -15.37, pct: -0.88 }],
    depth: true,
  },
  meta: { freshness: 'closed', asOf: '2026-11-06T07:45:03Z', source: 'dnse', missing: [] },
}

describe('board path', () => {
  it('builds one query kind and encodes symbols', () => {
    expect(boardPath({ basket: 'vn30' })).toBe('/internal/v1/board?basket=vn30')
    expect(boardPath({ exchange: 'HNX' })).toBe('/internal/v1/board?exchange=HNX')
    expect(boardPath({ symbols: ['HPG', 'FPT'] })).toBe('/internal/v1/board?symbols=HPG%2CFPT')
  })
})

describe('loadBoard', () => {
  it('returns rows, indices and meta from the gateway', async () => {
    const fetch = vi.fn(async () => json(env))
    const out = await loadBoard(
      { basket: 'vn30' },
      ctx,
      gatewayClient({ fetch, secret: SECRET, baseUrl: 'http://gw' }),
    )
    expect(fetch).toHaveBeenCalledWith('http://gw/internal/v1/board?basket=vn30', expect.anything())
    expect(out.rows[0].s).toBe('HPG')
    expect(out.indices[0].c).toBe('VNINDEX')
    expect(out.meta.freshness).toBe('closed')
    expect(out.depth).toBe(true)
  })

  it('logs the detail and throws a generic error when the gateway is down', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetch = vi.fn(async () =>
      json({ error: { code: 'unavailable', message: 'secret detail' } }, 503),
    )
    await expect(
      loadBoard(
        { basket: 'vn30' },
        ctx,
        gatewayClient({ fetch, secret: SECRET, baseUrl: 'http://gw' }),
      ),
    ).rejects.toThrow(/^Bảng giá tạm thời không tải được$/)
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
})
