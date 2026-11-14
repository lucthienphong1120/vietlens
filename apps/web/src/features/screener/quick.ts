/**
 * Pure helpers of the quick screens (Hiệu suất, Tích lũy, Hồi & Điều chỉnh; docs/14).
 * No React, no I/O. Wire units: % fields are percent numbers, prices thousand đồng.
 */
import type { components } from '@horsemoon/contracts/gateway'
import type { Freshness } from '../../lib/domain'
import type { Bar, Meta, View } from '../../lib/market/types'
import { MINUS, clamp, fmtP, fmtPct } from '../../lib/format'

type Schemas = components['schemas']
export type PerfResult = Schemas['PerfResult']
export type AccResult = Schemas['AccResult']
export type BounceResult = Schemas['BounceResult']
export type PerfRow = Schemas['PerfRow']
export type AccRow = Schemas['AccRow']
export type BounceRow = Schemas['BounceRow']

export type Period = PerfResult['period']
export type Scope = 'all' | 'vn30' | 'HOSE' | 'HNX' | 'UPCOM'
export interface QuickFilter {
  scope: Scope
  sector: string
  minValue: number
  hideLocked: boolean
}

export const PERIODS: { v: Period; l: string; n: number | null; full: string }[] = [
  { v: 'd1', l: '1D', n: 1, full: 'Hôm nay' },
  { v: 'w1', l: '1T', n: 5, full: '1 tuần' },
  { v: 'm1', l: '1Th', n: 21, full: '1 tháng' },
  { v: 'm3', l: '3Th', n: 63, full: '3 tháng' },
  { v: 'ytd', l: 'YTD', n: null, full: 'Từ đầu năm' },
]
export const SCOPES: { v: Scope; l: string }[] = [
  { v: 'all', l: 'Toàn thị trường' },
  { v: 'vn30', l: 'VN30' },
  { v: 'HOSE', l: 'HOSE' },
  { v: 'HNX', l: 'HNX' },
  { v: 'UPCOM', l: 'UPCOM' },
]
/** Selectable liquidity floors (tỷ đồng, value20); 5 equals docs/10 `illiquid`. */
export const MIN_VALUES = [1, 5, 20, 50, 200] as const
export type MinValue = (typeof MIN_VALUES)[number]
/** True for the floors the Gateway offers (zod validator of the server fns uses it). */
export const isMinValue = (v: number): v is MinValue =>
  (MIN_VALUES as readonly number[]).includes(v)
export const DEFAULT_QF: QuickFilter = { scope: 'all', sector: '', minValue: 5, hideLocked: true }

/** Percent with the app's minus sign; '—' when the value is missing. */
export const fmtR = (v: number | null | undefined, d = 1) =>
  v == null || !Number.isFinite(v) ? '—' : fmtPct(v, d)

const withQf = <T extends object>(page: T, qf: QuickFilter, free: boolean) => ({
  ...page,
  ...qf,
  scope: free ? ('vn30' as const) : qf.scope,
})
export const perfQuery = (
  s: { period: Period; by: PerfResult['by']; qf: QuickFilter },
  free: boolean,
) => withQf({ period: s.period, by: s.by }, s.qf, free)
export const accQuery = (
  s: { group: AccResult['group']; sort: AccResult['sort']; qf: QuickFilter },
  free: boolean,
) => withQf({ group: s.group, sort: s.sort }, s.qf, free)
export const bounceQuery = (s: { sort: BounceResult['sort']; qf: QuickFilter }, free: boolean) =>
  withQf({ sort: s.sort }, s.qf, free)

/** Number of options that differ from their defaults (badge of the "Tuỳ chỉnh" popover). */
export const advCount = <T extends Record<string, unknown>>(state: T, defaults: T) =>
  Object.keys(defaults).filter((k) => state[k] !== defaults[k]).length

/** Prototype `useFrozenOrder`: keep the shown order, drop leaving keys, append entering ones. */
export const mergeOrder = (order: string[], keys: string[]) =>
  order.filter((k) => keys.includes(k)).concat(keys.filter((k) => !order.includes(k)))

/** Places `sym` would climb if re-sorted now (> 0 is ▲, < 0 is ▼). */
export const rankDelta = (i: number, keys: string[], sym: string) => {
  const at = keys.indexOf(sym)
  return at < 0 ? 0 : i - at
}

