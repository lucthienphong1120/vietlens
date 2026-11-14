/**
 * Peer comparison logic shared by So sánh mã, the AI engine and agent outputs
 * (prototype §7.5.1: CMP_METRICS, bestOf, compareInsights, statementRows).
 */
import { VERDICTS } from '../../lib/domain'
import { translate, type Lang } from '../../lib/i18n'
import { fmtInt, fmtPct } from '../../lib/format'
import { fundamentalsFor } from '../../lib/market/fundamentals'
import type { Fundamentals, StockRow } from '../../lib/market/types'

/** Fixed colour slot per compared entity — the slot follows the symbol, never its rank. */
export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)']

export const CMP_PRESETS: { l: string; ts: string[] }[] = [
  { l: 'Thép', ts: ['HPG', 'HSG', 'NKG'] },
  { l: 'Chứng khoán', ts: ['SSI', 'VCI', 'HCM', 'VND'] },
  { l: 'Hóa chất', ts: ['DGC', 'DCM', 'DPM'] },
  { l: 'Công nghệ', ts: ['FPT', 'CMG'] },
]

type MetricKey =
  'revG' | 'epsG' | 'grossM' | 'netM' | 'roe' | 'roa' | 'pe' | 'pb' | 'de' | 'div' | 'mcap'
export interface CmpMetric {
  k: MetricKey
  l: string
  hint: string
  fmt: (v: number) => string
  /** 1 = higher is better, −1 = lower is better, 0 = not ranked. */
  better: 1 | -1 | 0
}
export const CMP_METRICS: CmpMetric[] = [
  {
    k: 'revG',
    l: 'Tăng trưởng doanh thu',
    hint: '4 quý so với 4 quý trước',
    fmt: (v) => fmtPct(v, 1),
    better: 1,
  },
  {
    k: 'epsG',
    l: 'Tăng trưởng LNST',
    hint: '4 quý so với 4 quý trước',
    fmt: (v) => fmtPct(v, 1),
    better: 1,
  },
  {
    k: 'grossM',
    l: 'Biên LN gộp',
    hint: 'quý gần nhất',
    fmt: (v) => v.toFixed(1) + '%',
    better: 1,
  },
  { k: 'netM', l: 'Biên LN ròng', hint: 'quý gần nhất', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'roe', l: 'ROE', hint: 'quý gần nhất', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'roa', l: 'ROA', hint: 'quý gần nhất', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'pe', l: 'P/E', hint: 'thấp hơn = rẻ hơn', fmt: (v) => v.toFixed(1), better: -1 },
  { k: 'pb', l: 'P/B', hint: 'thấp hơn = rẻ hơn', fmt: (v) => v.toFixed(2), better: -1 },
  {
    k: 'de',
    l: 'Nợ vay / VCSH',
    hint: 'thấp hơn = an toàn hơn',
    fmt: (v) => v.toFixed(2) + '×',
    better: -1,
  },
  {
    k: 'div',
    l: 'Tỷ suất cổ tức',
    hint: 'chưa có nguồn',
    fmt: (v) => v.toFixed(1) + '%',
    better: 1,
  },
  { k: 'mcap', l: 'Vốn hoá', hint: 'tỷ ₫', fmt: (v) => fmtInt(v), better: 0 },
]

export const metricValue = (f: Fundamentals, k: MetricKey): number | null => f[k]

/** Index of the leader for a ranked metric, or −1. */
export function bestOf(m: CmpMetric, fins: Fundamentals[]) {
  if (!m.better || fins.length < 2) return -1
  let bi = -1
  fins.forEach((f, i) => {
    const v = f[m.k]
    // A loss-maker's P/E (or a negative P/B) is not "cheapest".
    if (v == null || ((m.k === 'pe' || m.k === 'pb') && v <= 0)) return
    const cur = bi < 0 ? null : fins[bi][m.k]
    if (cur == null || (m.better > 0 ? v > cur : v < cur)) bi = i
  })
  return bi
}

export interface CompareInsights {
  fins: Fundamentals[]
  wins: number[]
  top: number
  mixed: boolean
  total: number
  lines: string[]
  verdict: string
}

/** Index of the best non-null value of `pick`, or −1 when nobody has one. */
function leader(vals: (number | null)[], dir: 1 | -1) {
  let bi = -1
  vals.forEach((v, i) => {
    if (v == null) return
    const cur = bi < 0 ? null : vals[bi]
    if (cur == null || (dir > 0 ? v > cur : v < cur)) bi = i
  })
  return bi
}

