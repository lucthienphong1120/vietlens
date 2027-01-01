/**
 * Factor Lab and signal-performance loaders on the Gateway (task 5a routes).
 * Server-only: called from the server functions in ./factors.ts. The Gateway shapes
 * every response for the caller's tier; locked blocks stay a bare {locked, upgrade} marker
 * and make no follow-up call, so no Pro number reaches Free or guests.
 */
import type { components } from '@horsemoon/contracts/gateway'
import { SIGN_IN } from '../../server/who.server'
import { UserError } from '../../server/workspace'
import {
  headline,
  icView,
  navView,
  type BacktestRow,
  type EnsembleV,
  type FactorRow,
  type IcView,
  type JobV,
  type NavView,
  type PaperV,
  type VerdictPerfV,
} from './factor-view'
import { GatewayUnavailable, gatewayClient, type GatewayCtx } from './gateway'
import { isLocked, type LockedBlock, type Meta, type View } from './types'

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

type S = components['schemas']
type Client = ReturnType<typeof gatewayClient>
export type IcV = IcView & { name: string; horizon: number }
export type NavV = NavView & { backtestId: number }
export type Part<T> = View<T | LockedBlock>

const BASE = '/internal/v1'
const REPORT_MAX = 16_384
const LOCK_MAX: LockedBlock = { locked: true, upgrade: 'max' }

export const JOB_ERRORS = {
  400: 'Tham số không hợp lệ.',
  401: SIGN_IN,
  403: 'Backtest tùy chỉnh cần gói Max.',
  409: 'Bạn đang có một backtest chờ hoặc đang chạy.',
  429: 'Bạn đã đạt giới hạn backtest trong ngày.',
  413: 'Tham số quá lớn.',
  outage: 'Máy chủ dữ liệu không phản hồi. Thử lại sau.',
  submitOutage: 'Chưa nhận được phản hồi; backtest có thể đã được xếp hàng. Bấm Làm mới để xem.',
} as const

const downMeta = (missing: string[]): Meta => ({
  freshness: 'down',
  asOf: new Date().toISOString(),
  source: 'none',
  missing,
})
const lockOf = (v: { upgrade?: string }): LockedBlock => ({
  locked: true,
  upgrade: v.upgrade === 'max' ? 'max' : 'pro',
})

/** Outage → null (the page shows ErrorState); a contract/secret problem is rethrown generic. */
async function call<T>(client: Client, path: string, ctx: GatewayCtx) {
  try {
    return await client.json<T>(`${BASE}${path}`, ctx)
  } catch (e) {
    if (e instanceof GatewayUnavailable) {
      console.warn(`gateway ${path} unavailable (${String(e.cause)})`)
      return null
    }
    console.error(`gateway ${path} failed`, e)
    throw new Error('market data unavailable')
  }
}

/** One block: outage or 404 → `empty` with downMeta([name]); lock → marker; else mapped. */
async function part<W, T>(
  client: Client,
  path: string,
  ctx: GatewayCtx,
  name: string,
  empty: T,
  map: (w: W) => T,
): Promise<Part<T>> {
  const r = await call<W | S['locked.schema']>(client, path, ctx)
  if (!r) return { data: empty, meta: downMeta([name]) }
  if (isLocked(r.data)) return { data: lockOf(r.data), meta: r.meta }
  return { data: map(r.data as W), meta: r.meta }
}

/* ---- mappers ---- */

