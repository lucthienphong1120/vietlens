/**
 * Trade-plan tiles (prototype `PlanGrid`). Percentages come from the plan itself
 * (computed against reference price E, docs/10 §9); never recomputed here.
 */
import { fmtP, fmtPct } from '../../lib/format'
import type { TradePlan } from '../../lib/market/types'
import { useT } from '../../lib/i18n'

export function PlanGrid({ plan, pivot }: { plan: TradePlan; pivot: number | null }) {
  const t = useT()
  const tiles = [
    {
      k: 'Vùng mua',
      v: `${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}`,
      sub: pivot != null ? `Pivot ${fmtP(pivot)}` : t('Giải ngân trong vùng'),
      c: 'var(--lime)',
    },
    {
      k: 'Dừng lỗ',
      v: fmtP(plan.stop),
      sub: `${fmtPct(plan.stopPct, 1)} ${t('so với giá tham chiếu')}`,
      c: 'var(--coral)',
    },
    { k: 'Mục tiêu 1', v: fmtP(plan.t1), sub: fmtPct(plan.t1Pct, 1), c: 'var(--foreground)' },
    { k: 'Mục tiêu 2', v: fmtP(plan.t2), sub: fmtPct(plan.t2Pct, 1), c: 'var(--foreground)' },
    { k: 'R:R', v: `1:${plan.rr.toFixed(2)}`, sub: t('Lợi nhuận / rủi ro'), c: 'var(--mint)' },
    {
      k: 'Tỷ trọng gợi ý',
      v: plan.size == null ? '—' : `${plan.size}%`,
      sub: t('của tổng vốn'),
      c: 'var(--gold)',
    },
  ]
  return (
    <dl
      className="grid grid-cols-2 gap-px sm:grid-cols-3"
      style={{ background: 'var(--line)', border: '1px solid var(--line)' }}
    >
      {tiles.map((x) => (
        <div key={x.k} className="bg-panel p-3 md:p-4">
          <dt className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">{t(x.k)}</dt>
          <dd className="m-0">
            <span
              className="num mt-1.5 block text-[19px] leading-none md:text-[22px]"
              style={{ color: x.c }}
            >
              {x.v}
            </span>
            <span className="num mt-1.5 block text-micro c-subtle">{x.sub}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}
