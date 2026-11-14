/**
 * Canonical domain labels shared by every screen (docs/10-analytics-methodology.md §1).
 * Code compares `key`s; UI only renders `label`. Colours are CSS variables so both
 * themes work; charts that need concrete hex values resolve them via lib/theme.ts.
 */

/* ---- Sector phase (RRG quadrant) ---- */
export type PhaseKey = 'improving' | 'leading' | 'weakening' | 'lagging'
export type PhaseLabel = 'Khởi sóng' | 'Sóng mạnh' | 'Cuối sóng' | 'Ngoài sóng'
export interface PhaseMeta {
  key: PhaseKey
  label: PhaseLabel
  code: string
  en: string
  color: string
  token: ThemeToken
  abbr: string
}
export const PHASES: Record<PhaseKey, PhaseMeta> = {
  improving: {
    key: 'improving',
    label: 'Khởi sóng',
    code: 'KHỞI SÓNG',
    en: 'Improving',
    color: 'var(--gold)',
    token: 'gold',
    abbr: 'K',
  },
  leading: {
    key: 'leading',
    label: 'Sóng mạnh',
    code: 'SÓNG MẠNH',
    en: 'Leading',
    color: 'var(--lime)',
    token: 'lime',
    abbr: 'M',
  },
  weakening: {
    key: 'weakening',
    label: 'Cuối sóng',
    code: 'CUỐI SÓNG',
    en: 'Weakening',
    color: 'var(--sky)',
    token: 'sky',
    abbr: 'C',
  },
  lagging: {
    key: 'lagging',
    label: 'Ngoài sóng',
    code: 'NGOÀI SÓNG',
    en: 'Lagging',
    color: 'var(--coral)',
    token: 'coral',
    abbr: 'N',
  },
}
export const PHASE_ORDER: PhaseKey[] = ['improving', 'leading', 'weakening', 'lagging']
const PHASE_BY_LABEL = Object.fromEntries(
  Object.values(PHASES).map((p) => [p.label, p.key]),
) as Record<string, PhaseKey>
export function phaseKey(label: string): PhaseKey {
  return PHASE_BY_LABEL[label] ?? 'lagging'
}
/** Quadrant rule (§1). Hysteresis (±0.5) belongs to the analytics pipeline, not the UI. */
export function phaseOf(rsRatio: number, rsMomentum: number): PhaseKey {
  if (rsRatio >= 100) return rsMomentum >= 100 ? 'leading' : 'weakening'
  return rsMomentum >= 100 ? 'improving' : 'lagging'
}

/* ---- Verdict ---- */
export type VerdictKey = 'early' | 'entry' | 'pullback' | 'watch' | 'out'
export interface VerdictMeta {
  key: VerdictKey
  label: string
  color: string
  rank: number
}
export const VERDICTS: Record<VerdictKey, VerdictMeta> = {
  early: { key: 'early', label: 'Mua sớm', color: 'var(--lime)', rank: 5 },
  entry: { key: 'entry', label: 'Chờ điểm mua', color: 'var(--mint)', rank: 4 },
  pullback: { key: 'pullback', label: 'Chờ nhịp chỉnh', color: 'var(--gold)', rank: 3 },
  watch: { key: 'watch', label: 'Quan sát', color: 'var(--sky)', rank: 2 },
  out: { key: 'out', label: 'Đứng ngoài', color: 'var(--coral)', rank: 1 },
}
export const VERDICT_ORDER: VerdictKey[] = ['early', 'entry', 'pullback', 'watch', 'out']
const VERDICT_BY_LABEL = Object.fromEntries(
  Object.values(VERDICTS).map((v) => [v.label, v.key]),
) as Record<string, VerdictKey>
export function verdictKey(label: string): VerdictKey {
  return VERDICT_BY_LABEL[label] ?? 'watch'
}

/* ---- Price stage ---- */
export const STAGES = [
  'Khởi sóng sớm',
  'Sát điểm mua',
  'Vừa breakout',
  'Đã chạy xa',
  'Đi ngang',
  'Suy yếu',
  'Xu hướng giảm',
] as const
export type Stage = (typeof STAGES)[number]
export const STAGE_COLOR: Record<Stage, string> = {
  'Khởi sóng sớm': 'var(--gold)',
  'Sát điểm mua': 'var(--mint)',
  'Vừa breakout': 'var(--lime)',
  'Đã chạy xa': 'var(--sky)',
  'Đi ngang': 'var(--muted-foreground)',
  'Suy yếu': 'var(--coral)',
  'Xu hướng giảm': 'var(--coral)',
}
/** Stages that carry a trade plan (docs/10 §9). Others render "Chưa có kế hoạch". */
export const PLAN_STAGES: readonly Stage[] = [
  'Khởi sóng sớm',
  'Sát điểm mua',
  'Vừa breakout',
  'Đã chạy xa',
]
export function stageColor(stage: string) {
  return STAGE_COLOR[stage as Stage] ?? 'var(--muted-foreground)'
}

