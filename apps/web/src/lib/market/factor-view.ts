/**
 * Client-safe, pure helpers for the Factor Lab and signal-performance pages: view
 * types and the unit conversions the pages need. No Gateway calls here (see ./factors.server).
 */
import type { components } from '@horsemoon/contracts/gateway'
import { z } from 'zod'

type S = components['schemas']
export type FactorRow = S['FactorItem']
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
/** EnsembleView without the free-form cycle JSON (choice/book), keeping the feedback count. */
export interface EnsembleV {
  d: string | null
  members: S['EnsembleMember'][]
  market: S['MarketInfo'] | null
  cycle: {
    d: string
    status: string
    regimeState: string | null
    exposurePct: number | null
    startedAt: string
    finishedAt: string | null
    feedbackFlags: number
  } | null
}

/** Percent for return/drawdown, raw for sharpe and information ratio; null = not reported. */
export interface Headline {
  totalReturn: number | null
  annualReturn: number | null
  sharpe: number | null
  maxDrawdown: number | null
  informationRatio: number | null
}
export interface BacktestRow {
  id?: number
  kind: 'walk_forward' | 'holdout'
  useRegime: boolean
  windowStart?: string
  windowEnd?: string
  portfolio: Headline
  equalWeight: Headline
  vnindex: Headline
}
export type VerdictPerfV = S['VerdictPerformance']
export interface NavView {
  labels: string[]
  nav: number[]
  ew: number[]
  bench: number[]
}
export interface IcView {
  labels: string[]
  rolling: (number | null)[]
  halves: { label: string; v: number }[]
}
export interface PaperV {
  backtestId: number | null
  useRegime: boolean
  view: NavView
}
export interface JobV {
  id: number
  status: 'queued' | 'running' | 'ok' | 'failed'
  params: { [k: string]: Json }
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  error: string | null
  report: string | null
}

/** dd/mm/yyyy, or null for the flagged-missing zero date (0001-…) and an empty string. */
export function asOfDay(iso: string): string | null {
  if (!iso || iso.startsWith('0001-')) return null
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
}

const MAX_POINTS = 300

