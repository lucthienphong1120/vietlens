/**
 * Hồi & Điều chỉnh (prototype BouncePage 6878): how far a stock fell from its high, how far
 * it bounced off its low, and where it stands against support. The Gateway ranks the pool
 * (top 50) and sends every pool point for the map. Measurements only, no labels (docs/14 §6).
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight } from 'lucide-react'
import { Disclaimer, ErrorState, PageTitle, Panel } from '../../components/ui'
import { MINUS, cx, toneColor } from '../../lib/format'
import { SESSIONS } from '../../lib/domain'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { getBounce } from '../../lib/market/api'
import type { View } from '../../lib/market/types'
import { prefersReducedMotion } from '../../lib/theme'
import { BounceBoard } from './BounceBoard'
import { BounceHistory } from './BounceHistoryPanel'
import { ControlCard, ScrChecks, ScrIntent, ScrLimitBadge, ScrPrice, TempTag } from './QuickParts'
import { ScrCandles } from './ScrCandles'
import { ScrScatter } from './ScrScatter'
import {
  DEFAULT_QF,
  bounceCheckItems,
  bounceQuery,
  fmtR,
  pollMs,
  type BounceResult,
  type BounceRow,
  type QuickFilter,
} from './quick'
import { useDailyBars, useQuick } from './useQuick'

type Sort = BounceResult['sort']
const SORTS: { v: Sort; l: string }[] = [
  { v: 'dip', l: 'Giảm từ đỉnh 1Th' },
  { v: 'strength', l: 'Độ mạnh hồi' },
  { v: 'support', l: 'Gần hỗ trợ' },
]

/** Route loader: the default query (deepest 1-month dip first, whole market). */
export const loadBouncePage = () =>
  getBounce({ data: bounceQuery({ sort: 'dip', qf: DEFAULT_QF }, false) })

