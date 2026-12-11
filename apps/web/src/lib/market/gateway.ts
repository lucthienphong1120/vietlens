import type { components } from '@horsemoon/contracts/gateway'
import { mintGatewayToken } from '../../server/tier.server'
import { verdictKey } from '../domain'
import type { Tier } from '../domain'
import { parsePlan } from './plan'
import type { Bar, LockedBlock, StockRow, TradePlan } from './types'

type Schemas = components['schemas']
type BarsColumnar = Schemas['BarsColumnar']
type WireStockView = Schemas['StockView']
type Meta = Schemas['Meta']

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

export class GatewayUnavailable extends Error {
  constructor(cause?: unknown) {
    super('gateway unavailable', { cause })
    this.name = 'GatewayUnavailable'
  }
}

/** The Gateway answered 400/401: a contract or secret problem, not an outage. */
export class GatewayRejected extends Error {
  constructor(readonly status: number) {
    super(`gateway rejected the request (${status})`)
    this.name = 'GatewayRejected'
  }
}

/** Bars arrive in đồng; the UI works in thousand đồng. */
export function toBars(w: BarsColumnar): Bar[] {
  return w.t.map((t, i) => ({
    d: `${t.slice(8, 10)}/${t.slice(5, 7)}`,
    y: +t.slice(0, 4),
    m: +t.slice(5, 7) - 1,
    o: w.o[i] / 1000,
    h: w.h[i] / 1000,
    l: w.l[i] / 1000,
    c: w.c[i] / 1000,
    v: w.v[i],
    // intraday rows (RFC3339) keep their instant; daily rows (YYYY-MM-DD) do not
    ...(t.length > 10 ? { ts: Date.parse(t) / 1000 } : {}),
  }))
}

export function toPlan(w: WireStockView['plan'] | undefined): TradePlan | LockedBlock | null {
  if (!w) return null
  if (Array.isArray(w)) return w.length ? parsePlan(w) : null
  return { locked: true, upgrade: w.upgrade === 'max' ? 'max' : 'pro' }
}

/** Fields the Gateway owns; everything else on StockView stays with the snapshot. */
export type GatewayFields = Pick<
  StockRow,
  | 'symbol'
  | 'name'
  | 'exchange'
  | 'price'
  | 'change'
  | 'stage'
  | 'scores'
  | 'convergence'
  | 'verdict'
> &
  Pick<StockRow, 'early'> & { volume: string; plan: TradePlan | LockedBlock | null }

export function toGatewayFields(w: WireStockView): GatewayFields {
  return {
    symbol: w.symbol,
    name: w.name,
    exchange: w.exchange,
    price: w.price,
    change: w.change,
    volume: w.volume,
    plan: toPlan(w.plan),
    verdict: verdictKey(w.verdict),
    stage: w.stage,
    scores: w.scores,
    convergence: w.convergence,
    early: w.earlyScore,
  }
}

export type GatewayCtx = { tier: Tier; user: string; userJwt?: string; admin?: boolean }
type Opts = {
  baseUrl?: string
  fetch?: typeof globalThis.fetch
  timeoutMs?: number
  /** Timeout for POST (job submit); the Gateway does a DB insert, so it gets longer than a read. */
  postTimeoutMs?: number
  secret?: string
}

/** Statuses a POST caller handles as a result; anything else not 2xx is an outage. */
const POST_RESULT_STATUSES = [400, 401, 403, 409, 413, 429]
export type PostResult<T> =
  { ok: true; data: T; meta: Meta } | { ok: false; status: number; code: string }

