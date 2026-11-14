/**
 * Hỏi AI on the server (docs/13 D3): the rule engine in features/ai/engine.ts over real mkt.*
 * data from MarketReader, with the Free quota (ai.questions_per_day) in app.usage_counters.
 */
import {
  aiRespond,
  isFactorQuestion,
  symbolTokens,
  type AiContext,
  type AiMode,
  type FundRatios,
} from '../features/ai/engine'
import type { Tier } from '../lib/domain'
import { loadPublicPerformance } from '../lib/market/factors.server'
import { isLocked } from '../lib/market/types'
import { translate, type Lang } from '../lib/i18n'
import { LIMITS } from './limits.server'
import type { MarketReader } from './market-reader.server'
import { getPool } from './pg.server'
import { take, used } from './usage.server'
import { UserError } from './workspace'

export const AI_METRIC = 'ai.questions'

export interface AskWho {
  /** User id, or 'anon:<hash>' for guests. */
  ownerKey: string
  tier: Tier
}

async function fundFor(symbols: string[]): Promise<Record<string, FundRatios | null>> {
  const out: Record<string, FundRatios | null> = Object.fromEntries(symbols.map((s) => [s, null]))
  if (!symbols.length) return out
  const { rows } = await getPool().query(
    `SELECT DISTINCT ON (symbol) symbol, period, pe, pb, roe, roa, eps, eps_yoy, rev_yoy, debt_equity
       FROM mkt.ratios_quarterly WHERE symbol = ANY($1) ORDER BY symbol, period DESC`,
    [symbols],
  )
  const n = (v: unknown) => (v == null ? null : Number(v))
  for (const r of rows)
    out[r.symbol] = {
      period: r.period,
      pe: n(r.pe),
      pb: n(r.pb),
      roe: n(r.roe),
      roa: n(r.roa),
      eps: n(r.eps),
      epsYoY: n(r.eps_yoy),
      revYoY: n(r.rev_yoy),
      de: n(r.debt_equity),
    }
  return out
}

/** Public factor metrics through the Gateway; locked or empty gives null, an outage `down`. */
async function defaultFactors(tier: Tier): Promise<AiContext['factors'] | 'down'> {
  try {
    const r = await loadPublicPerformance({ tier, user: '' })
    if (r.meta.freshness === 'down') return 'down'
    if (isLocked(r.data) || !r.data.backtests.length) return null
    return { ...r.data, asOf: r.meta.asOf }
  } catch (e) {
    console.error('ai factor context failed', e)
    return 'down'
  }
}

/** Builds the engine context for one question (also used by the agents worker). */
export async function aiContext(
  q: string,
  tier: Tier,
  reader: MarketReader,
  loadFactors: (tier: Tier) => Promise<AiContext['factors'] | 'down'> = defaultFactors,
): Promise<AiContext> {
  const tokens = symbolTokens(q)
  const [u, known] = await Promise.all([reader.universe({ tier }), reader.known(tokens)])
  const [fund, loaded] = await Promise.all([
    fundFor(tokens.filter((t) => known.has(t))),
    isFactorQuestion(q) ? loadFactors(tier) : null,
  ])
  return {
    rows: u.data.rows,
    bySymbol: new Map(u.data.rows.map((r) => [r.symbol, r])),
    sectors: u.data.sectors,
    sectorById: new Map(u.data.sectors.map((s) => [s.id, s])),
    regime: u.data.regime,
    known,
    fund,
    asOf: u.meta.asOf.slice(0, 10),
    factors: loaded === 'down' ? null : loaded,
    factorsDown: loaded === 'down',
  }
}

export async function ask(
  who: AskWho,
  input: { q: string; mode: AiMode; lang: Lang },
  reader: MarketReader,
) {
  const limit = LIMITS[who.tier].aiPerDay
  const t = await take(who.ownerKey, AI_METRIC, limit)
  if (!t.ok)
    throw new UserError(
      translate(input.lang, 'Gói Free có {n} câu hỏi mỗi ngày. Bạn đã dùng hết hôm nay.').replace(
        '{n}',
        String(limit),
      ),
    )
  const ctx = await aiContext(input.q, who.tier, reader)
  const resp = aiRespond(input.q, who.tier, input.mode, ctx, input.lang)
  return { resp, used: t.n, limit: Number.isFinite(limit) ? limit : null }
}

export async function aiUsage(who: AskWho) {
  const limit = LIMITS[who.tier].aiPerDay
  return { used: await used(who.ownerKey, AI_METRIC), limit: Number.isFinite(limit) ? limit : null }
}
