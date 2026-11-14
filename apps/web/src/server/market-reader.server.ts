/**
 * MarketReader: workstream F's single seam to market data (docs/13 §4 row F).
 *  - dbReader:      hm_web reads mkt.* directly (granted in 0004) — real data today.
 *  - gatewayReader: quotes + search through the Gateway routes owned by workstream E
 *                   (/internal/v1/quotes, /internal/v1/search); everything else stays on the DB
 *                   until D/E expose it. Default; HM_MARKET_SOURCE=snapshot picks dbReader alone (tests).
 * Prices leave this module in nghìn đồng (mkt stores đồng; index bars are ×100).
 */
import type pg from 'pg'
import { REGIMES, type PhaseKey, type RegimeKey, type Tier, type VerdictKey } from '../lib/domain'
import { norm } from '../lib/format'
import type { Meta, RegimeView, View } from '../lib/market/types'
import type { PartialStockRow, RegimeLockView, SectorView } from '../lib/workspace-market'
import { getPool } from './pg.server'

/** Price row for watchlist / portfolio / pickers. */
export interface QuoteRow {
  symbol: string
  name: string
  exchange: string
  sector: string
  sectorId: string
  price: number
  /** % vs reference (snapshot) or previous close. */
  change: number
  /** yyyy-mm-dd of the price. */
  asOf: string
}
export interface SymbolHit {
  symbol: string
  name: string
  exchange: string
}
export interface SectorItem {
  id: string
  name: string
  short: string
  phase: PhaseKey | null
}
export interface Close {
  d: string
  c: number
}
export interface Universe {
  rows: PartialStockRow[]
  sectors: SectorView[]
  regime: RegimeLockView | null
}
export interface ReadOpts {
  tier?: Tier
  now?: Date
}
export interface MarketReader {
  quotes(symbols: string[], opts?: ReadOpts): Promise<View<QuoteRow[]>>
  search(q: string, limit?: number): Promise<SymbolHit[]>
  known(symbols: string[]): Promise<Set<string>>
  closes(symbols: string[], sessions: number): Promise<Record<string, Close[]>>
  sectors(): Promise<SectorItem[]>
  universe(opts?: ReadOpts): Promise<View<Universe>>
}