/** Refetch interval: perf 5 s and the others 30 s when realtime, 60 s when delayed, none off-session. */
export function pollMs(page: 'perf' | 'acc' | 'bounce', freshEff: Freshness, sessionLive: boolean) {
  if (!sessionLive) return null
  if (freshEff === 'realtime') return page === 'perf' ? 5000 : 30000
  return freshEff === 'delayed' || freshEff === 'delayed15' ? 60000 : null
}

/** Last scheduled session of a live→off transition: fetch now, and again 15 min later for delayed tiers. */
export function sessionEndFetches(wasLive: boolean, isLive: boolean, freshEff: Freshness) {
  if (!wasLive || isLive) return []
  return freshEff === 'delayed' || freshEff === 'delayed15' ? [0, 15 * 60_000] : [0]
}

/** The Gateway's screener_daily lags the latest bars (exactly 'screeners_stale', not the outage flag). */
export const screenersStale = (meta: Pick<Meta, 'missing'>) =>
  meta.missing.includes('screeners_stale')

/** dd/mm of the measurement day when the screener table is stale, else null. */
export function staleDay(meta: Pick<Meta, 'missing' | 'asOf'>) {
  if (!screenersStale(meta)) return null
  const [, m, d] = meta.asOf.slice(0, 10).split('-')
  return `${d}/${m}`
}

const VN_DAY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
})

/**
 * The control card's Freshness badge. An outage view (not from the DB) carries no data date;
 * stale measurements read as closed at their own day; a view carrying today's quotes is dated
 * today (VN; the Gateway marks quotes intraday when their VN day is after the last bar, which
 * is today unless EOD ingest lags past midnight); otherwise the screener day.
 */
export function scrBadge(
  meta: Pick<Meta, 'missing' | 'asOf' | 'source' | 'freshness'>,
  intraday: boolean,
  now: Date,
): { state?: Freshness; closedAt?: string } {
  if (meta.source !== 'db') return meta.freshness === 'down' ? { state: 'down' } : {}
  const stale = staleDay(meta)
  if (stale) return { state: 'closed', closedAt: stale }
  if (intraday) return { closedAt: VN_DAY.format(now) }
  const [, m, d] = meta.asOf.slice(0, 10).split('-')
  return { closedAt: `${d}/${m}` }
}

/** Daily bars from getBars: a Gateway outage comes back as `missing: ['bars']`, not as an error. */
export function barsOutcome(v: View<Bar[]>): { bars: Bar[] | null; failed: boolean } {
  if (v.meta.missing.includes('bars')) return { bars: null, failed: true }
  return { bars: v.data.length ? v.data : null, failed: false }
}

/** The freshness last seen while the session was live (the status flips it to closed at the end). */
export const liveFresh = (prev: Freshness, live: boolean, freshEff: Freshness) =>
  live ? freshEff : prev

/**
 * State of one quick screen's server data. Only the latest request may land (`latest`);
 * `key` is the query key of the applied view, which is what resets the frozen row order.
 */
export interface QuickState<R> {
  view: View<R>
  key: string
  latest: number
  pending: boolean
}
export type QuickAction<R> =
  | { type: 'start'; id: number }
  | { type: 'land'; id: number; key: string; view: View<R> }
  | { type: 'fail'; id: number }
  | { type: 'abandon' }
  | { type: 'init'; key: string; view: View<R> }

export const initQuick = <R>(key: string, view: View<R>): QuickState<R> => ({
  view,
  key,
  latest: 0,
  pending: false,
})

export function quickReducer<R>(s: QuickState<R>, a: QuickAction<R>): QuickState<R> {
  switch (a.type) {
    case 'start':
      return { ...s, latest: a.id, pending: true }
    case 'abandon':
      return { ...s, latest: 0, pending: false }
    case 'init':
      // A router reload of the loader view; never over a fetch in flight.
      return s.latest === 0 && !s.pending && a.view !== s.view
        ? { ...s, view: a.view, key: a.key }
        : s
    case 'land':
      return a.id === s.latest ? { ...s, view: a.view, key: a.key, pending: false } : s
    case 'fail':
      return a.id === s.latest
        ? {
            ...s,
            // Keep flags such as screeners_stale: the stale badge and notice must survive a blip.
            view: {
              ...s.view,
              meta: {
                ...s.view.meta,
                missing: [...new Set([...s.view.meta.missing, 'screeners'])],
              },
            },
            pending: false,
          }
        : s
  }
}