/* ---- Market regime ---- */
export type RegimeKey = 'confirmed_uptrend' | 'uptrend_pressure' | 'correction' | 'downtrend'
export const REGIMES: Record<RegimeKey, { label: string; color: string }> = {
  confirmed_uptrend: { label: 'Uptrend xác nhận', color: 'var(--lime)' },
  uptrend_pressure: { label: 'Uptrend chịu áp lực', color: 'var(--gold)' },
  correction: { label: 'Điều chỉnh', color: 'var(--sky)' },
  downtrend: { label: 'Downtrend', color: 'var(--coral)' },
}

/* ---- Six analysts ---- */
export type AnalystKey = 'tech' | 'fund' | 'flow' | 'macro' | 'news' | 'risk'
export const ANALYSTS: { key: AnalystKey; name: string; role: string; desc: string }[] = [
  {
    key: 'tech',
    name: 'Kỹ thuật',
    role: 'Nhà phân tích Kỹ thuật',
    desc: 'Đọc cấu trúc nền giá, điểm pivot, khối lượng và sức mạnh tương đối (RS).',
  },
  {
    key: 'fund',
    name: 'Cơ bản & Định giá',
    role: 'Nhà phân tích Cơ bản & Định giá',
    desc: 'Chất lượng tăng trưởng lợi nhuận, ROE và mức định giá so với ngành.',
  },
  {
    key: 'flow',
    name: 'Dòng tiền',
    role: 'Nhà phân tích Dòng tiền',
    desc: 'Khối ngoại, tự doanh, lệnh lớn và tỷ trọng giá trị giao dịch.',
  },
  {
    key: 'macro',
    name: 'Vĩ mô & Ngành',
    role: 'Nhà phân tích Vĩ mô & Ngành',
    desc: 'Pha sóng ngành trên RRG, lãi suất, tỷ giá và chính sách.',
  },
  {
    key: 'news',
    name: 'Tin tức',
    role: 'Nhà phân tích Tin tức',
    desc: 'Cảm xúc và mức tác động của tin, sự kiện doanh nghiệp, giao dịch nội bộ.',
  },
  {
    key: 'risk',
    name: 'Rủi ro',
    role: 'Nhà phân tích Rủi ro',
    desc: 'Biến động, beta, khoảng cách dừng lỗ và rủi ro sự kiện.',
  },
]
/** Score buckets used in sentences like "6 tích cực, 0 trung lập, 0 tiêu cực" (§1). */
export function scoreBucket(score: number): 'pos' | 'neu' | 'neg' {
  return score >= 60 ? 'pos' : score >= 45 ? 'neu' : 'neg'
}

/* ---- News sentiment ---- */
export type SentimentKey = 'pos' | 'neu' | 'neg'
export const SENTIMENTS: Record<SentimentKey, { label: string; color: string; sign: string }> = {
  pos: { label: 'Tích cực', color: 'var(--lime)', sign: '+' },
  neu: { label: 'Trung lập', color: 'var(--sky)', sign: '±' },
  neg: { label: 'Tiêu cực', color: 'var(--coral)', sign: '−' },
}
export function sentimentKey(label: string): SentimentKey {
  return label === 'Tích cực' ? 'pos' : label === 'Tiêu cực' ? 'neg' : 'neu'
}

