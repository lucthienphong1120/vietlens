/**
 * Candlestick chart with MA overlays, pivot line, trade-plan overlay and a
 * volume / RSI / MACD sub-pane. Ported from prototype `CandleChart` (pure SVG,
 * colours via CSS variables so both themes work).
 *
 * Tier rules (01 §4.2, D1):
 *  - EOD history: Free 1 năm, Pro/Max 10 năm (`TIERS[tier].chartYears`). The
 *    synthetic snapshot holds ~5 years, so the longer ranges simply show it all.
 *  - Intraday 1 phút: Max only. Others see a locked segment.
 *  - Free: 3 indicators (MA20, MA50, khối lượng). RSI/MACD are locked.
 *  - The plan overlay is only drawn when the plan is open. Locked plans never
 *    reach this component as numbers (and never appear in aria labels).
 */
import { useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Lock } from 'lucide-react'
import { TIERS, type Tier } from '../../lib/domain'
import { clamp, fmtP, fmtPct, fmtVol, mix } from '../../lib/format'
import { macd, rsi, sma, toWeekly } from '../../lib/market/synthetic'
import type { Bar, TradePlan, View } from '../../lib/market/types'
import { useHm } from '../../lib/hm-state'
import { useI18n, useT } from '../../lib/i18n'
import {
  EmptyState,
  ErrorState,
  Locked,
  Segmented,
  Skeleton,
  SkeletonBlock,
  Tabs,
  type SegOption,
} from '../ui'

export type ChartRange = '3M' | '6M' | '1Y' | '5Y' | '10Y' | '1m'
type Indicator = 'vol' | 'rsi' | 'macd'

const RANGES: { v: ChartRange; l: string; years: number; n?: number; weekly?: boolean }[] = [
  { v: '3M', l: '3M', years: 0.25, n: 63 },
  { v: '6M', l: '6M', years: 0.5, n: 126 },
  { v: '1Y', l: '1Y', years: 1, n: 250 },
  { v: '5Y', l: '5Y', years: 5, weekly: true },
  { v: '10Y', l: '10Y', years: 10, weekly: true },
]
/** Indicators open to Free (01 §4.2: "3 chỉ báo"): MA20, MA50 and volume. */
const FREE_INDICATORS: Indicator[] = ['vol']

export type PlanState = 'open' | 'locked' | 'none'

/** Callback-ref measure: re-attaches when the measured node remounts (range switches). */
function useMeasure<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    if (!el) return
    setW(el.clientWidth)
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, w] as const
}

interface IntradayState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  bars: Bar[]
}