const HEAT_CAP: Record<Period, number> = { d1: 7, w1: 12, m1: 25, m3: 50, ytd: 80 }
/** Background alpha of a heat-map cell: grows with |%| up to the period's cap. */
export const heatAlpha = (period: Period, v: number | null) =>
  v == null ? 0 : clamp(Math.abs(v) / HEAT_CAP[period], 0.06, 1) * 0.46

const sg = (v: number, d = 2) => (v < 0 ? MINUS : '') + Math.abs(v).toFixed(d)

type AccLike = Pick<AccRow, 'box' | 'er' | 'volBoost' | 'cmf' | 'failsUp' | 'failsDn' | 'checks'>
/** Numbers only, no class words (binding answer "Chỉ hiện số đo"). */
export function accSummary(r: AccLike, tr: (vi: string) => string = (s) => s) {
  const b = r.box
  const vol =
    r.volBoost == null
      ? tr('Khối lượng chưa so được: chưa đủ 60 phiên trước hộp')
      : tr('Khối lượng gấp {x}× so với trước hộp').replace('{x}', r.volBoost.toFixed(1))
  return tr('Đi ngang {n} phiên trong hộp {lo}–{hi} (rộng {w}%). {vol}, CMF {cmf}.')
    .replace('{n}', String(b.n))
    .replace('{lo}', fmtP(b.ll))
    .replace('{hi}', fmtP(b.hh))
    .replace('{w}', b.width.toFixed(1))
    .replace('{vol}', vol)
    .replace('{cmf}', r.cmf == null ? '—' : sg(r.cmf))
}

export interface CheckItem<K extends string> {
  key: K
  label: string
  met: boolean
  value: string
}

/** docs/14 §2 box checks with their measured values. */
export function accCheckItems(
  r: AccLike,
  tr: (vi: string) => string = (s) => s,
): CheckItem<'box' | 'er' | 'vol' | 'fails'>[] {
  return [
    {
      key: 'box',
      label: 'Hộp ≥ 20 phiên, rộng ≤ 12%',
      met: r.checks.box,
      value: `${r.box.n} ${tr('phiên')} · ${r.box.width.toFixed(1)}%`,
    },
    { key: 'er', label: 'Đi ngang (ER ≤ 0,30)', met: r.checks.er, value: r.er.toFixed(2) },
    {
      key: 'vol',
      label: 'Khối lượng ≥ 1,5× trước hộp',
      met: r.checks.vol,
      value: r.volBoost == null ? '—' : `${r.volBoost.toFixed(2)}×`,
    },
    {
      key: 'fails',
      label: 'Phá vỡ hụt cả hai chiều',
      met: r.checks.fails,
      value: `${r.failsUp.length}↑ ${r.failsDn.length}↓`,
    },
  ]
}

type BounceLike = {
  support: { level: number } | null
  strength: number | null
  closeLoc: number | null
  volX: number | null
}
/** docs/14 §3 bounce measures; the thresholds (0.5/1.5 ATR, 0.7, 1.2×) live here, the values come from the server. */
export function bounceCheckItems(
  r: BounceLike,
): CheckItem<'near5' | 'strength' | 'closeLoc' | 'vol'>[] {
  const { support, strength, closeLoc, volX } = r
  return [
    // strength is only computed when the 5-day low is within 0.5 ATR of a support
    {
      key: 'near5',
      label: 'Đáy 5 phiên chạm hỗ trợ',
      met: support != null && strength != null,
      value: support ? fmtP(support.level) : '—',
    },
    {
      key: 'strength',
      label: 'Bật ≥ 1,5 ATR',
      met: strength != null && strength >= 1.5,
      value: strength == null ? '—' : `${strength.toFixed(1)} ATR`,
    },
    {
      key: 'closeLoc',
      label: 'Đóng cửa gần đỉnh phiên',
      met: closeLoc != null && closeLoc >= 0.7,
      value: closeLoc == null ? '—' : `${Math.round(closeLoc * 100)}%`,
    },
    {
      key: 'vol',
      label: 'KL ≥ 1,2× TB20',
      met: volX != null && volX >= 1.2,
      value: volX == null ? '—' : `${volX.toFixed(2)}×`,
    },
  ]
}

/** Percent the price must move to reach `level`. */
export const triggerGap = (price: number, level: number | null) =>
  price <= 0 || level == null ? null : ((level - price) / price) * 100
