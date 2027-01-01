/**
 * snapshotSource: MarketSource backed by the static fixtures in src/data. Keeps dev,
 * tests and SSR working offline. This is the ONLY module allowed to import
 * src/data/*.json for market data (06 R2).
 */
import stockSnapshot from '../../data/stocks.json'
import sectorSnapshot from '../../data/sectors.json'
import newsSnapshot from '../../data/news.json'
import marketSnapshot from '../../data/market.json'
import companySnapshot from '../../data/company.json'
import {
  ANALYSTS,
  PLAN_STAGES,
  REGIMES,
  phaseKey,
  sentimentKey,
  tierAtLeast,
  verdictKey,
  type RegimeKey,
  type Stage,
  type Tier,
} from '../domain'
import { hash, norm } from '../format'
import { candlesFor, flowsFor, pathSeries, rrgTail, tailHistory, tradingDates } from './synthetic'
import type { MarketSource, SourceOptions } from './source'
import type {
  Bar,
  CompanyData,
  DeskQuery,
  Meta,
  NewsItem,
  OverviewView,
  Page,
  SectorWave,
  SectorWavesView,
  StockRow,
  StockView,
  View,
} from './types'

type RawStock = (typeof stockSnapshot)[number]

const AS_OF = marketSnapshot.asOf
const END = new Date(`${AS_OF}T00:00:00`)
const asOfDdmm = `${AS_OF.slice(8, 10)}/${AS_OF.slice(5, 7)}`

function meta(missing: string[] = []): Meta {
  return { freshness: 'closed', asOf: AS_OF, source: marketSnapshot.source, missing }
}
function view<T>(data: T, missing?: string[]): View<T> {
  return { data, meta: meta(missing) }
}

/* ---- sectors ---- */
const SECTORS: SectorWave[] = sectorSnapshot
  .map((s, i) => {
    const tail = rrgTail(s.relativeStrength, s.momentum, 100 + i * 17)
    return {
      id: s.id,
      name: s.name,
      short: s.short,
      phase: phaseKey(s.phase),
      rs: s.relativeStrength,
      mom: s.momentum,
      score: s.score,
      delta: s.delta,
      share: s.share,
      index: s.index,
      indexChange: s.indexChange,
      foreignNet: s.foreignNet,
      propNet: s.propNet,
      tail,
      history: tailHistory(tail),
      spark: pathSeries(
        [
          [0, 100],
          [20, 100 + s.indexChange * 2.4],
          [39, 100 + s.indexChange * 4],
        ],
        40,
        300 + i,
        0.02,
      ),
    }
  })
  .sort((a, b) => b.score - a.score)
const SECTOR_BY_NAME = new Map(SECTORS.map((s) => [s.name, s]))

/* ---- stocks ---- */
function toRow(s: RawStock): StockRow {
  const sector = SECTOR_BY_NAME.get(s.sector)
  const pivotDist = typeof s.pivot === 'number' ? s.pivot : null
  return {
    symbol: s.symbol,
    name: s.name,
    exchange: s.exchange,
    sector: s.sector,
    sectorId: sector?.id ?? '',
    phase: phaseKey(s.phase),
    price: s.price,
    change: s.change,
    stage: s.stage,
    verdict: verdictKey(s.verdict),
    convergence: s.convergence,
    early: s.earlyScore,
    vn30: s.vn30,
    volX: s.relativeVolume ?? 1,
    pivotDist,
    pivot: pivotDist == null ? null : +(s.price / (1 + pivotDist / 100)).toFixed(2),
    rs: [s.rs[0] ?? 0, s.rs[1] ?? 0],
    scores: s.scores,
  }
}
const RAW = stockSnapshot as RawStock[]
const RAW_BY_SYMBOL = new Map(RAW.map((s) => [s.symbol, s]))
const ROWS = RAW.map(toRow)

function toNews(n: (typeof newsSnapshot)[number]): NewsItem {
  return {
    slug: n.slug,
    title: n.title,
    summary: n.summary,
    sentiment: sentimentKey(n.sentiment),
    category: n.category,
    impact: n.impact,
    time: n.time,
    source: n.source,
    symbols: n.symbols,
  }
}
const NEWS = newsSnapshot.map(toNews)

function sortRows(rows: StockRow[], sort: DeskQuery['sort'] = 'conv') {
  return rows.slice().sort((a, b) => {
    switch (sort) {
      case 'symbol':
        return a.symbol.localeCompare(b.symbol)
      case 'change':
        return b.change - a.change
      case 'early':
        return b.early - a.early
      case 'pivot':
        return Math.abs(a.pivotDist ?? Infinity) - Math.abs(b.pivotDist ?? Infinity)
      case 'volume':
        return b.volX - a.volX
      case 'rs':
        return b.rs[0] - a.rs[0]
      default:
        return b.convergence - a.convergence
    }
  })
}

export function filterRows(rows: StockRow[], q: DeskQuery) {
  const query = norm(q.q ?? '')
  return sortRows(
    rows.filter(
      (s) =>
        (!query || norm(`${s.symbol} ${s.name}`).includes(query)) &&
        (!q.sector || s.sectorId === q.sector || s.sector === q.sector) &&
        (!q.verdict || s.verdict === q.verdict) &&
        (!q.stage || s.stage === q.stage) &&
        s.early >= (q.minEarly ?? 0),
    ),
    q.sort,
  )
}

const resolve = <T>(v: T) => Promise.resolve(v)