export function CandleChart({
  symbol,
  bars,
  pivot,
  tier,
  plan,
  planState,
  loadIntraday,
}: {
  symbol: string
  /** Daily EOD bars, oldest first. */
  bars: Bar[]
  pivot: number | null
  tier: Tier
  /** Only pass a plan when `planState === 'open'`. */
  plan: TradePlan | null
  planState: PlanState
  loadIntraday?: () => Promise<View<Bar[]>>
}) {
  const { upgrade } = useHm()
  const tr = useT()
  const [range, setRange] = useState<ChartRange>('6M')
  const [ind, setInd] = useState<Indicator>('vol')
  const [hover, setHover] = useState<number | null>(null)
  const [ref, w] = useMeasure<HTMLDivElement>()
  const [intra, setIntra] = useState<IntradayState>({ status: 'idle', bars: [] })
  const years = TIERS[tier].chartYears
  const intradayOk = TIERS[tier].intraday !== '—'
  const indLocked = (i: Indicator) => tier === 'free' && !FREE_INDICATORS.includes(i)

  // A tier downgrade (demo switch) must not leave a locked range selected.
  useEffect(() => {
    const r = RANGES.find((x) => x.v === range)
    if ((r && r.years > years) || (range === '1m' && !intradayOk)) setRange('6M')
  }, [range, years, intradayOk])

  const fetchIntraday = () => {
    if (!loadIntraday) {
      setIntra({ status: 'error', bars: [] })
      return
    }
    setIntra({ status: 'loading', bars: [] })
    loadIntraday()
      .then((v) =>
        setIntra({ status: v.meta.missing.includes('bars') ? 'error' : 'ready', bars: v.data }),
      )
      .catch(() => setIntra({ status: 'error', bars: [] }))
  }
  useEffect(() => {
    if (range === '1m' && intradayOk && intra.status === 'idle') fetchIntraday()
  }, [range, intradayOk])

  const weekly = RANGES.find((r) => r.v === range)?.weekly ?? false
  const { rows, ma20, ma50, r14, md } = useMemo(() => {
    const cfg = RANGES.find((r) => r.v === range)
    const src = range === '1m' ? intra.bars : weekly ? toWeekly(bars) : bars
    const c = src.map((k) => k.c)
    const a20 = sma(c, 20)
    const a50 = sma(c, 50)
    const rs = rsi(c)
    const mc = macd(c)
    const want =
      range === '1m' ? src.length : weekly ? Math.round((cfg?.years ?? 1) * 52) : (cfg?.n ?? 126)
    const s0 = Math.max(0, src.length - want)
    return {
      rows: src.slice(s0),
      ma20: a20.slice(s0),
      ma50: a50.slice(s0),
      r14: rs.slice(s0),
      md: { m: mc.m.slice(s0), s: mc.s.slice(s0), h: mc.h.slice(s0) },
    }
  }, [bars, intra.bars, range, weekly])

  const rangeOptions: SegOption<ChartRange>[] = [
    ...RANGES.map((r) => ({
      v: r.v,
      l: r.l,
      locked: r.years > years,
      lockNote: tr('Gói Pro: lịch sử 10 năm EOD'),
    })),
    {
      v: '1m',
      l: tr('1 phút'),
      locked: !intradayOk,
      lockNote: tr('Gói Max: nến intraday 1 phút'),
    },
  ]

  const showPlan = planState === 'open' && plan != null
  const n = rows.length
  const W = Math.max(w, 240)
  const m = { l: 6, r: 52, t: 10, b: 4 }
  const H1 = w > 0 && w < 600 ? 240 : 320
  const H2 = 84

  const header = (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <Readout row={n ? rows[hover ?? n - 1] : null} intraday={range === '1m'} />
      <Segmented
        size="sm"
        label={tr('Khung thời gian')}
        options={rangeOptions}
        value={range}
        onChange={setRange}
      />
    </div>
  )
  const tierNote =
    tier === 'free' ? (
      <TierNote
        text="Gói Free: lịch sử 1 năm và 3 chỉ báo (MA20, MA50, khối lượng). Pro mở 10 năm EOD và toàn bộ chỉ báo."
        cta="Nâng cấp Pro"
        onClick={() => upgrade('pro')}
      />
    ) : !intradayOk ? (
      <TierNote
        text="Nến intraday 1 phút có ở gói Max."
        cta="Nâng cấp Max"
        onClick={() => upgrade('max')}
      />
    ) : null

  if (range === '1m' && intra.status !== 'ready') {
    return (
      <div>
        {header}
        <div style={{ minHeight: H1 }} className="flex flex-col justify-center">
          {intra.status === 'error' ? (
            <ErrorState text="Chưa tải được nến 1 phút" onRetry={fetchIntraday} lines={4} />
          ) : (
            <SkeletonBlock lines={6} />
          )}
        </div>
        {tierNote}
      </div>
    )
  }
  if (n < 2) {
    return (
      <div>
        {header}
        <EmptyState
          kind="bars"
          title={tr(range === '1m' ? 'Chưa có nến 1 phút' : 'Chưa có dữ liệu giá')}
          desc={
            range === '1m'
              ? tr('Phiên hiện tại chưa có dữ liệu intraday cho mã này.')
              : `${tr('Chưa có lịch sử giá cho')} ${symbol}.`
          }
        />
        {tierNote}
      </div>
    )
  }

  const pw = W - m.l - m.r
  const ph = H1 - m.t - m.b
  const step = pw / n
  const bw = Math.max(1, step * 0.62)
  const lows = rows.map((k) => k.l)
  const highs = rows.map((k) => k.h)
  const extra = [pivot, ...(showPlan ? [plan.stop, plan.zoneHi, plan.t1] : [])].filter(
    (v): v is number => v != null,
  )
  const lo = Math.min(...lows, ...extra) * 0.985
  const hi = Math.max(...highs, ...extra) * 1.015
  const x = (i: number) => m.l + i * step + step / 2
  const y = (v: number) => m.t + (1 - (v - lo) / (hi - lo)) * ph
  const inRange = (v: number) => v > lo && v < hi
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 5)
  const line = (arr: (number | null)[]) =>
    arr
      .map((v, i) =>
        v == null ? '' : (arr[i - 1] == null ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(v).toFixed(1),
      )
      .join(' ')
  const last = rows[n - 1]
  const vmax = Math.max(...rows.map((r) => r.v)) || 1
  const labels = rows
    .map((r, i) => [r, i] as const)
    .filter(([r, i]) => i > 0 && (weekly ? r.y !== rows[i - 1].y : r.m !== rows[i - 1].m))
  const zoneX = x(Math.max(0, n - Math.min(n, weekly ? 6 : 24)))
  const hiN = Math.max(...highs)
  const loN = Math.min(...lows)
  const rangeLabel = range === '1m' ? tr('1 phút') : range

  const move = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setHover(clamp(Math.floor((e.clientX - r.left - m.l) / step), 0, n - 1))
  }
  const key = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End')
      return
    e.preventDefault()
    const cur = hover ?? n - 1
    setHover(
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? n - 1
          : clamp(cur + (e.key === 'ArrowLeft' ? -1 : 1), 0, n - 1),
    )
  }

  // Text summary for screen readers. Plan numbers only when the plan is open.
  const aria = [
    tr(
      weekly
        ? 'Biểu đồ nến {symbol} khung {range} (nến tuần), {n} nến.'
        : 'Biểu đồ nến {symbol} khung {range}, {n} nến.',
    )
      .replace('{symbol}', symbol)
      .replace('{range}', rangeLabel)
      .replace('{n}', String(n)),
    tr('Đóng cửa gần nhất {close}, cao nhất {high}, thấp nhất {low}.')
      .replace('{close}', fmtP(last.c))
      .replace('{high}', fmtP(hiN))
      .replace('{low}', fmtP(loN)),
    pivot != null ? `Pivot ${fmtP(pivot)}.` : '',
    showPlan
      ? tr('Vùng mua {lo} đến {hi}, dừng lỗ {stop}, mục tiêu 1 {t1}, mục tiêu 2 {t2}.')
          .replace('{lo}', fmtP(plan.zoneLo))
          .replace('{hi}', fmtP(plan.zoneHi))
          .replace('{stop}', fmtP(plan.stop))
          .replace('{t1}', fmtP(plan.t1))
          .replace('{t2}', fmtP(plan.t2))
      : '',
    tr('Dùng phím mũi tên trái, phải để xem từng nến.'),
  ]
    .filter(Boolean)
    .join(' ')

  const tag = (v: number, fill: string, text: string, outline?: boolean) => (
    <g>
      <rect
        x={W - m.r}
        y={y(v) - 8}
        width={m.r}
        height={16}
        style={outline ? { fill: 'var(--background)', stroke: fill } : { fill }}
      />
      <text
        x={W - m.r + 4}
        y={y(v) + 3.5}
        className="f-mono"
        fontSize="10"
        style={{ fill: outline ? fill : 'var(--background)' }}
      >
        {text}
      </text>
    </g>
  )

  return (
    <div>
      {header}
      <div className="f-mono mb-2 flex flex-wrap gap-x-4 gap-y-1 text-micro c-muted">
        <LegendSwatch color="var(--lime)">MA20</LegendSwatch>
        <LegendSwatch color="var(--sky)">MA50</LegendSwatch>
        {pivot != null && (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className="w-3 border-t border-dashed"
              style={{ borderColor: 'var(--gold)' }}
            />
            Pivot {fmtP(pivot)}
          </span>
        )}
        {planState === 'open' ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-2 w-3"
                style={{ background: mix('var(--lime)', 22) }}
              />
              {tr('Vùng mua')}
            </span>
            <LegendSwatch color="var(--coral)">{tr('Dừng lỗ')}</LegendSwatch>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="w-3 border-t border-dashed"
                style={{ borderColor: 'var(--mint)' }}
              />
              {tr('Mục tiêu')}
            </span>
          </>
        ) : planState === 'locked' ? (
          <span className="inline-flex items-center gap-1.5 c-subtle">
            <Lock size={9} aria-hidden />
            {tr('Vùng mua, dừng lỗ, mục tiêu · gói Pro')}
          </span>
        ) : (
          <span className="c-subtle">{tr('Chưa có kế hoạch giao dịch')}</span>
        )}
      </div>
      <div ref={ref} className="relative">
        {w > 0 ? (
          <svg
            width={W}
            height={H1}
            onMouseMove={move}
            onMouseLeave={() => setHover(null)}
            onKeyDown={key}
            onBlur={() => setHover(null)}
            tabIndex={0}
            role="img"
            aria-label={aria}
            className="block outline-offset-2"
          >
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={m.l}
                  x2={W - m.r}
                  y1={y(t)}
                  y2={y(t)}
                  style={{ stroke: 'rgba(var(--hl),.06)' }}
                />
                <text x={W - m.r + 6} y={y(t) + 3} className="tick">
                  {fmtP(t)}
                </text>
              </g>
            ))}
            {labels.map(([, i]) => (
              <line
                key={i}
                x1={x(i)}
                x2={x(i)}
                y1={m.t}
                y2={H1 - m.b}
                style={{ stroke: 'rgba(var(--hl),.04)' }}
              />
            ))}
            {showPlan && (
              <g>
                <rect
                  x={zoneX}
                  y={y(plan.zoneHi)}
                  width={W - m.r - zoneX}
                  height={Math.max(2, y(plan.zoneLo) - y(plan.zoneHi))}
                  fillOpacity=".09"
                  style={{ fill: 'var(--lime)' }}
                />
                {[plan.t1, plan.t2].map((t, i) =>
                  inRange(t) ? (
                    <g key={i}>
                      <line
                        x1={zoneX}
                        x2={W - m.r}
                        y1={y(t)}
                        y2={y(t)}
                        strokeDasharray="3 4"
                        style={{ stroke: 'var(--mint)' }}
                      />
                      <text
                        x={zoneX + 6}
                        y={y(t) - 5}
                        className="f-mono"
                        fontSize="9.5"
                        style={{ fill: 'var(--mint)' }}
                      >
                        {tr(i ? 'MỤC TIÊU 2' : 'MỤC TIÊU 1')}
                      </text>
                      {tag(t, 'var(--mint)', fmtP(t), true)}
                    </g>
                  ) : null,
                )}
                <line
                  x1={zoneX}
                  x2={W - m.r}
                  y1={y(plan.stop)}
                  y2={y(plan.stop)}
                  strokeWidth="1.2"
                  style={{ stroke: 'var(--coral)' }}
                />
                {tag(plan.stop, 'var(--coral)', fmtP(plan.stop))}
                <text
                  x={zoneX + 6}
                  y={y(plan.stop) - 5}
                  className="f-mono"
                  fontSize="9.5"
                  style={{ fill: 'var(--coral)' }}
                >
                  {tr('DỪNG LỖ')} {fmtPct(plan.stopPct, 1)}
                </text>
                <text
                  x={zoneX + 6}
                  y={y(plan.zoneHi) + 12}
                  className="f-mono"
                  fontSize="9.5"
                  style={{ fill: 'var(--lime)' }}
                >
                  {tr('VÙNG MUA')}
                </text>
              </g>
            )}
            {pivot != null && (
              <g>
                <line
                  x1={m.l}
                  x2={W - m.r}
                  y1={y(pivot)}
                  y2={y(pivot)}
                  strokeDasharray="5 4"
                  style={{ stroke: 'var(--gold)' }}
                />
                {tag(pivot, 'var(--gold)', fmtP(pivot), true)}
              </g>
            )}
            {rows.map((r, i) => {
              const up = r.c >= r.o
              const col = up ? 'var(--lime)' : 'var(--coral)'
              const top = y(Math.max(r.o, r.c))
              const bh = Math.max(1, Math.abs(y(r.o) - y(r.c)))
              return (
                <g key={i}>
                  <line
                    x1={x(i)}
                    x2={x(i)}
                    y1={y(r.h)}
                    y2={y(r.l)}
                    strokeOpacity=".8"
                    style={{ stroke: col }}
                  />
                  <rect
                    x={x(i) - bw / 2}
                    y={top}
                    width={bw}
                    height={bh}
                    strokeWidth={up ? 0 : 1}
                    style={{ fill: up ? col : 'var(--background)', stroke: col }}
                  />
                </g>
              )
            })}
            <path d={line(ma50)} fill="none" strokeWidth="1.2" style={{ stroke: 'var(--sky)' }} />
            <path
              d={line(ma20)}
              fill="none"
              strokeWidth="1.2"
              strokeOpacity=".9"
              style={{ stroke: 'var(--lime)' }}
            />
            {tag(last.c, last.c >= last.o ? 'var(--lime)' : 'var(--coral)', fmtP(last.c))}
            {hover != null && (
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={m.t}
                y2={H1}
                strokeDasharray="2 3"
                pointerEvents="none"
                style={{ stroke: 'rgba(var(--hl),.25)' }}
              />
            )}
          </svg>
        ) : (
          <Skeleton h={H1} />
        )}
        <div className="mt-2">
          <Tabs
            label={tr('Chỉ báo phụ')}
            value={ind}
            onChange={setInd}
            tabs={(
              [
                { v: 'vol', l: tr('Khối lượng') },
                { v: 'rsi', l: 'RSI 14' },
                { v: 'macd', l: 'MACD 12·26·9' },
              ] as { v: Indicator; l: string }[]
            ).map((t) => ({
              v: t.v,
              l: indLocked(t.v) ? (
                <span className="inline-flex items-center gap-1">
                  <Lock size={9} aria-label={tr('Bị khóa')} />
                  {t.l}
                </span>
              ) : (
                t.l
              ),
            }))}
          />
        </div>
        {indLocked(ind) ? (
          <div className="mt-2">
            <Locked
              rows={1}
              cols={4}
              benefit="Gói Free dùng 3 chỉ báo: MA20, MA50 và khối lượng. Gói Pro mở RSI, MACD và toàn bộ chỉ báo."
            />
          </div>
        ) : w > 0 ? (
          <SubPane
            ind={ind}
            W={W}
            H2={H2}
            m={m}
            x={x}
            bw={bw}
            rows={rows}
            vmax={vmax}
            r14={r14}
            md={md}
          />
        ) : (
          <Skeleton h={H2} className="mt-2" />
        )}
        <div className="num mt-1 flex justify-between pr-[52px] text-micro c-subtle" aria-hidden>
          {labels
            .filter((_, i, a) => i % (Math.ceil(a.length / 6) || 1) === 0)
            .map(([r, i]) => (
              <span key={i}>
                {weekly
                  ? r.y
                  : tr('T{m}/{yy}')
                      .replace('{m}', String(r.m + 1))
                      .replace('{yy}', String(r.y).slice(2))}
              </span>
            ))}
        </div>
      </div>
      {tierNote}
    </div>
  )
}