function BounceCard({ x, sel, temp }: { x: BounceRow; sel: boolean; temp: boolean }) {
  const t = useT()
  const { bars, failed } = useDailyBars(x.symbol)
  const nums: [string, string][] = [
    ['Từ đỉnh 1Th', fmtR(x.dip.m1)],
    ['Hồi từ đáy 1Th', fmtR(x.bounce.m1)],
    ['Mức hỗ trợ', x.support ? `${x.support.dist.toFixed(1)} ATR` : '—'],
  ]
  // The two swing levels nearest the price
  const lines = x.swings
    .slice()
    .sort((a, b) => Math.abs(a - x.price) - Math.abs(b - x.price))
    .slice(0, 2)
    .map((v) => ({ v, l: t('Mức hỗ trợ'), c: 'var(--gold)' }))
  return (
    <article
      id={`bd-${x.symbol}`}
      className={cx('bd bg-panel w-[78%] shrink-0 snap-start sm:w-auto', sel && 'hm-glow')}
    >
      <header className="flex items-start justify-between gap-2 px-4 pt-3">
        <div>
          <Link
            to="/dashboard/stocks/$symbol"
            params={{ symbol: x.symbol.toLowerCase() }}
            className="f-mono hv-lime text-[20px] c-fg"
          >
            {x.symbol}
          </Link>
          <div className="max-w-[150px] truncate text-[12px] c-subtle">{x.name}</div>
        </div>
        <div className="text-right">
          <ScrPrice row={x} />
          <div className="num text-[12px]" style={{ color: toneColor(x.ret.d1 ?? 0) }}>
            {fmtR(x.ret.d1)}
          </div>
          <ScrLimitBadge ceil5={x.ceil5} floor5={x.floor5} />
        </div>
      </header>
      <dl className="mt-2 grid grid-cols-3 gap-2 px-4">
        {nums.map(([k, v]) => (
          <div key={k}>
            <dt className="f-mono text-micro uppercase tracking-[0.08em] c-subtle">
              {t(k)}
              {temp && <TempTag />}
            </dt>
            <dd className="num text-[15px]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-1 px-2">
        {failed ? (
          <div className="f-mono py-6 text-center text-micro c-subtle">
            {t('Chưa tải được nến')}
          </div>
        ) : (
          <ScrCandles
            bars={bars ?? []}
            n={60}
            lines={lines}
            label={t('Biểu đồ {s} 60 phiên với hỗ trợ').replace('{s}', x.symbol)}
          />
        )}
      </div>
      <div className="bd-t px-4 py-3">
        <ScrChecks items={bounceCheckItems(x)} temp={temp} />
      </div>
      <footer className="bd-t flex justify-end px-4 py-2.5">
        <Link
          to="/dashboard/stocks/$symbol"
          params={{ symbol: x.symbol.toLowerCase() }}
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
          aria-label={`${t('Mở')} ${x.symbol}`}
        >
          <ArrowRight size={12} />
        </Link>
      </footer>
    </article>
  )
}

export function BouncePage({ data }: { data: View<BounceResult> }) {
  const t = useT()
  const { tier, freshEff, session } = useHm()
  const free = tier === 'free'
  const [qf, setQf] = useState<QuickFilter>(DEFAULT_QF)
  const [sort, setSort] = useState<Sort>('dip')
  const [sel, setSel] = useState<string | null>(null)

  const { view, pending, refetch } = useQuick(
    data,
    bounceQuery({ sort, qf }, free),
    (q) => getBounce({ data: q }),
    pollMs('bounce', freshEff, SESSIONS[session].live),
    { live: SESSIONS[session].live, freshEff },
  )
  const result = view.data
  const failed = view.meta.missing.includes('screeners')
  const podium = result.items.slice(0, 3)
  const toggleSector = (id: string) => setQf((q) => ({ ...q, sector: q.sector === id ? '' : id }))
  const pick = (id: string) => {
    setSel(id)
    setTimeout(
      () =>
        document.getElementById(`bd-${id}`)?.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'center',
        }),
      60,
    )
  }

  return (
    <>
      <PageTitle
        eyebrow={t('07 / BỘ LỌC · HỒI & ĐIỀU CHỈNH')}
        title={t('Giảm bao nhiêu, hồi bao nhiêu.')}
        desc={t(
          'Đo mức giảm từ đỉnh, mức hồi từ đáy và khoảng cách tới hỗ trợ theo nhiều kỳ. Chỉ hiện số đo; nhãn chỉ có sau khi qua kiểm định.',
        )}
      />
      <ScrIntent
        q="Nhịp giảm hoặc cú hồi hôm nay sâu tới đâu, đang ở đâu so với hỗ trợ?"
        rhythm="Cuối phiên; trong phiên chỉ giá đổi, số đo là tạm"
        action="Đọc số đo, mở bàn phân tích để lập kế hoạch"
      />
      <ControlCard
        title="Giảm và hồi"
        group={{
          label: 'Xếp theo',
          value: sort,
          onChange: setSort,
          options: SORTS.map((s) => ({ v: s.v, l: t(s.l) })),
        }}
        meta={view.meta}
        intraday={result.intraday}
        qf={qf}
        onQf={(patch) => setQf((q) => ({ ...q, ...patch }))}
        free={free}
        sectorName={result.sectors.find((s) => s.id === qf.sector)?.name}
        onReset={() => {
          setQf(DEFAULT_QF)
          setSort('dip')
        }}
      />

      {failed ? (
        <Panel>
          <ErrorState text={t('Chưa tải được bảng số đo')} onRetry={() => void refetch()} />
        </Panel>
      ) : (
        <div className={cx('transition-opacity', pending && 'opacity-60')}>
          <Panel
            className="mb-3"
            eyebrow={t('BẢN ĐỒ')}
            title={t('Giảm bao nhiêu từ đỉnh, đã hồi bao nhiêu từ đáy')}
          >
            {/* Legend in the body, not `right`: Panel's side slot is shrink-0 and squeezed the title. */}
            <div className="f-mono text-micro c-subtle mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{t('Màu = hồi từ đáy')}:</span>
              {BOUNCE_BANDS.map((b) => (
                <span key={b.label} className="inline-flex items-center gap-1">
                  <span className="inline-block size-2 rounded-full" style={{ background: b.c }} />
                  {b.label}
                </span>
              ))}
              <span>{t('Rỗng = dưới MA200 và MA50 < MA200')}</span>
            </div>
            <ScrScatter
              points={result.points.map((p) => ({
                id: p.symbol,
                x: p.dip,
                y: p.bounce,
                r: 4,
                color: bounceColor(p.bounce),
                hollow: p.downtrend,
              }))}
              sel={sel ?? undefined}
              onPick={pick}
              label={t('Bản đồ: giảm từ đỉnh 1 tháng và hồi từ đáy 1 tháng')}
              height={280}
              x={{
                min: -30,
                max: 0,
                ticks: [-30, -25, -20, -15, -10, -5, 0],
                fmt: (v) => (v ? `${MINUS}${Math.abs(v)}%` : '0'),
                label: `← ${t('Giảm từ đỉnh 1Th')}`,
              }}
              y={{
                min: 0,
                max: 32,
                ticks: [0, 5, 10, 15, 20, 25, 30],
                fmt: (v) => `${v}%`,
                label: t('Hồi từ đáy 1Th'),
              }}
            />
          </Panel>
          <BounceHistory symbol={sel ?? result.items[0]?.symbol ?? null} />
          <div className="scroll-thin mb-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible sm:pb-0">
            {podium.map((x) => (
              <BounceCard key={x.symbol} x={x} sel={sel === x.symbol} temp={result.intraday} />
            ))}
          </div>
          <BounceBoard
            result={result}
            rows={result.items}
            sector={qf.sector}
            sel={sel}
            onSector={toggleSector}
          />
        </div>
      )}
      <Disclaimer className="mt-3" />
    </>
  )
}

// Màu theo % hồi từ đáy: càng hồi mạnh càng nóng.
const BOUNCE_BANDS = [
  { min: 20, c: 'var(--gold)', label: '≥20%' },
  { min: 12, c: 'var(--lime)', label: '12–20%' },
  { min: 6, c: 'var(--mint)', label: '6–12%' },
  { min: 2, c: 'var(--sky)', label: '2–6%' },
  { min: -Infinity, c: 'var(--subtle)', label: '<2%' },
]

function bounceColor(v: number) {
  return BOUNCE_BANDS.find((b) => v >= b.min)!.c
}
