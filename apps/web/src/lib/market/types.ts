/**
 * View models returned by MarketSource. These mirror packages/contracts (canonical
 * JSON Schema); when codegen lands (`task gen`) these become generated types.
 */
import type {
  AnalystKey,
  Freshness,
  PhaseKey,
  RegimeKey,
  SentimentKey,
  VerdictKey,
} from '../domain'

export interface Meta {
  freshness: Freshness
  /** ISO date (yyyy-mm-dd) or datetime of the newest data point. */
  asOf: string
  source: string
  /** Blocks that failed to load; the page renders ErrorState for them (09 §2.3). */
  missing: string[]
}
export interface View<T> {
  data: T
  meta: Meta
}
/** Server never sends real numbers for a locked block (03 §5.3). */
export interface LockedBlock {
  locked: true
  upgrade: 'pro' | 'max'
}
export const isLocked = (v: unknown): v is LockedBlock =>
  typeof v === 'object' && v !== null && (v as LockedBlock).locked === true

export interface IndexQuote {
  id: string
  value: number
  change: number
  points: number
  traded: string
  spark: number[]
}
export interface SeriesPoint {
  /** dd/mm */
  d: string
  v: number
}
export interface Bar {
  d: string
  y: number
  m: number
  o: number
  h: number
  l: number
  c: number
  v: number
  /** Intraday (1m) bars only: unix seconds UTC. */
  ts?: number
}

export interface RegimeView {
  key: RegimeKey
  label: string
  exposure: number
  since: string
  sessions: number
  distributionDays: number
  distributionWindow: number
  distributionThreshold: number
  reasons: { k: string; v: string; text: string }[]
  /** Set when the tier may not see the exposure (Free); `exposure` is then 0, not a real value. */
  exposureLock?: LockedBlock
}
export interface Breadth {
  adv: number
  dec: number
  unch: number
  ceil: number
  floor: number
  aboveMA50: number
  newHigh: number
  newLow: number
}

export interface SectorWave {
  id: string
  name: string
  short: string
  phase: PhaseKey
  rs: number
  mom: number
  score: number
  delta: number
  share: number
  index: number
  indexChange: number
  foreignNet: number
  propNet: number
  /** [rs, mom] points, index 0 = current week, up to 12 weeks back. */
  tail: [number, number][]
  /** Oldest → newest phase per week. */
  history: PhaseKey[]
  spark: number[]
  /** Set when the tier may not see sector flows (Free); foreignNet/propNet are then 0. */
  flowLock?: LockedBlock
}

export interface StockRow {
  symbol: string
  name: string
  exchange: string
  sector: string
  sectorId: string
  phase: PhaseKey
  price: number
  change: number
  stage: string
  verdict: VerdictKey
  convergence: number
  early: number
  vn30: boolean
  volX: number
  /** % distance from pivot (null when no base). */
  pivotDist: number | null
  pivot: number | null
  rs: [number, number]
  scores: number[]
  /** Indexes into `scores` whose analyst had no data; their 0 is a placeholder (render —). */
  missingScores?: number[]
}

export interface TradePlan {
  zoneLo: number
  zoneHi: number
  stop: number
  stopPct: number
  t1: number
  t1Pct: number
  t2: number
  t2Pct: number
  rr: number
  /** % of capital; null when the plan gives no size ('—'). */
  size: number | null
}
export interface AnalystView {
  key: AnalystKey
  title: string
  role: string
  score: number
  /** The analyst had no data: `score` is not a score. */
  noScore?: boolean
  summary: string
  points: string[]
}
export interface DetailBlock {
  title: string
  eyebrow: string
  metrics: { label: string; value: string }[]
  paragraphs: string[]
  points: string[]
}
export interface CompanyData {
  /** null/absent: no profile row (mkt.company_profile). */
  profile?: CompanyProfile | null
  financials: {
    quarters: string[]
    /** tỷ ₫; null where the quarter was not reported. */
    revenue: (number | null)[]
    profit: (number | null)[]
    ratios: { k: string; v: string; note: string; tone?: number }[]
  }
  holders: { name: string; type: string; pct: number; chg: number }[]
  actions: { date: string; type: string; detail: string; status: string }[]
}
export interface FlowDay {
  d: string
  foreign: number
  prop: number
}
export interface StockView extends StockRow {
  lead: { title: string; points: string[]; conflict: string }
  guidance: string
  /** null = stage without a plan (10 §9); LockedBlock = Free tier. */
  plan: TradePlan | null | LockedBlock
  analysts: AnalystView[]
  details: DetailBlock[]
  volume: string
  company: CompanyData | null
  flows: FlowDay[]
  news: NewsItem[]
  peers: StockRow[]
  /** Same-sector peers the tier may not see (Free: non-VN30), counted by the Gateway. */
  peersLocked?: number
}

export interface NewsItem {
  slug: string
  title: string
  summary: string
  sentiment: SentimentKey
  category: string
  impact: string
  time: string
  source: string
  symbols: string[]
}

/** One symbol the newest scored session changed; `from` null = a breakout on the same conclusion. */
export interface ChangeRow {
  symbol: string
  name: string
  exchange: string
  price: number
  change: number
  stage: string
  from: VerdictKey | null
  to: VerdictKey
  breakout: 'confirmed' | 'unconfirmed' | null
}
/** `d` is yyyy-mm-dd; rows arrive improved first, then breakouts alone, then worsened. */
export interface SessionChanges {
  d: string
  rows: ChangeRow[]
}