/* ---- Plans / tiers (docs/01-product-spec.md §4 is the source of truth) ---- */
export type Tier = 'free' | 'pro' | 'max'
export const TIER_ORDER: Tier[] = ['free', 'pro', 'max']
export interface TierMeta {
  name: string
  quote: string
  radar: string
  alerts: number
  channels: string[]
  /** RRG tail lengths (weeks) the tier may select. */
  tails: number[]
  /** RRG ICB level ceiling. */
  icbLevel: 1 | 2 | 3
  /** D1: intraday candles are Max-only (1 phút). Pro gets 10 năm EOD. */
  intraday: string
  chartYears: number
  watchlistMax: number
  deskFull: boolean
  tradePlan: boolean
}
export const TIERS: Record<Tier, TierMeta> = {
  free: {
    name: 'Free',
    quote: 'Trễ 15 phút',
    radar: 'Top 10 · cập nhật cuối ngày',
    alerts: 3,
    channels: ['Email'],
    tails: [0],
    icbLevel: 1,
    intraday: '—',
    chartYears: 1,
    watchlistMax: 12,
    deskFull: false,
    tradePlan: false,
  },
  pro: {
    name: 'Pro',
    quote: 'Realtime',
    radar: 'Toàn bộ · mỗi 15 phút',
    alerts: 30,
    channels: ['Email', 'Telegram', 'Push'],
    tails: [0, 4],
    icbLevel: 2,
    intraday: '—',
    chartYears: 10,
    watchlistMax: Infinity,
    deskFull: true,
    tradePlan: true,
  },
  max: {
    name: 'Max',
    quote: 'Realtime',
    radar: 'Toàn bộ · mỗi 60 giây',
    alerts: 200,
    channels: ['Email', 'Telegram', 'Push', 'Zalo', 'Webhook'],
    tails: [0, 4, 12],
    icbLevel: 3,
    intraday: '1 phút',
    chartYears: 10,
    watchlistMax: Infinity,
    deskFull: true,
    tradePlan: true,
  },
}
export const ALL_CHANNELS = ['Email', 'Telegram', 'Push', 'Zalo', 'Webhook']
/** Free may open the analysis of this many non-VN30 symbols per day (01 §4.2). */
export const FREE_DAILY_NON_VN30 = 5
export function tierAtLeast(tier: Tier, need: Tier) {
  return TIER_ORDER.indexOf(tier) >= TIER_ORDER.indexOf(need)
}

/* ---- Data freshness & trading session (09 §2.2) ---- */
export type Freshness = 'realtime' | 'delayed' | 'delayed15' | 'closed' | 'down'
export const FRESHNESS: Record<Freshness, { sym: string; color: string }> = {
  realtime: { sym: '●', color: 'var(--lime)' },
  delayed: { sym: '◐', color: 'var(--gold)' },
  delayed15: { sym: '◐', color: 'var(--gold)' },
  closed: { sym: '○', color: 'var(--subtle)' },
  down: { sym: '✕', color: 'var(--coral)' },
}
export function freshnessLabel(
  state: Freshness,
  opts: { delayMin?: number; closedAt?: string; en?: boolean } = {},
) {
  switch (state) {
    case 'realtime':
      return 'Realtime'
    case 'delayed':
      return opts.en ? `${opts.delayMin ?? 2}-min delay` : `Trễ ${opts.delayMin ?? 2} phút`
    case 'delayed15':
      return opts.en ? '15-min delay' : 'Trễ 15 phút'
    case 'closed':
      return (
        opts.en ? `Closing data ${opts.closedAt ?? ''}` : `Dữ liệu đóng cửa ${opts.closedAt ?? ''}`
      ).trim()
    case 'down':
      return 'Nguồn đang bảo trì'
  }
}
/** Free inside a session always sees delayed15 even if the source is realtime (09 §2.2). */
export function effectiveFreshness(source: Freshness, tier: Tier): Freshness {
  return source === 'realtime' && tier === 'free' ? 'delayed15' : source
}

export type SessionKey = 'pre' | 'morning' | 'lunch' | 'afternoon' | 'atc' | 'closed'
export const SESSIONS: Record<SessionKey, { label: string; color: string; live: boolean }> = {
  pre: { label: 'Chưa mở cửa', color: 'var(--subtle)', live: false },
  morning: { label: 'Đang giao dịch · Phiên sáng', color: 'var(--foreground)', live: true },
  lunch: { label: 'Nghỉ trưa', color: 'var(--gold)', live: false },
  afternoon: { label: 'Đang giao dịch · Phiên chiều', color: 'var(--foreground)', live: true },
  atc: { label: 'ATC', color: 'var(--gold)', live: true },
  closed: { label: 'Đã đóng cửa', color: 'var(--subtle)', live: false },
}
/**
 * HOSE schedule in Vietnam time (UTC+7). Holidays come from `trading_calendar`
 * on the server; the client only knows weekends.
 */
export function sessionAt(date: Date): SessionKey {
  const vn = new Date(date.getTime() + (date.getTimezoneOffset() + 420) * 60000)
  const dow = vn.getDay()
  if (dow === 0 || dow === 6) return 'closed'
  const m = vn.getHours() * 60 + vn.getMinutes()
  if (m < 9 * 60) return 'pre'
  if (m < 11 * 60 + 30) return 'morning'
  if (m < 13 * 60) return 'lunch'
  if (m < 14 * 60 + 30) return 'afternoon'
  if (m < 14 * 60 + 45) return 'atc'
  return 'closed'
}

/* ---- Theme tokens readable by canvas/SVG code ---- */
export type ThemeToken =
  | 'background'
  | 'sidebar'
  | 'panel'
  | 'panel-2'
  | 'accent'
  | 'foreground'
  | 'muted-foreground'
  | 'subtle'
  | 'line'
  | 'lime'
  | 'lime-soft'
  | 'coral'
  | 'gold'
  | 'mint'
  | 'sky'