/**
 * Insight lines for So sánh mã from real fundamentals (`fins`, from getCompare). A metric
 * nobody reported is left out instead of read as 0.
 *
 * Legacy call `compareInsights(list, lang)` (AI engine, agents — workstream F) still reads
 * the synthetic fundamentals until those move to the Gateway.
 */
export function compareInsights(list: StockRow[], lang?: Lang): CompareInsights
export function compareInsights(
  list: StockRow[],
  fins: Fundamentals[],
  lang?: Lang,
): CompareInsights
export function compareInsights(
  list: StockRow[],
  finsOrLang?: Fundamentals[] | Lang,
  langArg: Lang = 'vi',
): CompareInsights {
  const fins = Array.isArray(finsOrLang) ? finsOrLang : list.map(fundamentalsFor)
  const lang = Array.isArray(finsOrLang) ? langArg : (finsOrLang ?? 'vi')
  const E = lang === 'en'
  const vl = (s: StockRow) => translate(lang, VERDICTS[s.verdict].label).toLowerCase()
  const g = leader(
    fins.map((f) => f.epsG),
    1,
  )
  const m = leader(
    fins.map((f) => f.netM),
    1,
  )
  const v = leader(
    fins.map((f) => (f.pe != null && f.pe > 0 ? f.pe : null)),
    -1,
  )
  const q = leader(
    fins.map((f) => f.roe),
    1,
  )
  const c = list.reduce((bi, s, i) => (s.convergence > list[bi].convergence ? i : bi), 0)
  const ranked = CMP_METRICS.filter((x) => x.better)
  const wins = list.map((_, i) => ranked.filter((mt) => bestOf(mt, fins) === i).length)
  // −1: no financial metric reported for anyone, so nobody "wins".
  const top = Math.max(...wins) > 0 ? wins.indexOf(Math.max(...wins)) : -1
  const mixed = new Set(list.map((s) => s.sectorId)).size > 1
  const n1 = (x: number | null) => (x ?? 0).toFixed(1)
  const lines: string[] = []
  if (g >= 0)
    lines.push(
      E
        ? `**Growth:** ${list[g].symbol} leads, 4-quarter net profit ${fmtPct(fins[g].epsG ?? 0, 1)} vs the prior 4 quarters.`
        : `**Tăng trưởng:** ${list[g].symbol} dẫn đầu, LNST 4 quý ${fmtPct(fins[g].epsG ?? 0, 1)} so với 4 quý trước.`,
    )
  if (q >= 0 || m >= 0) {
    const roe =
      q >= 0
        ? E
          ? `${list[q].symbol} has the highest ROE (${n1(fins[q].roe)}%)`
          : `${list[q].symbol} có ROE cao nhất (${n1(fins[q].roe)}%)`
        : ''
    const net =
      m >= 0
        ? E
          ? `${list[m].symbol} has the best net margin (${n1(fins[m].netM)}%)`
          : `${list[m].symbol} có biên LN ròng tốt nhất (${n1(fins[m].netM)}%)`
        : ''
    lines.push(
      `${E ? '**Earnings quality:**' : '**Chất lượng lợi nhuận:**'} ${[roe, net].filter(Boolean).join('; ')}.`,
    )
  }
  if (v >= 0)
    lines.push(
      E
        ? `**Valuation:** ${list[v].symbol} is cheapest on P/E (${n1(fins[v].pe)}× earnings).`
        : `**Định giá:** ${list[v].symbol} rẻ nhất theo P/E (${n1(fins[v].pe)} lần lợi nhuận).`,
    )
  lines.push(
    E
      ? `**Technicals & money flow:** ${list[c].symbol} has the highest convergence score (${list[c].convergence}/100 · ${vl(list[c])}).`
      : `**Kỹ thuật & dòng tiền:** ${list[c].symbol} có điểm hội tụ cao nhất (${list[c].convergence}/100 · ${vl(list[c])}).`,
  )
  return {
    fins,
    wins,
    top,
    mixed,
    total: ranked.length,
    lines,
    verdict:
      top < 0
        ? E
          ? `Not enough financial data to rank them yet. Action follows the Analysis desk: ${list
              .map((s) => `${s.symbol} ${vl(s)}`)
              .join(' · ')}.`
          : `Chưa đủ số liệu tài chính để xếp hạng. Quyết định hành động theo Bàn phân tích: ${list
              .map((s) => `${s.symbol} ${vl(s)}`)
              .join(' · ')}.`
        : E
          ? `${list[top].symbol} wins ${wins[top]}/${ranked.length} financial criteria. Action still follows the Analysis desk: ${list
              .map((s) => `${s.symbol} ${vl(s)}`)
              .join(' · ')}.`
          : `${list[top].symbol} thắng ${wins[top]}/${ranked.length} tiêu chí tài chính. Quyết định hành động vẫn theo Bàn phân tích: ${list
              .map((s) => `${s.symbol} ${vl(s)}`)
              .join(' · ')}.`,
  }
}

