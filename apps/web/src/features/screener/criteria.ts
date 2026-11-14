/**
 * Screener criteria metadata, presets and per-tier saved-screen limits (prototype §7.8.4).
 * The predicates run on the Gateway (/internal/v1/screener, services/gateway/internal/
 * analysis/screener.go) over the whole scored universe; this list only drives the
 * controls, the funnel labels and the result columns (`show` formats the server values).
 */
import { PHASES, type Tier } from '../../lib/domain'
import { fmtPct, fmtSigned } from '../../lib/format'
import type { ScreenRow } from '../../lib/market/types'

export interface Criterion {
  k: string
  g: string
  l: string
  /** Short column header for the results table. */
  col: string
  unit?: string
  /** Numeric criteria have a default threshold + slider bounds; boolean ones do not. */
  def?: number
  min?: number
  max?: number
  step?: number
  show: (s: ScreenRow) => string
}

const rsOf = (s: ScreenRow) => s.rs[0]
const dash = (v: number | null, f: (v: number) => string) => (v == null ? '—' : f(v))

export const SCR_CRIT: Criterion[] = [
  {
    k: 'trend',
    g: 'Kỹ thuật',
    l: 'Xu hướng tăng (trên MA50)',
    col: 'Giai đoạn',
    show: (s) => s.stage,
  },
  {
    k: 'pivot',
    g: 'Kỹ thuật',
    l: 'Cách pivot tối đa',
    col: 'Cách pivot',
    unit: '%',
    def: 5,
    min: 1,
    max: 15,
    step: 1,
    show: (s) => dash(s.pivotDist, (v) => fmtPct(v, 1)),
  },
  {
    k: 'vol',
    g: 'Kỹ thuật',
    l: 'KL tối thiểu so với TB20',
    col: 'KL/TB20',
    unit: '×',
    def: 1.3,
    min: 0.5,
    max: 2.5,
    step: 0.1,
    show: (s) => s.volX.toFixed(2) + '×',
  },
  {
    k: 'rs',
    g: 'Kỹ thuật',
    l: 'RS tối thiểu',
    col: 'RS',
    def: 70,
    min: 1,
    max: 99,
    step: 1,
    show: (s) => String(rsOf(s)),
  },
  {
    k: 'pe',
    g: 'Cơ bản',
    l: 'P/E tối đa',
    col: 'P/E',
    def: 18,
    min: 5,
    max: 40,
    step: 1,
    show: (s) => dash(s.pe, (v) => v.toFixed(1)),
  },
  {
    k: 'roe',
    g: 'Cơ bản',
    l: 'ROE tối thiểu',
    col: 'ROE',
    unit: '%',
    def: 15,
    min: 0,
    max: 30,
    step: 1,
    show: (s) => dash(s.roe, (v) => v.toFixed(1) + '%'),
  },
  {
    k: 'epsg',
    g: 'Cơ bản',
    l: 'Tăng trưởng EPS tối thiểu',
    col: 'Tăng trưởng EPS',
    unit: '%',
    def: 15,
    min: -20,
    max: 60,
    step: 5,
    show: (s) => dash(s.epsG, (v) => fmtPct(v, 0)),
  },
  {
    k: 'flow',
    g: 'Dòng tiền',
    l: 'Ngành được khối ngoại mua ròng',
    col: 'Khối ngoại ngành',
    show: (s) => dash(s.sectorForeignNet, (v) => fmtSigned(v, ' tỷ')),
  },
  {
    k: 'phase',
    g: 'Ngành',
    l: 'Ngành Sóng mạnh hoặc Khởi sóng',
    col: 'Pha ngành',
    show: (s) => PHASES[s.phase]?.label ?? '—',
  },
  {
    k: 'conv',
    g: 'Horsemoon',
    l: 'Điểm hội tụ tối thiểu',
    col: 'Hội tụ',
    def: 70,
    min: 30,
    max: 95,
    step: 1,
    show: (s) => String(s.convergence),
  },
]
export const CRIT_MAP = Object.fromEntries(SCR_CRIT.map((c) => [c.k, c])) as Record<
  string,
  Criterion
>

/** Enabled criteria → threshold (boolean criteria store 1). */
export type CritOn = Record<string, number>

/** Enabled criteria in list order → the runScreener payload. */
export function critPayload(crit: CritMap): CritOn {
  return Object.fromEntries(
    SCR_CRIT.filter((c) => crit[c.k]?.on).map((c) => [c.k, c.def != null ? crit[c.k].v : 1]),
  )
}
export interface Preset {
  id: string
  l: string
  d: string
  on: CritOn
}
export const SCR_PRESETS: Preset[] = [
  {
    id: 'brk',
    l: 'Breakout có khối lượng',
    d: 'Sát pivot, KL lớn, RS cao',
    on: { trend: 1, pivot: 4, vol: 1.4, rs: 70 },
  },
  {
    id: 'growth',
    l: 'Tăng trưởng hợp lý',
    d: 'EPS tăng nhanh, P/E chưa đắt',
    on: { trend: 1, epsg: 20, pe: 20, roe: 12 },
  },
  {
    id: 'leader',
    l: 'Dẫn sóng ngành',
    d: 'Ngành mạnh + điểm hội tụ cao',
    on: { phase: 1, conv: 75, trend: 1 },
  },
  {
    id: 'flow',
    l: 'Tổ chức đang gom',
    d: 'Khối ngoại mua + KL tăng',
    on: { flow: 1, vol: 1.2, trend: 1 },
  },
]
/** entitlements.yaml screener.saved (criteria.test.ts keeps them in sync). */
export const SCR_LIMIT: Record<Tier, number> = { free: 0, pro: 3, max: 30 }

export interface CritState {
  on: boolean
  v: number
}
export type CritMap = Record<string, CritState>

export function presetCrit(on: CritOn): CritMap {
  return Object.fromEntries(
    SCR_CRIT.map((c) => [
      c.k,
      { on: c.k in on, v: c.k in on && c.def != null ? on[c.k] : (c.def ?? 1) },
    ]),
  )
}