function SubPane({
  ind,
  W,
  H2,
  m,
  x,
  bw,
  rows,
  vmax,
  r14,
  md,
}: {
  ind: Indicator
  W: number
  H2: number
  m: { l: number; r: number }
  x: (i: number) => number
  bw: number
  rows: Bar[]
  vmax: number
  r14: (number | null)[]
  md: { m: number[]; s: number[]; h: number[] }
}) {
  const n = rows.length
  const lastRsi = r14[n - 1]
  const t = useT()
  const label =
    ind === 'vol'
      ? t('Khối lượng giao dịch, phiên gần nhất {last}, cao nhất {max}.')
          .replace('{last}', fmtVol(rows[n - 1].v))
          .replace('{max}', fmtVol(vmax))
      : ind === 'rsi'
        ? `RSI 14: ${lastRsi == null ? t('chưa đủ dữ liệu') : lastRsi.toFixed(0)}.`
        : t('MACD {macd}, đường tín hiệu {signal}.')
            .replace('{macd}', md.m[n - 1]?.toFixed(2) ?? '')
            .replace('{signal}', md.s[n - 1]?.toFixed(2) ?? '')
  return (
    <svg width={W} height={H2} className="mt-2 block" role="img" aria-label={label}>
      {ind === 'vol' && (
        <g>
          {rows.map((r, i) => {
            const h = (r.v / vmax) * (H2 - 14)
            return (
              <rect
                key={i}
                x={x(i) - bw / 2}
                y={H2 - h}
                width={bw}
                height={h}
                fillOpacity={i === n - 1 ? 0.95 : 0.4}
                style={{ fill: r.c >= r.o ? 'var(--lime)' : 'var(--coral)' }}
              />
            )
          })}
          <text x={W - m.r + 6} y={12} className="tick">
            {fmtVol(vmax)}
          </text>
        </g>
      )}
      {ind === 'rsi' && (
        <g>
          {[30, 50, 70].map((lv) => (
            <g key={lv}>
              <line
                x1={m.l}
                x2={W - m.r}
                y1={H2 - (lv / 100) * H2}
                y2={H2 - (lv / 100) * H2}
                strokeDasharray={lv === 50 ? undefined : '3 3'}
                style={{ stroke: lv === 50 ? 'rgba(var(--hl),.08)' : 'rgba(var(--hl),.16)' }}
              />
              <text x={W - m.r + 6} y={H2 - (lv / 100) * H2 + 3} className="tick">
                {lv}
              </text>
            </g>
          ))}
          <path
            d={r14
              .map((v, i) =>
                v == null
                  ? ''
                  : (r14[i - 1] == null ? 'M' : 'L') +
                    x(i).toFixed(1) +
                    ' ' +
                    (H2 - (v / 100) * H2).toFixed(1),
              )
              .join(' ')}
            fill="none"
            strokeWidth="1.2"
            style={{ stroke: 'var(--mint)' }}
          />
        </g>
      )}
      {ind === 'macd' &&
        (() => {
          const mx = Math.max(...md.m.map(Math.abs), ...md.h.map(Math.abs)) || 1
          const yy = (v: number) => H2 / 2 - (v / mx) * (H2 / 2 - 4)
          return (
            <g>
              <line
                x1={m.l}
                x2={W - m.r}
                y1={H2 / 2}
                y2={H2 / 2}
                style={{ stroke: 'rgba(var(--hl),.12)' }}
              />
              {md.h.map((v, i) => (
                <rect
                  key={i}
                  x={x(i) - bw / 2}
                  y={Math.min(yy(v), H2 / 2)}
                  width={bw}
                  height={Math.abs(yy(v) - H2 / 2)}
                  fillOpacity=".45"
                  style={{ fill: v >= 0 ? 'var(--lime)' : 'var(--coral)' }}
                />
              ))}
              <path
                d={md.m
                  .map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + yy(v).toFixed(1))
                  .join(' ')}
                fill="none"
                strokeWidth="1.1"
                style={{ stroke: 'var(--sky)' }}
              />
              <path
                d={md.s
                  .map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + yy(v).toFixed(1))
                  .join(' ')}
                fill="none"
                strokeWidth="1.1"
                style={{ stroke: 'var(--gold)' }}
              />
            </g>
          )
        })()}
    </svg>
  )
}

