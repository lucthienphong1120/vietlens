/**
 * Tổng quan panels ported from prototype §7.1: IndexCard, RegimePanel, SectorHeatmap,
 * BreadthPanel, FlowsPanel, BriefPanel. Every number comes from the Gateway overview (`getOverview()`).
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useState, type CSSProperties } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Lock } from 'lucide-react'
import {
  Disclaimer,
  EmptyState,
  Flash,
  Freshness,
  Locked,
  Panel,
  Pct,
  Segmented,
  Spark,
} from '../../components/ui'
import { FlowBars } from '../../components/charts/FlowBars'
import { PHASES, REGIMES, tierAtLeast, type RegimeKey } from '../../lib/domain'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { MINUS, fmtIdx, fmtSigned, mix, scoreColor, toneColor } from '../../lib/format'
import type { Breadth, IndexQuote, RegimeView, SectorWave } from '../../lib/market/types'

/* ------------------------------------------------------------ index card */
export function IndexCard({ ix }: { ix: IndexQuote }) {
  const t = useT()
  const val = ix.value
  const chg = ix.change
  const pts = ix.points
  return (
    <div className="hm-panel min-w-0 p-4">
      <div className="flex items-center justify-between">
        <span className="f-mono text-micro tracking-[0.12em] c-muted">{ix.id}</span>
        <Pct v={chg} className="text-[12px]" />
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <Flash
          value={val}
          className="num px-0.5 text-[22px] leading-none tracking-[-0.03em] md:text-[26px]"
        >
          {fmtIdx(val)}
        </Flash>
        <div className="hidden sm:block">
          <Spark
            data={ix.spark}
            color={ix.change >= 0 ? 'var(--lime)' : 'var(--coral)'}
            w={84}
            h={30}
          />
        </div>
      </div>
      <div className="f-mono mt-3 flex justify-between gap-2 text-micro c-subtle">
        <span className="num" style={{ color: toneColor(pts) }}>
          {(pts > 0 ? '+' : pts < 0 ? MINUS : '±') + Math.abs(pts).toFixed(2)} {t('điểm')}
        </span>
        <span className="truncate">
          {t('GTGD')} {ix.traded.replace(' tỷ', t(' tỷ'))}
        </span>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------- regime panel */
const REGIME_TITLE: Record<RegimeKey, string> = {
  confirmed_uptrend: 'Thị trường đang cho phép tấn công',
  uptrend_pressure: 'Thị trường chịu áp lực, giải ngân chậm lại',
  correction: 'Thị trường đang điều chỉnh, ưu tiên phòng thủ',
  downtrend: 'Thị trường đang giảm, giữ tiền là một vị thế',
}
const REGIME_CHAIN = 'Uptrend xác nhận → chịu áp lực → Điều chỉnh → Downtrend'

export function RegimePanel({
  r,
  className,
  closedAt,
}: {
  r: RegimeView
  className?: string
  /** dd/mm of the data, for the "closed" freshness label. */
  closedAt?: string
}) {
  const { tier } = useHm()
  const t = useT()
  // The Gateway sends no exposure number to tiers without regime.exposure.
  const pro = tierAtLeast(tier, 'pro') && !r.exposureLock
  const max = tierAtLeast(tier, 'max')
  const color = REGIMES[r.key]?.color ?? 'var(--foreground)'
  const distPct = Math.min(100, (r.distributionDays / Math.max(r.distributionThreshold, 1)) * 100)
  return (
    <Panel
      glow
      className={className}
      eyebrow={t('01 / CHẾ ĐỘ THỊ TRƯỜNG')}
      title={t(REGIME_TITLE[r.key] ?? r.label)}
      right={<Freshness small closedAt={closedAt} />}
    >
      <div>
        <div
          className="f-head text-[34px] leading-none tracking-[-0.04em] md:text-[40px]"
          style={{ color }}
        >
          {t(r.label)}
        </div>
        <div className="f-mono mt-2 text-micro c-subtle">
          {t('Từ')} {r.since} · {r.sessions} {t('phiên')} · {t('4 trạng thái:')} {t(REGIME_CHAIN)}
        </div>
      </div>

      {pro ? (
        <>
          <div className="mt-6">
            <div className="flex items-baseline justify-between gap-3">
              <span className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
                {t('Tỷ trọng cổ phiếu khuyến nghị')}
              </span>
              <span className="num text-[22px] c-lime">{r.exposure}%</span>
            </div>
            <div
              className="bd relative mt-2 h-3 bg-panel2"
              role="meter"
              aria-valuenow={r.exposure}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('Tỷ trọng cổ phiếu khuyến nghị')}
              aria-valuetext={`${r.exposure}%`}
            >
              <div
                className="absolute inset-y-0 left-0 bg-lime"
                style={{ width: `${r.exposure}%` }}
              />
              {[25, 50, 75].map((t) => (
                <span
                  key={t}
                  className="absolute inset-y-0 w-px"
                  style={{ left: `${t}%`, background: 'rgba(var(--bg-rgb),.6)' }}
                />
              ))}
            </div>
            <div className="num mt-1 flex justify-between text-micro c-subtle" aria-hidden>
              <span>0%</span>
              <span>{t('Phòng thủ')}</span>
              <span>{t('Cân bằng')}</span>
              <span>{t('Tấn công')}</span>
              <span>100%</span>
            </div>
          </div>
          <ul className="mt-6 space-y-3">
            {r.reasons.map((x) => (
              <li key={x.k} className="grid grid-cols-[112px_1fr] gap-3 text-[13px]">
                <span>
                  <span className="f-mono block text-micro uppercase tracking-[0.08em] c-subtle">
                    {t(x.k)}
                  </span>
                  <span className="num text-[16px] c-fg">{x.v}</span>
                </span>
                <span className="leading-relaxed c-muted">{t(x.text)}</span>
              </li>
            ))}
          </ul>
          <div className="bd-t mt-5 pt-4">
            <div className="flex items-center justify-between gap-3">
              <span className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
                {t('Lịch sử & lý do chi tiết')}
              </span>
              {!max && <Locked plan="max" variant="inline" />}
            </div>
            {max && (
              <div className="mt-3">
                <div className="flex items-baseline justify-between gap-3 text-[12px]">
                  <span className="c-muted">
                    {t('Ngày phân phối trong {n} phiên').replace(
                      '{n}',
                      String(r.distributionWindow),
                    )}
                  </span>
                  <span className="num">
                    <span
                      style={{
                        color:
                          r.distributionDays >= r.distributionThreshold
                            ? 'var(--coral)'
                            : 'var(--foreground)',
                      }}
                    >
                      {r.distributionDays}
                    </span>
                    <span className="c-subtle">
                      {' '}
                      / {t('ngưỡng')} {r.distributionThreshold}
                    </span>
                  </span>
                </div>
                <div
                  className="bd relative mt-2 h-2 bg-panel2"
                  role="meter"
                  aria-valuenow={r.distributionDays}
                  aria-valuemin={0}
                  aria-valuemax={r.distributionThreshold}
                  aria-label={t('Ngày phân phối: {n} trên ngưỡng cảnh báo {max}')
                    .replace('{n}', String(r.distributionDays))
                    .replace('{max}', String(r.distributionThreshold))}
                >
                  <div
                    className="absolute inset-y-0 left-0"
                    style={{
                      width: `${distPct}%`,
                      background:
                        distPct >= 100
                          ? 'var(--coral)'
                          : distPct >= 75
                            ? 'var(--gold)'
                            : 'var(--lime)',
                    }}
                  />
                </div>
                <p className="mt-2 text-[12px] leading-relaxed c-muted">
                  {t('Trạng thái {regime} giữ {n} phiên kể từ {d}.')
                    .replace('{regime}', t(r.label))
                    .replace('{n}', String(r.sessions))
                    .replace('{d}', r.since)}
                  {r.key === 'confirmed_uptrend' &&
                    ' ' +
                      t('Chạm ngưỡng {n} ngày phân phối thì chuyển sang {regime}.')
                        .replace('{n}', String(r.distributionThreshold))
                        .replace('{regime}', t(REGIMES.uptrend_pressure.label))}
                </p>
              </div>
            )}
          </div>
        </>
      ) : (
        <Locked
          className="mt-6"
          plan="pro"
          rows={1}
          cols={3}
          benefit={t(
            'Xem tỷ trọng cổ phiếu khuyến nghị và lý do đằng sau chế độ thị trường mỗi phiên.',
          )}
        />
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <Disclaimer />
        <Link
          to="/dashboard/strategy"
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
        >
          {t('Xem kế hoạch phân bổ vốn')} <ArrowRight size={12} aria-hidden />
        </Link>
      </div>
    </Panel>
  )
}

/* -------------------------------------------------------- sector heatmap */
/** Desktop column count (4–6) that leaves the fewest empty cells in the last row; ties → wider. */
export function heatmapCols(n: number): number {
  let best = 6
  for (const c of [6, 5, 4]) if (((-n % c) + c) % c < ((-n % best) + best) % best) best = c
  return best
}

export function SectorHeatmap({ sectors }: { sectors: SectorWave[] }) {
  const t = useT()
  return (
    <ul
      className="grid grid-cols-2 gap-[6px] sm:grid-cols-4 xl:grid-cols-[repeat(var(--hm-cols),minmax(0,1fr))]"
      style={{ '--hm-cols': heatmapCols(sectors.length) } as CSSProperties}
    >
      {sectors.map((s) => {
        const c = scoreColor(s.score)
        const intensity = 10 + Math.abs(s.score - 55) * 0.42
        const ph = PHASES[s.phase]
        return (
          <li key={s.id} className="min-w-0">
            {/* TODO: pass the sector id once /dashboard/sectors accepts a search param. */}
            <Link
              to="/dashboard/sectors"
              aria-label={t('{name}: điểm {score}, {phase}, thay đổi tuần {delta}')
                .replace('{name}', t(s.name))
                .replace('{score}', String(s.score))
                .replace('{phase}', t(ph.label))
                .replace('{delta}', fmtSigned(s.delta))}
              className="flex h-full min-h-[92px] flex-col justify-between p-3 text-left transition-[filter] hover:brightness-125"
              style={{
                background: `color-mix(in srgb, ${c} ${intensity}%, var(--panel-2))`,
                border: `1px solid ${mix(c, 30)}`,
              }}
            >
              <span className="line-clamp-2 text-[12px] leading-tight" title={t(s.name)}>
                {t(s.name)}
              </span>
              <span className="mt-2 flex items-end justify-between gap-2">
                <span
                  className="f-head text-[26px] leading-none tracking-[-0.04em]"
                  style={{ color: c }}
                >
                  {s.score}
                </span>
                <span className="text-right">
                  <span className="f-mono block text-micro" style={{ color: ph.color }}>
                    {t(ph.label)}
                  </span>
                  <span className="num block text-micro" style={{ color: toneColor(s.delta) }}>
                    {fmtSigned(s.delta)} {t('tuần')}
                  </span>
                </span>
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

export function HeatmapLegend() {
  const t = useT()
  return (
    <div className="f-mono mt-4 flex flex-wrap gap-x-4 gap-y-1 text-micro c-subtle">
      <span>
        <span className="c-lime" aria-hidden>
          ■
        </span>{' '}
        ≥ 70 {t('mạnh')}
      </span>
      <span>
        <span className="c-gold" aria-hidden>
          ■
        </span>{' '}
        45–69 {t('trung tính')}
      </span>
      <span>
        <span className="c-coral" aria-hidden>
          ■
        </span>{' '}
        &lt; 45 {t('yếu')}
      </span>
    </div>
  )
}

/* --------------------------------------------------------------- breadth */
export function breadthTitle(b: Breadth) {
  const ratio = b.dec ? b.adv / b.dec : b.adv ? Infinity : 1
  return ratio >= 1.5
    ? 'Số đông đang đồng thuận'
    : ratio >= 1
      ? 'Bên mua nhỉnh hơn'
      : 'Bên bán đang chiếm ưu thế'
}
export function BreadthBody({ b }: { b: Breadth }) {
  const t = useT()
  const total = b.adv + b.dec + b.unch || 1
  const ratio = b.dec ? b.adv / b.dec : 0
  const note =
    ratio >= 1.5
      ? 'đủ rộng để xác nhận xu hướng, không chỉ là nhóm trụ kéo chỉ số.'
      : ratio >= 1
        ? 'bên mua nhỉnh hơn nhưng chưa đủ rộng để xác nhận xu hướng.'
        : 'bên bán áp đảo, nên thận trọng với tín hiệu mua mới.'
  return (
    <>
      <div
        className="bd flex h-3"
        role="img"
        aria-label={t('{adv} mã tăng, {dec} mã giảm, {unch} đứng giá')
          .replace('{adv}', String(b.adv))
          .replace('{dec}', String(b.dec))
          .replace('{unch}', String(b.unch))}
      >
        <span className="bg-lime" style={{ width: `${(b.adv / total) * 100}%` }} />
        <span
          style={{ width: `${(b.unch / total) * 100}%`, background: 'var(--gold)', opacity: 0.8 }}
        />
        <span style={{ width: `${(b.dec / total) * 100}%`, background: 'var(--coral)' }} />
      </div>
      <div className="mt-3 grid grid-cols-3">
        <div>
          <div className="f-mono text-micro c-subtle">{t('TĂNG')}</div>
          <div className="num text-[22px] c-lime">+{b.adv}</div>
        </div>
        <div className="text-center">
          <div className="f-mono text-micro c-subtle">{t('ĐỨNG')}</div>
          <div className="num text-[22px] c-gold">{b.unch}</div>
        </div>
        <div className="text-right">
          <div className="f-mono text-micro c-subtle">{t('GIẢM')}</div>
          <div className="num text-[22px] c-coral">
            {MINUS}
            {b.dec}
          </div>
        </div>
      </div>
      <dl className="bd mt-4 grid grid-cols-2 gap-px" style={{ background: 'var(--line)' }}>
        {(
          [
            ['Trần', b.ceil, 'var(--mint)'],
            ['Sàn', b.floor, 'var(--sky)'],
            ['Đỉnh 52 tuần', b.newHigh, 'var(--lime)'],
            ['Đáy 52 tuần', b.newLow, 'var(--coral)'],
          ] as const
        ).map(([k, v, c]) => (
          <div key={k} className="flex items-baseline justify-between bg-panel px-3 py-2.5">
            <dt className="text-[12px] c-muted">{t(k)}</dt>
            <dd className="num text-[14px]" style={{ color: c }}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[12px] c-muted">
        {t('Tỷ lệ tăng/giảm')} <span className="num c-fg">{ratio.toFixed(2)}</span>, {t(note)}
      </p>
    </>
  )
}

/* ----------------------------------------------------------------- flows */
type FlowKey = 'foreignNet' | 'propNet'
/**
 * 01 §4.2 F-21 "Dòng tiền ngành": Free —, Pro ✔, Max + khối ngoại theo ngành.
 * So Free sees a Pro lock, Pro sees tự doanh, Max also unlocks khối ngoại.
 */
export function FlowsPanel({ sectors, className }: { sectors: SectorWave[]; className?: string }) {
  const { tier } = useHm()
  // flowLock comes from the Gateway: 'pro' = no sector flows, 'max' = no khối ngoại by sector.
  const lock = sectors.find((s) => s.flowLock)?.flowLock
  const pro = tierAtLeast(tier, 'pro') && lock?.upgrade !== 'pro'
  const max = tierAtLeast(tier, 'max') && !lock
  const [pick, setPick] = useState<FlowKey>('foreignNet')
  const key: FlowKey = max ? pick : 'propNet'
  const rows = [...sectors].sort((a, b) => b[key] - a[key])
  const sum = sectors.reduce((a, s) => a + s[key], 0)
  const t = useT()
  const label = t(key === 'foreignNet' ? 'Khối ngoại' : 'Tự doanh')
  return (
    <Panel
      className={className}
      eyebrow={t('06 / DÒNG TIỀN KHỐI NGOẠI & TỰ DOANH')}
      title={t('Tổ chức đang mua gì')}
      right={
        pro ? (
          <Segmented<FlowKey>
            size="sm"
            label={t('Nhà đầu tư')}
            value={key}
            onChange={setPick}
            options={[
              {
                v: 'foreignNet',
                l: t('Khối ngoại'),
                locked: !max,
                lockNote: t('Khối ngoại theo ngành có trong gói Max'),
              },
              { v: 'propNet', l: t('Tự doanh') },
            ]}
          />
        ) : undefined
      }
    >
      {!pro ? (
        <Locked
          plan="pro"
          rows={2}
          cols={3}
          benefit={t('Xem tự doanh mua bán ròng theo từng ngành sau mỗi phiên.')}
        />
      ) : !sectors.length ? (
        <EmptyState
          kind="bars"
          title={t('Chưa có dữ liệu dòng tiền')}
          desc={t('Số liệu mua bán ròng theo ngành sẽ có sau phiên giao dịch.')}
        />
      ) : (
        <>
          <div
            className="f-mono mb-2 flex justify-between pl-[104px] pr-[72px] text-micro c-subtle sm:pl-[128px] sm:pr-[80px]"
            aria-hidden
          >
            <span>
              {MINUS} {t('Bán ròng')}
            </span>
            <span>{t('Mua ròng')} +</span>
          </div>
          <FlowBars
            rows={rows}
            field={key}
            labelKey="short"
            label={`${label} ${t('mua bán ròng theo ngành, tỷ đồng')}`}
          />
          <div className="mt-4 flex justify-between text-[12px] c-muted">
            <span>{t('Tổng phiên (tỷ ₫)')}</span>
            <span className="num" style={{ color: toneColor(sum) }}>
              {fmtSigned(sum, t(' tỷ'))}
            </span>
          </div>
          {!max && (
            <p className="f-mono mt-3 inline-flex items-center gap-1.5 text-micro c-subtle">
              <Lock size={10} aria-hidden /> {t('Khối ngoại theo ngành có trong gói Max.')}
            </p>
          )}
        </>
      )}
    </Panel>
  )
}

/* ----------------------------------------------------------------- brief */
export function BriefList({ items }: { items: string[] }) {
  return (
    <ol className="space-y-4">
      {items.map((b, i) => (
        <li key={i} className="grid grid-cols-[28px_1fr] gap-2">
          <span className="num pt-0.5 text-[12px] c-lime">{String(i + 1).padStart(2, '0')}</span>
          <span className="text-[14px] leading-relaxed">{b}</span>
        </li>
      ))}
    </ol>
  )
}
