/**
 * Radar map (prototype §7.8.3): x = distance to pivot (%), y = volume vs 20-session average,
 * dot colour = sector phase, dot size = early score. Highlighted zones mark "sát pivot"
 * (−3…0%) and "vừa vượt, KL cao" (0…+5%, ≥ 1.4×). Hover / focus shows a tooltip, click opens
 * the stock. Plus "Mới vào radar hôm nay" with a quick alert button.
 *
 * Shows exactly the rows the radar table shows (Free: top 10), so no locked data leaks.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Bell } from 'lucide-react'
import { PHASES, PHASE_ORDER, type PhaseKey } from '../../lib/domain'
import { clamp, fmtPct, mix } from '../../lib/format'
import type { StockRow } from '../../lib/market/types'
import { EmptyState, Panel, Pct } from '../../components/ui'
import { AlertDialog } from '../stocks/AlertDialog'
import { useT } from '../../lib/i18n'

const X0 = -8
const X1 = 6
const Y0 = 0.6
const Y1 = 2.2

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

export function RadarScatter({ rows, onPick }: { rows: StockRow[]; onPick: (s: string) => void }) {
  const t = useT()
  const [ref, w] = useWidth()
  const [hi, setHi] = useState<string | null>(null)
  const h = 340
  const pad = { l: 44, r: 18, t: 18, b: 36 }
  const iw = Math.max(10, w - pad.l - pad.r)
  const ih = h - pad.t - pad.b
  const X = (v: number) => pad.l + ((clamp(v, X0, X1) - X0) / (X1 - X0)) * iw
  const Y = (v: number) => pad.t + ih - ((clamp(v, Y0, Y1) - Y0) / (Y1 - Y0)) * ih
  const pts = rows.filter((r) => r.pivotDist != null) as (StockRow & { pivotDist: number })[]
  const hr = pts.find((r) => r.symbol === hi)
  const ordered = hr ? [...pts.filter((r) => r !== hr), hr] : pts
  return (
    <div ref={ref} className="relative select-none">
      {w > 0 && (
        <svg
          width={w}
          height={h}
          role="group"
          aria-label={t(
            'Bản đồ radar {n} mã: trục ngang khoảng cách tới pivot, trục dọc khối lượng so với trung bình 20 phiên.',
          ).replace('{n}', String(pts.length))}
        >
          <rect x={X(-3)} y={pad.t} width={X(0) - X(-3)} height={ih} fill={mix('var(--lime)', 6)} />
          <rect
            x={X(0)}
            y={Y(Y1)}
            width={X(5) - X(0)}
            height={Y(1.4) - Y(Y1)}
            fill={mix('var(--lime)', 11)}
          />
          <text x={X(-3) + 6} y={pad.t + 13} className="tick" style={{ fill: 'var(--lime-soft)' }}>
            {t('SÁT PIVOT')}
          </text>
          <text x={X(0) + 6} y={pad.t + 13} className="tick" style={{ fill: 'var(--lime-soft)' }}>
            {t('VỪA VƯỢT · KL CAO')}
          </text>
          {[-8, -6, -4, -2, 0, 2, 4, 6].map((v) => (
            <g key={v}>
              <line
                x1={X(v)}
                x2={X(v)}
                y1={pad.t}
                y2={pad.t + ih}
                stroke={`rgba(var(--hl),${v === 0 ? 0.3 : 0.06})`}
                strokeDasharray={v === 0 ? '3 3' : undefined}
              />
              <text x={X(v)} y={h - 18} textAnchor="middle" className="tick">
                {fmtPct(v, 0).replace('±', '')}
              </text>
            </g>
          ))}
          {[0.6, 1, 1.4, 1.8, 2.2].map((v) => (
            <g key={v}>
              <line
                x1={pad.l}
                x2={pad.l + iw}
                y1={Y(v)}
                y2={Y(v)}
                stroke={`rgba(var(--hl),${v === 1 ? 0.22 : 0.06})`}
                strokeDasharray={v === 1 ? '3 3' : undefined}
              />
              <text x={pad.l - 8} y={Y(v) + 3} textAnchor="end" className="tick">
                {v.toFixed(1)}×
              </text>
            </g>
          ))}
          <text x={pad.l + iw} y={h - 4} textAnchor="end" className="tick">
            {t('Khoảng cách tới pivot →')}
          </text>
          {ordered.map((r) => {
            const cx = X(r.pivotDist)
            const cy = Y(r.volX)
            const rad = clamp(4 + (r.early - 40) / 10, 4, 9)
            const active = hi === r.symbol
            return (
              <g
                key={r.symbol}
                tabIndex={0}
                role="button"
                aria-label={`${r.symbol}: ${t('cách pivot')} ${fmtPct(r.pivotDist, 1)}, ${t('khối lượng')} ${r.volX.toFixed(2)}×, ${t('điểm Early')} ${r.early}, ${t('ngành')} ${t(PHASES[r.phase].label)}`}
                className="cursor-pointer"
                onMouseEnter={() => setHi(r.symbol)}
                onMouseLeave={() => setHi(null)}
                onFocus={() => setHi(r.symbol)}
                onBlur={() => setHi(null)}
                onClick={() => onPick(r.symbol)}
                onKeyDown={(e) => e.key === 'Enter' && onPick(r.symbol)}
              >
                <circle cx={cx} cy={cy} r={14} fill="transparent" />
                <circle
                  cx={cx}
                  cy={cy}
                  r={active ? rad + 2 : rad}
                  fill={PHASES[r.phase].color}
                  fillOpacity={active ? 1 : 0.82}
                  stroke="var(--panel)"
                  strokeWidth={2}
                />
                {(r.early >= 84 || active) && (
                  <text
                    x={cx + rad + 5}
                    y={cy + 3.5}
                    className="f-mono"
                    style={{ fontSize: 10.5, fill: 'var(--foreground)' }}
                  >
                    {r.symbol}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      )}
      {hr && (
        <div
          className="bg-pop bd pointer-events-none absolute z-10 min-w-[180px] px-3 py-2"
          style={{
            top: clamp(Y(hr.volX) - 70, 0, h - 110),
            left: clamp(X(hr.pivotDist) + 16, 0, Math.max(0, w - 196)),
          }}
        >
          <div className="flex items-baseline gap-2">
            <span className="f-mono text-[13px]">{hr.symbol}</span>
            <span className="text-micro c-subtle">{t(hr.sector)}</span>
          </div>
          {(
            [
              ['Cách pivot', fmtPct(hr.pivotDist, 1)],
              ['KL / TB20', hr.volX.toFixed(2) + '×'],
              ['RS', String(hr.rs[0])],
              ['Early', String(hr.early)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 text-[12px] leading-[1.6]">
              <span className="c-muted">{t(k)}</span>
              <span className="num">{v}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** "Mới vào radar hôm nay": deterministic — the 3 highest-early rows within ±3% of pivot. */