const quarterKey = (label: string) => {
  const m = /^Q([1-4])\/(\d{2})$/.exec(label)
  return m ? +m[2] * 4 + +m[1] : Number.MAX_SAFE_INTEGER
}

/**
 * One quarter axis for several symbols that report different quarters: the union of
 * their labels in time order, each series mapped by label (null where not reported).
 */
export function alignQuarters(
  fins: Fundamentals[],
  pick: (f: Fundamentals) => (number | null)[],
): { labels: string[]; series: (number | null)[][] } {
  const labels = [...new Set(fins.flatMap((f) => f.quarters))].sort(
    (a, b) => quarterKey(a) - quarterKey(b),
  )
  const series = fins.map((f) => {
    const vals = pick(f)
    const by = new Map(f.quarters.map((q, i) => [q, vals[i] ?? null]))
    return labels.map((q) => by.get(q) ?? null)
  })
  return { labels, series }
}

export type StatementKind = 'is' | 'bs' | 'cf'
export interface StatementRow {
  l: string
  v: number | null
  yoy?: number | null
  strong?: boolean
  unit?: 'vnd' | 'x' | 'pct'
}

const div = (a: number | null, b: number | null) => (a == null || b == null || !b ? null : a / b)
const last = <T>(xs: T[]) => (xs.length ? xs[xs.length - 1] : null)

/** Reported line items: latest quarter (KQKD) / balance sheet (CĐKT) / 4-quarter cash flow (LCTT). */
export function statementRows(f: Fundamentals, kind: StatementKind): StatementRow[] {
  if (kind === 'is') {
    const rev = last(f.revenue) ?? null
    const np = last(f.profit) ?? null
    const gross = rev == null || f.grossM == null ? null : (rev * f.grossM) / 100
    return [
      { l: 'Doanh thu thuần', v: rev, yoy: f.revYoY, strong: true },
      { l: 'Lợi nhuận gộp', v: gross },
      { l: 'Lợi nhuận sau thuế', v: np, yoy: f.profYoY, strong: true },
      { l: 'LNST 4 quý', v: f.profTTM },
      { l: 'EPS 4 quý (₫)', v: f.eps, unit: 'vnd' },
    ]
  }
  if (kind === 'bs') {
    const eqA = div(f.equity, f.assets)
    return [
      { l: 'Tổng tài sản', v: f.assets, strong: true },
      { l: 'Tiền & tương đương tiền', v: f.cash },
      { l: 'Nợ vay', v: f.debt },
      { l: 'Vốn chủ sở hữu', v: f.equity, strong: true },
      { l: 'Nợ vay / VCSH', v: f.de, unit: 'x' },
      { l: 'VCSH / Tổng tài sản', v: eqA == null ? null : eqA * 100, unit: 'pct' },
    ]
  }
  return [
    { l: 'LNST 4 quý', v: f.profTTM },
    { l: 'Dòng tiền HĐKD', v: f.cfo, strong: true },
    { l: 'Chi đầu tư TSCĐ (capex)', v: f.capex },
    { l: 'Dòng tiền tự do', v: f.fcf, strong: true },
    { l: 'Dòng tiền HĐKD / LNST', v: div(f.cfo, f.profTTM), unit: 'x' },
  ]
}

export const fmtCell = (row: StatementRow) =>
  row.v == null
    ? '—'
    : row.unit === 'x'
      ? row.v.toFixed(2) + '×'
      : row.unit === 'pct'
        ? row.v.toFixed(1) + '%'
        : fmtInt(row.v)

/**
 * Median P/E of a sector's symbols over the synthetic fundamentals — AI engine only
 * (workstream F). So sánh mã takes real sector medians from getCompare.
 */
export function sectorMedianPE(rows: StockRow[], sectorId: string) {
  const pes = rows
    .filter((r) => r.sectorId === sectorId)
    .map((r) => fundamentalsFor(r).pe)
    .sort((a, b) => a - b)
  if (!pes.length) return 0
  const mid = Math.floor(pes.length / 2)
  return +(pes.length % 2 ? pes[mid] : (pes[mid - 1] + pes[mid]) / 2).toFixed(1)
}