function Readout({ row, intraday }: { row: Bar | null; intraday: boolean }) {
  const { t, lang } = useI18n()
  const en = lang === 'en'
  if (!row)
    return <span className="num text-micro c-subtle">{intraday ? t('Intraday 1 phút') : '—'}</span>
  return (
    <div className="num flex flex-wrap gap-x-3 gap-y-1 text-micro c-muted">
      <span className="c-fg">
        {row.d}/{row.y}
      </span>
      <span>
        {en ? 'O' : 'M'} <span className="c-fg">{fmtP(row.o)}</span>
      </span>
      <span>
        {en ? 'H' : 'C'} <span className="c-fg">{fmtP(row.h)}</span>
      </span>
      <span>
        {en ? 'L' : 'T'} <span className="c-fg">{fmtP(row.l)}</span>
      </span>
      <span>
        {en ? 'C' : 'Đ'}{' '}
        <span style={{ color: row.c >= row.o ? 'var(--lime)' : 'var(--coral)' }}>
          {fmtP(row.c)}
        </span>
      </span>
      <span>
        {en ? 'V' : 'KL'} <span className="c-fg">{fmtVol(row.v)}</span>
      </span>
    </div>
  )
}

function LegendSwatch({ color, children }: { color: string; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="h-[2px] w-3" style={{ background: color }} />
      {children}
    </span>
  )
}

function TierNote({ text, cta, onClick }: { text: string; cta: string; onClick: () => void }) {
  const t = useT()
  return (
    <p className="f-mono mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-micro c-subtle">
      <Lock size={10} aria-hidden />
      <span>{t(text)}</span>
      <button type="button" className="c-lime hover:underline" onClick={onClick}>
        {t(cta)}
      </button>
    </p>
  )
}