export function newToday(rows: StockRow[]) {
  return rows
    .filter((r) => r.pivotDist != null && r.pivotDist >= -3 && r.pivotDist <= 3)
    .slice()
    .sort((a, b) => b.early - a.early)
    .slice(0, 3)
}

export function RadarOverview({ rows }: { rows: StockRow[] }) {
  const t = useT()
  const navigate = useNavigate()
  const [phases, setPhases] = useState<PhaseKey[]>(PHASE_ORDER)
  const [alertFor, setAlertFor] = useState<StockRow | null>(null)
  const open = (symbol: string) =>
    void navigate({ to: '/dashboard/stocks/$symbol', params: { symbol: symbol.toLowerCase() } })
  const shown = rows.filter((r) => phases.includes(r.phase))
  const fresh = newToday(rows)
  return (
    <div className="mb-3 grid grid-cols-12 gap-3">
      <Panel
        className="col-span-12 xl:col-span-8"
        eyebrow={t('BẢN ĐỒ RADAR')}
        title={t('{n} mã trong tầm ngắm').replace('{n}', String(shown.length))}
      >
        {shown.length ? (
          <RadarScatter rows={shown} onPick={open} />
        ) : (
          <EmptyState
            title={t('Không có mã nào')}
            desc={t('Bật lại ít nhất một pha ngành bên dưới.')}
          />
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {PHASE_ORDER.map((k) => {
            const on = phases.includes(k)
            return (
              <label
                key={k}
                className="f-mono inline-flex cursor-pointer items-center gap-1.5 text-micro"
                style={{ opacity: on ? 1 : 0.5 }}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => setPhases((x) => (on ? x.filter((y) => y !== k) : [...x, k]))}
                />
                <span
                  aria-hidden
                  className="hm-dot inline-block h-2.5 w-2.5"
                  style={{ background: PHASES[k].color }}
                />
                {t('Ngành')} {t(PHASES[k].label)}
              </label>
            )
          })}
          <span className="f-mono ml-auto text-micro c-subtle">
            {t('Kích thước chấm = điểm Early')}
          </span>
        </div>
      </Panel>
      <Panel
        className="col-span-12 xl:col-span-4"
        eyebrow={t('MỚI VÀO RADAR HÔM NAY')}
        title={`${fresh.length} ${t('mã')}`}
      >
        {fresh.length ? (
          <ul className="space-y-3">
            {fresh.map((r) => (
              <li key={r.symbol} className="grid grid-cols-[1fr_auto] items-start gap-2">
                <button
                  type="button"
                  className="group grid grid-cols-[52px_1fr] items-baseline gap-2 text-left"
                  onClick={() => open(r.symbol)}
                >
                  <span className="f-mono text-[13px] ghv-lime">{r.symbol}</span>
                  <span className="text-[12px] leading-snug c-muted">
                    {t(r.stage)} · {t('cách pivot')} {fmtPct(r.pivotDist ?? 0, 1)} · {t('KL')}{' '}
                    {r.volX.toFixed(2)}× · <Pct v={r.change} />
                  </span>
                </button>
                <button
                  type="button"
                  className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
                  aria-label={`${t('Đặt cảnh báo')} ${r.symbol}`}
                  onClick={() => setAlertFor(r)}
                >
                  <Bell size={13} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] c-muted">{t('Hôm nay chưa có mã nào tiến sát pivot.')}</p>
        )}
        <p className="mt-4 text-[12px] c-muted">
          {t(
            'Breakout đáng tin thường có khối lượng ≥ 1.4× trung bình 20 phiên; dưới 1× là thiếu lực mua.',
          )}
        </p>
      </Panel>
      {alertFor && (
        <AlertDialog
          open
          onClose={() => setAlertFor(null)}
          symbol={alertFor.symbol}
          refPrice={alertFor.pivot ?? alertFor.price}
        />
      )}
    </div>
  )
}