function toBacktest(w: S['Backtest']): BacktestRow {
  const m = (k: string) => headline((w.metrics[k] ?? {}) as Record<string, unknown>)
  return {
    id: w.id,
    kind: w.kind,
    useRegime: w.useRegime,
    windowStart: w.windowStart,
    windowEnd: w.windowEnd,
    portfolio: m('portfolio'),
    equalWeight: m('equal_weight'),
    vnindex: m('vnindex'),
  }
}
function toPublicBacktest(w: S['PublicBacktest']): BacktestRow {
  const h = (x: S['HeadlineMetrics']) => headline(x as Record<string, unknown>)
  return {
    kind: w.kind,
    useRegime: w.useRegime,
    windowStart: w.windowStart,
    windowEnd: w.windowEnd,
    portfolio: h(w.portfolio),
    equalWeight: h(w.equalWeight),
    vnindex: h(w.vnindex),
  }
}
const toPaper = (w: S['PaperBook']): PaperV => ({
  backtestId: w.backtestId,
  useRegime: w.useRegime,
  view: navView(w.d, w.nav, w.ewNav, w.benchNav),
})
const toNav = (w: S['BacktestNav']): NavV => ({
  backtestId: w.backtestId,
  ...navView(w.d, w.nav, w.ewNav, w.benchNav),
})
const toIc = (w: S['FactorIC']): IcV => ({
  name: w.name,
  horizon: w.horizon,
  ...icView(w.d, w.rankIc),
})
const toEnsemble = (w: S['EnsembleView']): EnsembleV => ({
  d: w.d,
  members: w.members,
  market: w.market,
  cycle: w.cycle && {
    d: w.cycle.d,
    status: w.cycle.status,
    regimeState: w.cycle.regimeState ?? null,
    exposurePct: w.cycle.exposurePct ?? null,
    startedAt: w.cycle.startedAt,
    finishedAt: w.cycle.finishedAt ?? null,
    feedbackFlags: w.cycle.feedback?.length ?? 0,
  },
})
const toJob = (w: S['Job']): JobV => {
  const report = w.result?.report
  return {
    id: w.id,
    status: w.status,
    params: w.params as JobV['params'],
    createdAt: w.createdAt,
    startedAt: w.startedAt ?? null,
    finishedAt: w.finishedAt ?? null,
    error: w.error ?? null,
    report: typeof report === 'string' ? report.slice(0, REPORT_MAX) : null,
  }
}

const EMPTY_IC: IcV = { name: '', horizon: 5, labels: [], rolling: [], halves: [] }
const EMPTY_NAV: NavV = { backtestId: 0, labels: [], nav: [], ew: [], bench: [] }
const EMPTY_ENSEMBLE: EnsembleV = { d: null, members: [], market: null, cycle: null }

/* ---- loaders ---- */

export function loadFactorIc(
  ctx: GatewayCtx,
  name: string,
  horizon: 5 | 10 | 20,
  client: Client = gatewayClient(),
) {
  return part<S['FactorIC'], IcV>(
    client,
    `/factors/${encodeURIComponent(name)}/ic?horizon=${horizon}`,
    ctx,
    'ic',
    EMPTY_IC,
    toIc,
  )
}

export function loadBacktestNav(ctx: GatewayCtx, id: number, client: Client = gatewayClient()) {
  return part<S['BacktestNav'], NavV>(client, `/backtests/${id}/nav`, ctx, 'nav', EMPTY_NAV, toNav)
}

/** Highest-weight ensemble member; else the factor with the largest |rankIcir| at h=5. */
function defaultFactor(
  ensemble: EnsembleV,
  library: FactorRow[],
): { name: string; horizon: 5 | 10 | 20 } | null {
  const top = [...ensemble.members].sort((a, b) => b.weight - a.weight)[0]
  if (top) return { name: top.factor, horizon: top.horizon }
  const best = library
    .map((f) => ({ f, k: Math.abs(f.metrics.find((m) => m.horizon === 5)?.rankIcir ?? 0) }))
    .sort((a, b) => b.k - a.k)[0]
  return best && best.k > 0 ? { name: best.f.name, horizon: 5 } : null
}

/** Outage → data null with downMeta(['job']) so the panel keeps its last known job. */
export async function loadLatestJob(
  ctx: GatewayCtx,
  client: Client = gatewayClient(),
): Promise<View<JobV | null | LockedBlock>> {
  if (!ctx.user)
    return {
      data: LOCK_MAX,
      meta: { freshness: 'closed', asOf: new Date().toISOString(), source: 'none', missing: [] },
    }
  const r = await call<S['Job'] | S['locked.schema'] | null>(client, '/jobs/backtest/latest', ctx)
  if (!r) return { data: null, meta: downMeta(['job']) }
  if (!r.data) return { data: null, meta: r.meta }
  return {
    data: isLocked(r.data) ? lockOf(r.data) : toJob(r.data as S['Job']),
    meta: r.meta,
  }
}