export const snapshotSource: MarketSource = {
  async overview() {
    const sessions = tradingDates(126, END)
    const ftdLabel = `${marketSnapshot.regime.since.slice(8, 10)}/${marketSnapshot.regime.since.slice(5, 7)}`
    const ftdIndex = sessions.findIndex((x) => x.d === ftdLabel)
    const vniLast = marketSnapshot.indices[0].value
    const series = pathSeries(
      [
        [0, 1214],
        [28, 1262],
        [52, 1301],
        [70, 1270],
        [88, 1212],
        [Math.max(ftdIndex - 3, 89), 1166],
        [Math.max(ftdIndex, 90), 1193],
        [125, vniLast],
      ],
      126,
      7,
      0.012,
    )
    series[125] = vniLast
    const regime = marketSnapshot.regime
    const data: OverviewView = {
      indices: marketSnapshot.indices.map((ix, i) => ({
        ...ix,
        spark: pathSeries(
          [
            [0, 100],
            [20, 100 - Math.sign(ix.change)],
            [39, 100 + ix.change * 2.5],
          ],
          40,
          11 + i * 13,
          0.02,
        ),
      })),
      vnindex: series.map((v, i) => ({ d: sessions[i].d, v: +v.toFixed(2) })),
      ftdIndex,
      regime: {
        key: regime.key as RegimeKey,
        label: REGIMES[regime.key as RegimeKey].label,
        exposure: regime.exposure,
        since: ftdLabel,
        sessions: regime.sessions,
        distributionDays: regime.distributionDays,
        distributionWindow: regime.distributionWindow,
        distributionThreshold: regime.distributionThreshold,
        reasons: regime.reasons,
      },
      breadth: marketSnapshot.breadth,
      brief: marketSnapshot.brief,
      sectors: SECTORS,
      opportunities: sortRows(
        ROWS.filter((r) => r.verdict === 'early' || r.verdict === 'entry'),
        'early',
      ).slice(0, 8),
      // Snapshot rows carry no turnover, so only the % change and volume-surge rules apply here.
      gainers: ROWS.filter((r) => r.change > 0 && r.volX >= 1.3)
        .sort((a, b) => b.change - a.change || a.symbol.localeCompare(b.symbol))
        .slice(0, 10),
      losers: ROWS.filter((r) => r.change < 0)
        .sort((a, b) => a.change - b.change || a.symbol.localeCompare(b.symbol))
        .slice(0, 10),
      // The snapshot holds one session, so nothing to compare with.
      changes: null,
      news: NEWS.filter((n) => n.impact === 'Tác động cao')
        .concat(NEWS.filter((n) => n.impact !== 'Tác động cao'))
        .slice(0, 5),
      totalTickers: marketSnapshot.totalTickers,
    }
    return view(data)
  },

  async desk(q) {
    const items = filterRows(ROWS, q)
    return view<Page<StockRow>>({ items, total: items.length })
  },

  async radar(q) {
    const items = filterRows(ROWS, { ...q, minEarly: q.minEarly ?? 65, sort: q.sort ?? 'early' })
    return view<Page<StockRow>>({ items, total: items.length })
  },

  async sectorWaves() {
    return view<SectorWavesView>({ sectors: SECTORS, stocks: ROWS })
  },

  async stock(symbol, opts: SourceOptions = {}) {
    const raw = RAW_BY_SYMBOL.get(symbol.toUpperCase())
    if (!raw) return null
    const row = toRow(raw)
    const tier: Tier = opts.tier ?? 'free'
    // Plans live in plans.server.ts; the snapshot only marks them locked below Pro.
    const lockedPlan = PLAN_STAGES.includes(raw.stage as Stage) && !tierAtLeast(tier, 'pro')
    const data: StockView = {
      ...row,
      lead: raw.lead,
      guidance: raw.guidance,
      plan: lockedPlan ? { locked: true, upgrade: 'pro' } : null,
      analysts: raw.analysts.map((a, i) => ({ key: ANALYSTS[i].key, ...a })),
      details: raw.details,
      volume: raw.volume,
      company: (companySnapshot as Record<string, CompanyData>)[row.symbol] ?? null,
      flows: flowsFor(row.symbol, END),
      news: NEWS.filter((n) => n.symbols.includes(row.symbol)),
      peers: sortRows(
        ROWS.filter((r) => r.sectorId === row.sectorId && r.symbol !== row.symbol),
      ).slice(0, 6),
    }
    return view(data)
  },

  async bars(symbol, tf = '1D') {
    const row = ROWS.find((r) => r.symbol === symbol.toUpperCase())
    if (!row) return view<Bar[]>([], ['bars'])
    if (tf !== '1D') return view<Bar[]>([], ['bars'])
    return view(
      candlesFor({
        symbol: row.symbol,
        price: row.price,
        change: row.change,
        pivot: row.pivot,
        volX: row.volX,
        end: END,
      }),
    )
  },

  async news(q = {}) {
    const items = NEWS.filter(
      (n) =>
        (!q.symbol || n.symbols.includes(q.symbol)) &&
        (!q.sentiment || n.sentiment === q.sentiment),
    )
    return view<Page<NewsItem>>({ items, total: items.length })
  },

  async quotes(symbols) {
    return view(ROWS.filter((r) => symbols.includes(r.symbol)))
  },

  async symbolSearch(q, limit = 8) {
    const query = norm(q.trim())
    if (!query) return resolve(ROWS.slice(0, limit))
    const starts = ROWS.filter((r) => norm(r.symbol).startsWith(query))
    const rest = ROWS.filter(
      (r) => !starts.includes(r) && norm(`${r.symbol} ${r.name} ${r.sector}`).includes(query),
    )
    return resolve(starts.concat(rest).slice(0, limit))
  },
}

/** Synchronous accessors for client components that only need the fixture list (palette, landing). */
export const snapshotRows = ROWS
export const snapshotSectors = SECTORS
export const snapshotAsOf = asOfDdmm
export const stockSeed = (symbol: string) => hash(symbol)