export interface OverviewView {
  indices: IndexQuote[]
  vnindex: SeriesPoint[]
  /** Index into `vnindex` of the follow-through day, or -1. */
  ftdIndex: number
  regime: RegimeView
  breadth: Breadth
  brief: string[]
  sectors: SectorWave[]
  opportunities: StockRow[]
  /** Top 10 up with a volume surge (volX ≥ 1.3, traded ≥ 1 tỷ ₫), % change desc. */
  gainers: StockRow[]
  /** Top 10 down (traded ≥ 1 tỷ ₫), % change asc. */
  losers: StockRow[]
  /** null when the block is in `meta.missing`. */
  changes: SessionChanges | null
  news: NewsItem[]
  totalTickers: number
}

export interface DeskQuery {
  q?: string
  sector?: string
  stage?: string
  verdict?: string
  minEarly?: number
  sort?: 'conv' | 'early' | 'change' | 'symbol' | 'pivot' | 'volume' | 'rs'
}
export interface Page<T> {
  items: T[]
  total: number
}
export interface SectorWavesView {
  sectors: SectorWave[]
  stocks: StockRow[]
}

/* ---- Market pages on the Gateway (workstream D, docs/13-mvp-plan.md §4) ---- */
export interface RegimeDay {
  /** dd/mm */
  d: string
  key: RegimeKey
}
export interface RegimeScreenView {
  regime: RegimeView
  /** Daily regime history, Max only. */
  history: RegimeDay[] | LockedBlock
  vnindex: SeriesPoint[]
  ftdIndex: number
}
export interface SectorWavesScreen extends SectorWavesView {
  /** ICB level of `sectors` (capped by tier). */
  level: 1 | 2 | 3
  maxLevel: 1 | 2 | 3
}
export interface MacroSeriesView {
  code: string
  name: string
  unit: string
  freq: string
  source: string
  /** dd/mm, oldest first. */
  points: SeriesPoint[]
}
export interface MacroLink {
  k: string
  /** sector id → −2…+2 */
  v: Record<string, number>
}
export interface MacroView {
  series: MacroSeriesView[]
  /** Macro → sector sensitivity matrix, Max only. */
  sectorLinks: MacroLink[] | LockedBlock
}
export interface NewsArticle extends NewsItem {
  publishedAt: string
  url: string
}
export interface NewsPageView extends Page<NewsArticle> {
  page: number
  limit: number
}
export interface NewsFilter {
  symbol?: string
  sentiment?: SentimentKey
  /** Max only; the Gateway ignores it below Max. */
  impact?: 'high' | 'medium' | 'low'
  page?: number
}

/* ---- WS-E analysis pages (gateway /internal/v1/{desk,radar,screener,search,quotes,compare}) ---- */
export interface CompanyProfile {
  overview: string
  website: string
  /** dd/mm/yyyy, '' when unknown */
  established: string
  employees: number
}
/** What Free sees of a non-VN30 row it has not opened today: no scores. */
export interface TeaserRow {
  symbol: string
  name: string
  exchange: string
  sector: string
  price: number
  change: number
}
export interface DeskPage {
  items: StockRow[]
  teaser: TeaserRow[]
  lockedRest: number
  /** Rows matching the filter. */
  total: number
  page: number
  pages: number
  pageSize: number
  universe: number
  /** Free views left today; -1 = unlimited. */
  remaining: number
  sectors: { id: string; name: string }[]
}
export interface FreeQuota {
  limit: number
  remaining: number
}
export interface ScreenRow extends StockRow {
  pe: number | null
  roe: number | null
  epsG: number | null
  /** tỷ ₫, latest sector week */
  sectorForeignNet: number | null
}
export interface ScreenResult {
  funnel: { k: string; n: number }[]
  items: ScreenRow[]
  lockedRest: number
  total: number
  universe: number
  /** Criteria the tier may not use (not applied), e.g. 'flow' below Max. */
  locked: string[]
}
export interface SymbolHit {
  symbol: string
  name: string
  exchange: string
  sector: string
  vn30: boolean
}
export interface QuoteRow extends SymbolHit {
  /** thousand đồng */
  price: number
  change: number
  ref: number
  volume: number
  ts: string
  source: 'eod' | 'rt'
}
export interface QuotesResult {
  items: QuoteRow[]
  /** Not a listed symbol. */
  unknown: string[]
  /** Listed, but no bar or snapshot yet. */
  noData: string[]
}
/** Real fundamentals (tỷ ₫, %); null where the data was not reported. */
export interface Fundamentals {
  quarters: string[]
  revenue: (number | null)[]
  profit: (number | null)[]
  revTTM: number | null
  profTTM: number | null
  /** Bank / broker: no gross-profit line. */
  fin: boolean
  pe: number | null
  pb: number | null
  roe: number | null
  roa: number | null
  de: number | null
  netM: number | null
  netMPrev: number | null
  grossM: number | null
  mcap: number | null
  equity: number | null
  debt: number | null
  assets: number | null
  cash: number | null
  cfo: number | null
  capex: number | null
  fcf: number | null
  revG: number | null
  epsG: number | null
  revYoY: number | null
  profYoY: number | null
  div: number | null
  eps: number | null
}
export interface SectorMedian {
  pe: number | null
  pb: number | null
  roe: number | null
}
export interface ComparePage {
  items: { row: StockRow; fin: Fundamentals }[]
  /** compare.max of the tier */
  limit: number
  unknown: string[]
  medians: Record<string, SectorMedian>
}