/** Index bars live in ohlcv_daily ×100 (0003); stocks in đồng. */
export const INDEX_CODES = new Set(['VNINDEX', 'VN30', 'HNXINDEX', 'HNX30', 'UPCOMINDEX'])
const FREE_DELAY_MS = 900_000
const vnDate = (t: Date) => new Date(t.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
const meta = (asOf: string, missing: string[], freshness: Meta['freshness'] = 'closed'): Meta => ({
  freshness,
  asOf: asOf || new Date().toISOString(),
  source: 'postgres',
  missing,
})

type PriceRow = {
  symbol: string
  name: string
  exchange: string
  slug: string | null
  sector: string | null
  last: string | null
  ref: string | null
  ts: Date | null
  c0: string | null
  c1: string | null
  d0: string | null
}

const PRICE_SQL = `
  SELECT y.symbol, y.name, y.exchange, sec.slug, sec.name_vi AS sector,
         q.last, q.ref, q.ts, d.c0, d.c1, d.d0
    FROM mkt.symbols y
    LEFT JOIN mkt.sectors sec ON sec.code = y.sector_code
    LEFT JOIN mkt.quotes_snapshot q ON q.symbol = y.symbol
    LEFT JOIN LATERAL (
      SELECT (array_agg(c ORDER BY d DESC))[1] AS c0, (array_agg(c ORDER BY d DESC))[2] AS c1, max(d)::text AS d0
        FROM (SELECT c, d FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol ORDER BY d DESC LIMIT 2) t
    ) d ON true
   WHERE y.symbol = ANY($1)`

type Delayed = { c: string; ts: Date }

/**
 * Price for one symbol. Pro/Max: today's snapshot when it is newer than the last daily bar.
 * Free (quote_delay_sec 900): a snapshot at least 15 minutes old, else today's 1-minute close
 * at or before now−15 min (`delayed`), else the last daily close (labelled as a close).
 */
function toQuote(
  r: PriceRow,
  opts: ReadOpts,
  delayed?: Delayed,
): (QuoteRow & { live: boolean }) | null {
  const now = opts.now ?? new Date()
  const dailyDate = r.d0 ?? ''
  const today =
    r.ts && r.last != null && Number(r.ref) > 0 && (!dailyDate || vnDate(r.ts) > dailyDate)
  const base = {
    symbol: r.symbol,
    name: r.name,
    exchange: r.exchange,
    sector: r.sector ?? '',
    sectorId: r.slug ?? '',
  }
  const ref = Number(r.ref)
  if (today) {
    const old = now.getTime() - r.ts!.getTime() >= FREE_DELAY_MS
    const last = opts.tier !== 'free' || old ? Number(r.last) : delayed ? Number(delayed.c) : null
    if (last != null)
      return {
        ...base,
        price: last / 1000,
        change: ((last - ref) / ref) * 100,
        asOf: vnDate(r.ts!),
        live: true,
      }
  }
  if (r.c0 == null) return null
  const c0 = Number(r.c0),
    c1 = r.c1 == null ? null : Number(r.c1)
  return {
    ...base,
    price: c0 / 1000,
    change: c1 ? ((c0 - c1) / c1) * 100 : 0,
    asOf: dailyDate,
    live: false,
  }
}

/** mkt.scores_daily.stage keys → UI labels (gateway domain/labels.go, lib/domain STAGES). */
const STAGE_LABEL: Record<string, string> = {
  base_early: 'Khởi sóng sớm',
  near_pivot: 'Sát điểm mua',
  breakout: 'Vừa breakout',
  extended: 'Đã chạy xa',
  sideways: 'Đi ngang',
  weakening: 'Suy yếu',
  downtrend: 'Xu hướng giảm',
}
const PHASE_SET = new Set<PhaseKey>(['improving', 'leading', 'weakening', 'lagging'])
const VERDICT_SET = new Set<VerdictKey>(['early', 'entry', 'pullback', 'watch', 'out'])
const SYMBOL_TTL_MS = 5 * 60_000

export function dbReader(pool: pg.Pool, opts: { universeTtlMs?: number } = {}): MarketReader {
  const ttl = opts.universeTtlMs ?? 0
  const universeCache = new Map<string, { at: number; v: Promise<View<Universe>> }>()
  let symbolCache: { at: number; rows: (SymbolHit & { key: string })[] } | undefined

  async function quotes(symbols: string[], opts: ReadOpts = {}): Promise<View<QuoteRow[]>> {
    const wanted = [...new Set(symbols.map((s) => s.toUpperCase()))]
    if (!wanted.length) return { data: [], meta: meta('', []) }
    const { rows } = await pool.query<PriceRow>(PRICE_SQL, [wanted])
    const now = opts.now ?? new Date()
    const delayed = new Map<string, Delayed>()
    if (opts.tier === 'free') {
      const fresh = rows.filter((r) => r.ts && now.getTime() - r.ts.getTime() < FREE_DELAY_MS)
      if (fresh.length) {
        const dayStart = new Date(`${vnDate(now)}T00:00:00+07:00`)
        const { rows: bars } = await pool.query<Delayed & { symbol: string }>(
          `SELECT DISTINCT ON (symbol) symbol, c, ts FROM mkt.ohlcv_1m
            WHERE symbol = ANY($1) AND ts <= $2 AND ts >= $3 ORDER BY symbol, ts DESC`,
          [fresh.map((r) => r.symbol), new Date(now.getTime() - FREE_DELAY_MS), dayStart],
        )
        for (const b of bars) delayed.set(b.symbol, b)
      }
    }
    const priced = rows
      .map((r) => toQuote(r, opts, delayed.get(r.symbol)))
      .filter((q): q is QuoteRow & { live: boolean } => !!q)
    const data = priced.map(({ live: _, ...q }) => q)
    const asOf = data.reduce((a, q) => (q.asOf > a ? q.asOf : a), '')
    const missing = data.length < wanted.length ? ['quotes'] : []
    const live = priced.some((q) => q.live)
    const freshness = !live ? 'closed' : opts.tier === 'free' ? 'delayed15' : 'realtime'
    return { data, meta: meta(asOf, missing, freshness) }
  }

  async function sectorWaves(tier?: Tier): Promise<{ waves: SectorView[]; all: SectorItem[] }> {
    const { rows } = await pool.query<{
      code: string
      slug: string | null
      name_vi: string
      short: string | null
      phase: string | null
      rs_ratio: number | null
      rs_momentum: number | null
      score: number | null
      delta: number | null
      share: number | null
      index_value: number | null
      index_change: number | null
      foreign_net: string | null
      prop_net: string | null
    }>(
      `SELECT s.code, s.slug, s.name_vi, s.short, w.phase, w.rs_ratio, w.rs_momentum, w.score, w.delta,
              w.share, w.index_value, w.index_change, w.foreign_net, w.prop_net
         FROM mkt.sectors s
         LEFT JOIN LATERAL (SELECT * FROM mkt.sector_waves x WHERE x.sector_code = s.code ORDER BY d DESC LIMIT 1) w ON true
        WHERE s.slug IS NOT NULL
        ORDER BY s.name_vi`,
    )
    const all = rows.map((r) => ({
      id: r.slug!,
      name: r.name_vi,
      short: r.short ?? r.name_vi,
      phase: PHASE_SET.has(r.phase as PhaseKey) ? (r.phase as PhaseKey) : null,
    }))
    // Entitlements: sector flows are Pro+ (sector_flows), foreign flows Max-only
    // (sector_flows.foreign). Locked values are 0 with `flowLock`, never the real number.
    const flowLock = tier !== 'max'
    const waves: SectorView[] = rows
      .filter(
        (r) => PHASE_SET.has(r.phase as PhaseKey) && r.rs_ratio != null && r.rs_momentum != null,
      )
      .map((r) => ({
        id: r.slug!,
        name: r.name_vi,
        short: r.short ?? r.name_vi,
        phase: r.phase as PhaseKey,
        rs: r.rs_ratio!,
        mom: r.rs_momentum!,
        score: r.score,
        delta: r.delta ?? 0,
        share: r.share ?? 0,
        index: r.index_value ?? 0,
        indexChange: r.index_change ?? 0,
        foreignNet: flowLock ? 0 : Number(r.foreign_net ?? 0),
        propNet: tier === 'free' || !tier ? 0 : Number(r.prop_net ?? 0),
        ...(flowLock && {
          flowLock: {
            locked: true as const,
            upgrade: tier === 'pro' ? ('max' as const) : ('pro' as const),
          },
        }),
        tail: [[r.rs_ratio!, r.rs_momentum!]],
        history: [r.phase as PhaseKey],
        spark: [],
      }))
    return { waves, all }
  }

  async function regime(tier?: Tier): Promise<RegimeLockView | null> {
    const { rows } = await pool.query<{
      d: string
      state: RegimeKey
      exposure_pct: number
      distribution_days: number
      rationale: { reasons?: RegimeView['reasons'] } | null
    }>(
      'SELECT d::text AS d, state, exposure_pct, distribution_days, rationale FROM mkt.market_regime ORDER BY d DESC LIMIT 250',
    )
    const head = rows[0]
    if (!head || !REGIMES[head.state]) return null
    let n = 0
    while (n < rows.length && rows[n].state === head.state) n++
    const since = rows[n - 1].d
    return {
      key: head.state,
      label: REGIMES[head.state].label,
      // entitlements regime.exposure: Free sees the state only.
      exposure: tier === 'pro' || tier === 'max' ? head.exposure_pct : 0,
      ...(!(tier === 'pro' || tier === 'max') && {
        exposureLock: { locked: true as const, upgrade: 'pro' as const },
      }),
      since: `${since.slice(8, 10)}/${since.slice(5, 7)}`,
      sessions: n,
      distributionDays: head.distribution_days,
      distributionWindow: 25,
      distributionThreshold: 5,
      reasons: head.rationale?.reasons ?? [],
    }
  }

  return {
    quotes,

    async search(q, limit = 8) {
      if (!symbolCache || Date.now() - symbolCache.at > SYMBOL_TTL_MS) {
        const { rows } = await pool.query<SymbolHit>(
          "SELECT symbol, name, exchange FROM mkt.symbols WHERE status = 'listed' ORDER BY symbol",
        )
        symbolCache = { at: Date.now(), rows: rows.map((r) => ({ ...r, key: norm(r.name) })) }
      }
      const n = norm(q.trim())
      if (!n) return []
      const up = q.trim().toUpperCase()
      const hits = symbolCache.rows.filter((r) => r.symbol.startsWith(up) || r.key.includes(n))
      hits.sort(
        (a, b) =>
          Number(b.symbol === up) - Number(a.symbol === up) ||
          Number(b.symbol.startsWith(up)) - Number(a.symbol.startsWith(up)) ||
          a.symbol.localeCompare(b.symbol),
      )
      return hits.slice(0, limit).map(({ symbol, name, exchange }) => ({ symbol, name, exchange }))
    },

    async known(symbols) {
      if (!symbols.length) return new Set()
      const { rows } = await pool.query<{ symbol: string }>(
        'SELECT symbol FROM mkt.symbols WHERE symbol = ANY($1)',
        [[...new Set(symbols)]],
      )
      return new Set(rows.map((r) => r.symbol))
    },

    async closes(symbols, sessions) {
      const out: Record<string, Close[]> = Object.fromEntries(symbols.map((s) => [s, []]))
      if (!symbols.length) return out
      const { rows } = await pool.query<{ symbol: string; d: string; c: string }>(
        `SELECT symbol, d::text AS d, c FROM (
           SELECT symbol, d, c, row_number() OVER (PARTITION BY symbol ORDER BY d DESC) AS rn
             FROM mkt.ohlcv_daily WHERE symbol = ANY($1)) t
          WHERE rn <= $2 ORDER BY symbol, d`,
        [symbols, sessions],
      )
      for (const r of rows)
        out[r.symbol].push({ d: r.d, c: Number(r.c) / (INDEX_CODES.has(r.symbol) ? 100 : 1000) })
      return out
    },

    async sectors() {
      return (await sectorWaves()).all
    },

    universe(opts = {}) {
      // A short per-tier cache: every Hỏi AI question and agent run reads the whole universe.
      const key = opts.tier ?? 'none'
      const hit = universeCache.get(key)
      if (ttl && hit && Date.now() - hit.at < ttl) return hit.v
      const v = loadUniverse(opts)
      if (ttl) {
        universeCache.set(key, { at: Date.now(), v })
        v.catch(() => universeCache.delete(key))
      }
      return v
    },
  }

  async function loadUniverse(opts: ReadOpts): Promise<View<Universe>> {
    {
      const [scored, waves, reg] = await Promise.all([
        pool.query<{
          symbol: string
          d: Date
          tech: number | null
          fund: number | null
          flow: number | null
          macro: number | null
          news: number | null
          risk: number | null
          convergence: number | null
          early_score: number | null
          verdict: string
          stage: string
          rs_ratio: number | null
          rs_momentum: number | null
          vol_x: number | null
          pivot_dist: number | null
          plan: { pivot?: number } | null
          is_vn30: boolean
          sector_code: string | null
        }>(
          `SELECT s.*, y.is_vn30, y.sector_code FROM (
             SELECT DISTINCT ON (symbol) * FROM mkt.scores_daily
              WHERE verdict IS NOT NULL AND stage IS NOT NULL ORDER BY symbol, d DESC) s
             JOIN mkt.symbols y USING (symbol)`,
        ),
        sectorWaves(opts.tier),
        regime(opts.tier),
      ])
      const priced = await quotes(
        scored.rows.map((r) => r.symbol),
        opts,
      )
      const price = new Map(priced.data.map((q) => [q.symbol, q]))
      const phaseOf = new Map(waves.waves.map((w) => [w.id, w.phase]))
      const rows: PartialStockRow[] = []
      for (const r of scored.rows) {
        const q = price.get(r.symbol)
        if (!q || r.convergence == null || !VERDICT_SET.has(r.verdict as VerdictKey)) continue
        rows.push({
          symbol: r.symbol,
          name: q.name,
          exchange: q.exchange,
          sector: q.sector,
          sectorId: q.sectorId,
          phase: phaseOf.get(q.sectorId) ?? null,
          price: q.price,
          change: q.change,
          stage: STAGE_LABEL[r.stage] ?? r.stage,
          verdict: r.verdict as VerdictKey,
          convergence: r.convergence,
          early: r.early_score,
          vn30: r.is_vn30,
          volX: r.vol_x,
          pivotDist: r.pivot_dist,
          pivot: typeof r.plan?.pivot === 'number' ? r.plan.pivot / 1000 : null,
          rs: [r.rs_ratio, r.rs_momentum],
          // null = that analyst has no score yet (analytics in progress); shown as '—'.
          scores: [r.tech, r.fund, r.flow, r.macro, r.news, r.risk],
        })
      }
      rows.sort((a, b) => b.convergence - a.convergence)
      const missing = [
        ...(rows.length ? [] : ['scores']),
        ...(waves.waves.length ? [] : ['sectors']),
        ...(reg ? [] : ['regime']),
      ]
      return {
        data: { rows, sectors: waves.waves, regime: reg },
        meta: meta(priced.meta.asOf, missing),
      }
    }
  }
}

type JsonClient = {
  json<T>(
    path: string,
    ctx: { tier: Tier; user: string; userJwt?: string },
  ): Promise<{ data: T; meta: Meta } | null>
}
type CtxFn = () => Promise<{ tier: Tier; user: string; userJwt?: string }>

/** Wire shapes of E's routes (side-session note ws-e-contracts.md §3–§4). */
interface GwQuote {
  symbol: string
  name: string
  exchange: string
  sector: string
  price: number
  change: number
  ts: string
}
interface GwQuotes {
  items: GwQuote[]
  unknown: string[]
}

/** E's Gateway routes for quotes + search (1–50 symbols per call); the rest stays on `fallback`. */
export function gatewayReader(
  client: JsonClient,
  ctx: CtxFn,
  fallback: MarketReader,
): MarketReader {
  const MAX = 50
  async function fetchQuotes(symbols: string[]) {
    const c = await ctx()
    const out: { items: GwQuote[]; unknown: string[]; meta: Meta | null } = {
      items: [],
      unknown: [],
      meta: null,
    }
    for (let i = 0; i < symbols.length; i += MAX) {
      const chunk = symbols.slice(i, i + MAX)
      const res = await client.json<GwQuotes>(
        `/internal/v1/quotes?symbols=${chunk.map(encodeURIComponent).join(',')}`,
        c,
      )
      if (!res) continue
      out.items.push(...res.data.items)
      out.unknown.push(...res.data.unknown)
      out.meta ??= res.meta
    }
    return out
  }
  // Sector slugs are not part of E's quote; take them from the DB symbol list.
  const sectorIds = async (symbols: string[]) =>
    new Map((await fallback.quotes(symbols)).data.map((q) => [q.symbol, q.sectorId]))
  return {
    ...fallback,
    async quotes(symbols) {
      if (!symbols.length) return { data: [], meta: meta('', []) }
      const [res, ids] = await Promise.all([fetchQuotes(symbols), sectorIds(symbols)])
      const data: QuoteRow[] = res.items.map((q) => ({
        symbol: q.symbol,
        name: q.name,
        exchange: q.exchange,
        sector: q.sector,
        sectorId: ids.get(q.symbol) ?? '',
        price: q.price,
        change: q.change,
        asOf: q.ts.slice(0, 10),
      }))
      const missing = data.length < symbols.length ? ['quotes'] : []
      return { data, meta: { ...(res.meta ?? meta('', [], 'down')), missing } }
    },
    async known(symbols) {
      if (!symbols.length) return new Set()
      const res = await fetchQuotes(symbols)
      const unknown = new Set(res.unknown)
      return new Set(symbols.filter((s) => !unknown.has(s)))
    },
    async search(q, limit = 8) {
      const res = await client.json<{ items: SymbolHit[] }>(
        `/internal/v1/search?q=${encodeURIComponent(q)}&limit=${limit}`,
        await ctx(),
      )
      return (res?.data.items ?? []).map(({ symbol, name, exchange }) => ({
        symbol,
        name,
        exchange,
      }))
    },
  }
}

let current: MarketReader | undefined
export async function marketReader(): Promise<MarketReader> {
  if (!current) {
    const db = dbReader(getPool(), { universeTtlMs: 15_000 })
    if (process.env.HM_MARKET_SOURCE !== 'snapshot') {
      const [{ gatewayClient }, { currentTier }] = await Promise.all([
        import('../lib/market/gateway'),
        import('./tier.server'),
      ])
      current = gatewayReader(gatewayClient(), currentTier, db)
    } else current = db
  }
  return current
}