export async function loadFactorLab(ctx: GatewayCtx, client: Client = gatewayClient()) {
  const [factors, ensemble, backtests, paper, job] = await Promise.all([
    part<S['FactorLibrary'], FactorRow[]>(client, '/factors', ctx, 'factors', [], (w) => w),
    part<S['EnsembleView'], EnsembleV>(
      client,
      '/factors/ensemble',
      ctx,
      'ensemble',
      EMPTY_ENSEMBLE,
      toEnsemble,
    ),
    part<S['BacktestList'], BacktestRow[]>(client, '/backtests', ctx, 'backtests', [], (w) =>
      w.map(toBacktest),
    ),
    part<S['PaperBookList'], PaperV[]>(client, '/paper/book', ctx, 'paper_book', [], (w) =>
      w.map(toPaper),
    ),
    loadLatestJob(ctx, client),
  ])
  const down = <T>(name: string, data: T): Part<T> => ({ data, meta: downMeta([name]) })

  const hold = Array.isArray(backtests.data)
    ? backtests.data.find((b) => b.kind === 'holdout' && !b.useRegime)
    : undefined
  const pick =
    !isLocked(factors.data) && !isLocked(ensemble.data)
      ? defaultFactor(ensemble.data, factors.data)
      : null
  const [ic, nav] = await Promise.all([
    isLocked(factors.data)
      ? ({ data: factors.data, meta: factors.meta } as Part<IcV>)
      : pick
        ? loadFactorIc(ctx, pick.name, pick.horizon, client)
        : down('ic', EMPTY_IC),
    isLocked(backtests.data)
      ? ({ data: backtests.data, meta: backtests.meta } as Part<NavV>)
      : hold?.id != null
        ? loadBacktestNav(ctx, hold.id, client)
        : down('nav', EMPTY_NAV),
  ])
  return { factors, ensemble, backtests, paper, ic, nav, job }
}

export async function loadPublicPerformance(
  ctx: GatewayCtx,
  client: Client = gatewayClient(),
): Promise<View<{ backtests: BacktestRow[]; paper: PaperV[]; verdicts: VerdictPerfV | null }>> {
  const r = await call<S['PublicPerformance']>(client, '/performance/public', ctx)
  if (!r)
    return {
      data: { backtests: [], paper: [], verdicts: null },
      meta: downMeta(['backtests', 'paper_book']),
    }
  return {
    data: {
      backtests: r.data.backtests.map(toPublicBacktest),
      paper: r.data.paper.map((p) => ({
        backtestId: null,
        useRegime: p.useRegime,
        view: navView(p.d, p.nav, p.ewNav, p.benchNav),
      })),
      verdicts: r.data.verdicts ?? null,
    },
    meta: r.meta,
  }
}

export async function submitBacktestJob(
  ctx: GatewayCtx,
  params: Record<string, unknown>,
  client: Client = gatewayClient(),
): Promise<JobV> {
  let r
  try {
    r = await client.post<S['Job']>(`${BASE}/jobs/backtest`, params, ctx)
  } catch (e) {
    if (!(e instanceof GatewayUnavailable)) throw e
    console.warn(`gateway job submit unavailable (${String(e.cause)})`)
    throw new UserError(JOB_ERRORS.submitOutage)
  }
  if (r.ok) return toJob(r.data)
  if (r.status === 400 || r.status === 401 || r.status === 413)
    console.warn(`gateway job submit rejected status=${r.status} code=${r.code}`)
  throw new UserError(
    JOB_ERRORS[r.status as 400 | 401 | 403 | 409 | 413 | 429] ?? JOB_ERRORS.outage,
  )
}