/** ADR 0001: 900 ms timeout, no retry, a fresh token per request. */
export function gatewayClient(opts: Opts = {}) {
  const doFetch = opts.fetch ?? globalThis.fetch
  // 900 ms suits a Gateway on the same host; a remote one (VPS over Tailscale) sets HM_GATEWAY_TIMEOUT_MS.
  const timeoutMs = opts.timeoutMs ?? (Number(process.env.HM_GATEWAY_TIMEOUT_MS) || 900)
  const postTimeoutMs = opts.postTimeoutMs ?? 2000

  async function get(path: string, ctx: GatewayCtx): Promise<Response> {
    const base = opts.baseUrl ?? process.env.HM_GATEWAY_URL ?? ''
    // Minted outside the try: a missing secret is a config error, not an outage.
    const token = mintGatewayToken(ctx, Date.now(), 60, opts.secret)
    try {
      return await doFetch(`${base}${path}`, {
        headers: { 'X-HM-Token': token, ...(ctx.userJwt && { 'X-HM-User-Token': ctx.userJwt }) },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      throw new GatewayUnavailable(e)
    }
  }

  return {
    /**
     * JSON POST (job submit). 2xx → data and meta; 400/401/403/409/413 → the error code as a
     * result; 5xx, network error or timeout → GatewayUnavailable.
     */
    async post<T>(path: string, body: unknown, ctx: GatewayCtx): Promise<PostResult<T>> {
      const base = opts.baseUrl ?? process.env.HM_GATEWAY_URL ?? ''
      const token = mintGatewayToken(ctx, Date.now(), 60, opts.secret)
      const signal = AbortSignal.timeout(postTimeoutMs)
      try {
        const res = await doFetch(`${base}${path}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-HM-Token': token,
            ...(ctx.userJwt && { 'X-HM-User-Token': ctx.userJwt }),
          },
          body: JSON.stringify(body),
          signal,
        })
        if (POST_RESULT_STATUSES.includes(res.status)) {
          const code = await res.json().then(
            (b: { error?: { code?: unknown } }) =>
              typeof b?.error?.code === 'string' ? b.error.code : '',
            () => '',
          )
          return { ok: false, status: res.status, code }
        }
        if (!res.ok) throw new Error(`status ${res.status}`)
        return { ok: true, ...((await res.json()) as { data: T; meta: Meta }) }
      } catch (e) {
        throw new GatewayUnavailable(e)
      }
    },

    /**
     * Generic GET for the per-workstream modules (docs/13-mvp-plan.md §4):
     * null on 404, GatewayRejected on 400/401, GatewayUnavailable on outage.
     */
    async json<T>(path: string, ctx: GatewayCtx): Promise<{ data: T; meta: Meta } | null> {
      const res = await get(path, ctx)
      if (res.status === 404) return null
      if (res.status === 400 || res.status === 401) throw new GatewayRejected(res.status)
      if (!res.ok) throw new GatewayUnavailable(res.status)
      try {
        return (await res.json()) as { data: T; meta: Meta }
      } catch (e) {
        if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError'))
          throw new GatewayUnavailable(e)
        throw e
      }
    },

    async stock(
      symbol: string,
      ctx: GatewayCtx,
    ): Promise<{ view: WireStockView; meta: Meta } | null> {
      const res = await get(`/internal/v1/stock/${encodeURIComponent(symbol)}`, ctx)
      if (res.status === 404) return null
      if (res.status === 400 || res.status === 401) throw new GatewayRejected(res.status)
      if (!res.ok) throw new GatewayUnavailable(res.status)
      try {
        const body = (await res.json()) as { data: WireStockView; meta: Meta }
        return { view: body.data, meta: body.meta }
      } catch (e) {
        // The timeout also covers the body read; a parse error is not an outage.
        if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError'))
          throw new GatewayUnavailable(e)
        throw e
      }
    },

    async bars(symbol: string, tf: string, ctx: GatewayCtx): Promise<{ data: Bar[]; meta: Meta }> {
      const missing = (meta?: Meta): { data: Bar[]; meta: Meta } => ({
        data: [],
        meta: {
          freshness: 'down',
          asOf: new Date().toISOString(),
          source: 'none',
          ...meta,
          missing: ['bars'],
        },
      })
      const warn = (why: string, detail: unknown) =>
        console.warn(`gateway bars ${symbol} ${tf}: ${why}`, detail)
      try {
        const res = await get(
          `/internal/v1/stock/${encodeURIComponent(symbol)}/bars?tf=${encodeURIComponent(tf)}`,
          ctx,
        )
        if (!res.ok) {
          // 503 and 404 are an outage / no data; anything else is a contract or auth problem.
          if (res.status !== 503 && res.status !== 404) warn(`status ${res.status}`, res.status)
          return missing()
        }
        const body = (await res.json()) as { data: BarsColumnar | Schemas['Locked']; meta: Meta }
        if ('locked' in body.data) return { data: [], meta: { ...body.meta, missing: [] } }
        const data = toBars(body.data)
        return data.length ? { data, meta: body.meta } : missing(body.meta)
      } catch (e) {
        if (!(e instanceof GatewayUnavailable)) warn('unexpected error', e)
        return missing()
      }
    },
  }
}
