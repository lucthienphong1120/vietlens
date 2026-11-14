/**
 * 05 / Cơ hội có kế hoạch (prototype §7.1 `Opportunities`). The trade plan is fetched per
 * symbol through the `getStockPlan` server fn (tier from the session), so a Free user never receives the
 * plan numbers (`{ locked: true }`) and stages without a plan show "Chưa có kế hoạch".
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import {
  Disclaimer,
  EmptyState,
  Flash,
  Locked,
  Panel,
  Pct,
  ScoreBar,
  StagePill,
  VerdictPill,
} from '../../components/ui'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { cx, fmtP, fmtPct, scoreColor, toneColor } from '../../lib/format'
import { getStockPlan } from '../../lib/market/api'
import { isLocked, type LockedBlock, type StockRow, type TradePlan } from '../../lib/market/types'

const NO_LIVE: Record<string, { p: number; c: number }> = {}

type PlanState = TradePlan | null | LockedBlock | 'loading' | 'error'

function usePlan(symbol: string | undefined) {
  const { tier } = useHm()
  const [plans, setPlans] = useState<Record<string, PlanState>>({})
  const key = symbol ? `${tier}:${symbol}` : ''
  useEffect(() => {
    if (!symbol || plans[key] !== undefined) return
    let alive = true
    // Tier comes from the session on the server; `tier` only keys the cache.
    getStockPlan({ data: { symbol } })
      .then((plan) => alive && setPlans((p) => ({ ...p, [key]: plan })))
      .catch(() => alive && setPlans((p) => ({ ...p, [key]: 'error' })))
    return () => {
      alive = false
    }
  }, [key]) // symbol/tier are encoded in key
  return plans[key] ?? 'loading'
}

export function Opportunities({ rows, className }: { rows: StockRow[]; className?: string }) {
  const list = rows.slice(0, 5)
  const [sel, setSel] = useState(list[0]?.symbol)
  const current = list.find((x) => x.symbol === sel) ?? list[0]
  const plan = usePlan(current?.symbol)
  // Live quotes only while streaming; otherwise the Gateway's close is the price.
  const { live: liveAll, freshEff } = useHm()
  const live = freshEff === 'realtime' ? liveAll : NO_LIVE
  const t = useT()

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const i = list.findIndex((x) => x.symbol === current?.symbol)
    const next = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length]
    setSel(next.symbol)
    document.getElementById(`opp-tab-${next.symbol}`)?.focus()
  }

  return (
    <Panel
      className={className}
      eyebrow={t('05 / CƠ HỘI CÓ KẾ HOẠCH')}
      title={
        list.length
          ? `${list.length} ${t('mã đủ điều kiện hôm nay')}`
          : t('Chưa có mã đủ điều kiện')
      }
      right={
        <Link
          to="/dashboard/analysis"
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
        >
          {t('Tất cả')} <ArrowRight size={12} aria-hidden />
        </Link>
      }
    >
      {!current ? (
        <EmptyState
          title={t('Hôm nay chưa có mã đạt chuẩn')}
          desc={t('Khi một mã vào vùng Mua sớm hoặc Chờ điểm mua, kế hoạch sẽ xuất hiện ở đây.')}
          action={
            <Link
              to="/dashboard/radar"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              {t('Mở Radar mua sớm')}
            </Link>
          }
        />
      ) : (
        <>
          <div
            role="tablist"
            aria-label={t('Cơ hội')}
            className="bd grid"
            style={{ gridTemplateColumns: `repeat(${list.length},minmax(0,1fr))` }}
            onKeyDown={onKey}
          >
            {list.map((x, i) => {
              const on = x.symbol === current.symbol
              const c = live[x.symbol]?.c ?? x.change
              return (
                <button
                  key={x.symbol}
                  id={`opp-tab-${x.symbol}`}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  aria-controls="opp-panel"
                  tabIndex={on ? 0 : -1}
                  onClick={() => setSel(x.symbol)}
                  className={cx(
                    'flex h-12 flex-col items-center justify-center transition-colors',
                    i > 0 && 'bd-l',
                    on ? 'bg-acc c-lime' : 'c-muted hv-fg',
                  )}
                  style={on ? { boxShadow: 'inset 0 -2px 0 var(--lime)' } : undefined}
                >
                  <span className="f-mono text-[13px]">{x.symbol}</span>
                  <span className="num text-micro" style={{ color: toneColor(c) }}>
                    {fmtPct(c)}
                  </span>
                </button>
              )
            })}
          </div>
          <OpportunityDetail s={current} plan={plan} />
        </>
      )}
    </Panel>
  )
}

function OpportunityDetail({ s, plan }: { s: StockRow; plan: PlanState }) {
  // Live quotes only while streaming; otherwise the Gateway's close is the price.
  const { live: liveAll, freshEff } = useHm()
  const live = freshEff === 'realtime' ? liveAll : NO_LIVE
  const t = useT()
  const lv = live[s.symbol] ?? { p: s.price, c: s.change }
  const locked = isLocked(plan)
  const p = plan && plan !== 'loading' && plan !== 'error' && !isLocked(plan) ? plan : null
  const pending = plan === 'loading'
  const none = plan === null || plan === 'error'
  const dash = <span className="c-subtle">{pending ? '…' : '—'}</span>
  return (
    <div role="tabpanel" id="opp-panel" aria-labelledby={`opp-tab-${s.symbol}`} className="mt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[13px]">{s.name}</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <VerdictPill v={s.verdict} />
            <StagePill s={s.stage} />
          </div>
        </div>
        <div className="text-right">
          <Flash value={lv.p} className="num text-[24px] leading-none">
            {fmtP(lv.p)}
          </Flash>
          <div className="mt-1">
            <Pct v={lv.c} className="text-[12px]" />
          </div>
        </div>
      </div>
      <div className="bd mt-4 grid grid-cols-2 gap-px" style={{ background: 'var(--line)' }}>
        <div className="bg-panel p-3">
          <div className="f-mono text-micro uppercase tracking-[0.08em] c-subtle">
            {t('Điểm hội tụ')}
          </div>
          <div className="mt-2">
            <ScoreBar value={s.convergence} label={t('Điểm hội tụ')} />
          </div>
        </div>
        <div className="bg-panel p-3">
          <div className="f-mono text-micro uppercase tracking-[0.08em] c-subtle">
            Early · {t('KL')}
          </div>
          <div className="num mt-1.5 text-[15px]">
            <span style={{ color: scoreColor(s.early) }}>{s.early}</span>{' '}
            <span className="text-[12px] c-subtle">· {s.volX.toFixed(2)}×</span>
          </div>
        </div>
        <div className="bg-panel p-3">
          <div className="f-mono text-micro uppercase tracking-[0.08em] c-subtle">
            {t('Vùng mua')}
          </div>
          <div className="num mt-1.5 text-[15px] c-lime">
            {locked ? (
              <Locked plan={plan.upgrade} variant="inline" />
            ) : p ? (
              `${fmtP(p.zoneLo)}–${fmtP(p.zoneHi)}`
            ) : (
              dash
            )}
          </div>
        </div>
        <div className="bg-panel p-3">
          <div className="f-mono text-micro uppercase tracking-[0.08em] c-subtle">
            {t('Dừng lỗ')} · R:R
          </div>
          <div className="num mt-1.5 text-[15px] c-coral">
            {locked ? (
              <Locked plan={plan.upgrade} variant="inline" />
            ) : p ? (
              <>
                {fmtP(p.stop)} <span className="text-[12px] c-mint">· 1:{p.rr.toFixed(2)}</span>
              </>
            ) : (
              dash
            )}
          </div>
        </div>
      </div>
      {none && (
        <p className="mt-3 text-[12px] c-muted">
          {plan === 'error'
            ? t('Chưa tải được kế hoạch. Mở chi tiết mã để xem lại.')
            : `${t('Chưa có kế hoạch: mã đang ở giai đoạn')} ${t(s.stage)}.`}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Disclaimer />
        <Link
          to="/dashboard/stocks/$symbol"
          params={{ symbol: s.symbol.toLowerCase() }}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
        >
          {t('Mở bàn phân tích')} {s.symbol} <ArrowUpRight size={12} aria-hidden />
        </Link>
      </div>
    </div>
  )
}