/** Indices of at most MAX_POINTS evenly spaced points that always include the last one. */
function thinIndex(n: number): number[] {
  const step = Math.max(1, Math.ceil(n / (MAX_POINTS - 1)))
  const idx: number[] = []
  for (let i = 0; i < n; i += step) idx.push(i)
  if (n && idx[idx.length - 1] !== n - 1) idx.push(n - 1)
  return idx
}
const ddmmyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`

/** Rebase to 100 at the first non-null value, then forward-fill nulls (100 before it). */
function rebase(s: (number | null)[]): number[] {
  const base = s.find((v): v is number => v != null && v !== 0)
  let last = 100
  return s.map((v) => {
    if (v != null && base) last = (v * 100) / base
    return last
  })
}

export function navView(
  d: string[],
  nav: (number | null)[],
  ew: (number | null)[],
  bench: (number | null)[],
): NavView {
  const idx = thinIndex(d.length)
  const pick = <T>(a: T[]) => idx.map((i) => a[i])
  return {
    labels: pick(d.map(ddmmyy)),
    nav: pick(rebase(nav)),
    ew: pick(rebase(ew)),
    bench: pick(rebase(bench)),
  }
}

const IC_WINDOW = 60

/** 60-session rolling mean of RankIC and the mean per half-year (nulls skipped). */
export function icView(d: string[], rankIc: (number | null)[]): IcView {
  const rolling: (number | null)[] = []
  let sum = 0
  let cnt = 0
  rankIc.forEach((v, i) => {
    if (v != null) {
      sum += v
      cnt++
    }
    const out = rankIc[i - IC_WINDOW]
    if (out != null) {
      sum -= out
      cnt--
    }
    rolling.push(cnt ? sum / cnt : null)
  })
  const acc = new Map<string, { s: number; n: number }>()
  d.forEach((day, i) => {
    const v = rankIc[i]
    if (v == null) return
    const label = `${day.slice(0, 4)}-H${+day.slice(5, 7) <= 6 ? 1 : 2}`
    const a = acc.get(label) ?? { s: 0, n: 0 }
    a.s += v
    a.n++
    acc.set(label, a)
  })
  const idx = thinIndex(d.length)
  return {
    labels: idx.map((i) => ddmmyy(d[i])),
    rolling: idx.map((i) => rolling[i]),
    halves: [...acc].map(([label, a]) => ({ label, v: a.s / a.n })),
  }
}

/** Chart input: drops the points whose value is null, keeping labels aligned. */
export function dropNulls(labels: string[], values: (number | null)[]) {
  const keep = values.flatMap((v, i) => (v == null ? [] : [i]))
  return { labels: keep.map((i) => labels[i]), values: keep.map((i) => values[i] as number) }
}

const field = (o: Record<string, unknown>, snake: string, camel: string) => {
  const v = o[snake] ?? o[camel]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
const pct = (v: number | null) => (v == null ? null : v * 100)

/** Writer snake_case (pf_runner) or public camelCase decimals → Headline. */
export function headline(m: Record<string, unknown>): Headline {
  return {
    totalReturn: pct(field(m, 'total_return', 'totalReturn')),
    annualReturn: pct(field(m, 'annual_return', 'annualReturn')),
    sharpe: field(m, 'sharpe', 'sharpe'),
    maxDrawdown: pct(field(m, 'max_drawdown', 'maxDrawdown')),
    informationRatio: field(m, 'information_ratio', 'informationRatio'),
  }
}

/** trails = there are hold-out rows and every portfolio total is below VNINDEX's. */
export function holdoutVerdict<R extends Pick<BacktestRow, 'kind' | 'portfolio' | 'vnindex'>>(
  rows: R[],
): { trails: boolean; rows: R[] } {
  const hold = rows.filter((r) => r.kind === 'holdout')
  const trails =
    hold.length > 0 &&
    hold.every((r) => {
      const p = r.portfolio.totalReturn
      const v = r.vnindex.totalReturn
      return p != null && v != null && p < v
    })
  return { trails, rows }
}

/** Active (or all) factors sorted by |rankIcir| at the horizon; missing values last. */
export function sortFactors(
  rows: FactorRow[],
  horizon: 5 | 10 | 20,
  filter: 'active' | 'all',
): FactorRow[] {
  const key = (r: FactorRow) => {
    const v = r.metrics.find((m) => m.horizon === horizon)?.rankIcir
    return v == null ? null : Math.abs(v)
  }
  return rows
    .filter((r) => filter === 'all' || r.status === 'active')
    .map((r) => ({ r, k: key(r) }))
    .sort((a, b) => (a.k == null ? 1 : 0) - (b.k == null ? 1 : 0) || (b.k ?? 0) - (a.k ?? 0))
    .map((x) => x.r)
}

/** Same ranges as the Gateway's jobparams.go; every field is optional. */
export const jobParamsSchema = z.object({
  start: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((s) => s >= '2017-01-01')
    .optional(),
  max_factors: z.number().int().min(1).max(30).optional(),
  suitability_sessions: z.number().int().min(20).max(500).optional(),
  max_adv: z.number().gt(0).max(0.2).optional(),
})
export type JobParams = z.infer<typeof jobParamsSchema>

export type JobField = 'start' | 'max_factors' | 'suitability_sessions' | 'max_adv'
export type JobDraft = Record<JobField, string>
export type ParsedDraft = { ok: true; params: JobParams } | { ok: false; field: JobField }

/**
 * Form text → job params. Empty fields are left out; "0,5" and "0.5" both parse; max ADV is
 * typed in percent and sent as a fraction. A failure names the first bad field.
 */
export function parseJobDraft(d: JobDraft): ParsedDraft {
  const raw: Record<string, string | number> = {}
  for (const k of ['start', 'max_factors', 'suitability_sessions', 'max_adv'] as const) {
    const text = d[k].trim()
    if (!text) continue
    if (k === 'start') {
      raw.start = text
      continue
    }
    const n = Number(text.replace(',', '.'))
    if (!Number.isFinite(n)) return { ok: false, field: k }
    raw[k] = k === 'max_adv' ? n / 100 : n
  }
  const r = jobParamsSchema.safeParse(raw)
  if (r.success) return { ok: true, params: r.data }
  return { ok: false, field: r.error.issues[0].path[0] as JobField }
}
