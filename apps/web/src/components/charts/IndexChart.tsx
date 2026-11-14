/**
 * Index line chart (prototype §4 `IndexChart`): SVG, CSS-variable colours, hover/keyboard
 * crosshair, optional follow-through-day marker, sr-only monthly table.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Pct } from '../ui'
import { clamp, fmtIdx, fmtPct, mix } from '../../lib/format'
import { useT } from '../../lib/i18n'
import type { SeriesPoint } from '../../lib/market/types'

function useMeasure<T extends HTMLElement>() {
  const ref = useRef<T>(null)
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

interface Point extends SeriesPoint {
  /** 0-based month */
  m: number
  y: number
}

/** `d` is dd/mm; years are walked back from `asOf` (yyyy-mm-dd) so the series can cross a year. */
function withDates(data: SeriesPoint[], asOf?: string): Point[] {
  let year = asOf ? Number(asOf.slice(0, 4)) : new Date().getFullYear()
  const out: Point[] = new Array(data.length)
  let nextMonth = 13
  for (let i = data.length - 1; i >= 0; i--) {
    const m = Number(data[i].d.slice(3, 5)) - 1
    if (m > nextMonth) year -= 1
    nextMonth = m
    out[i] = { ...data[i], m, y: year }
  }
  return out
}

export function IndexChart({
  data,
  height = 260,
  marker,
  asOf,
  change,
  name = 'VNINDEX',
  period = '6 tháng',
}: {
  data: SeriesPoint[]
  height?: number
  /** Index into `data` of the follow-through day (ignored when < 0). */
  marker?: number
  /** yyyy-mm-dd of the last point (meta.asOf). */
  asOf?: string
  /** % change of the last session, shown next to the last value. */
  change?: number
  name?: string
  period?: string
}) {
  const [ref, w] = useMeasure<HTMLDivElement>()
  const t = useT()
  const [hover, setHover] = useState<number | null>(null)
  const gid = 'ixf' + useId().replace(/:/g, '')
  const pts = useMemo(() => withDates(data, asOf), [data, asOf])

  if (pts.length < 2) return null

  const H = height
  const m = { l: 8, r: 48, t: 16, b: 24 }
  const W = Math.max(w, 280)
  const pw = W - m.l - m.r
  const ph = H - m.t - m.b
  const vals = pts.map((d) => d.v)
  const min = Math.floor(Math.min(...vals) / 20) * 20 - 10
  const max = Math.ceil(Math.max(...vals) / 20) * 20 + 10
  const x = (i: number) => m.l + (i / (pts.length - 1)) * pw
  const y = (v: number) => m.t + (1 - (v - min) / (max - min)) * ph
  const d = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.v).toFixed(1)).join(' ')
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4)
  const months = pts
    .map((p, i) => [p, i] as const)
    .filter(([p, i]) => i === 0 || p.m !== pts[i - 1].m)
  const hp = hover != null ? pts[hover] : null
  const first = pts[0]
  const last = pts[pts.length - 1]
  const mk = marker != null && marker >= 0 && marker < pts.length ? marker : null
  const dateOf = (p: Point) => `${p.d}/${p.y}`
  const monthTick = (m: number) => t('T' + (m + 1))
  const total = (last.v / first.v - 1) * 100

  const summary =
    t(
      last.v >= first.v
        ? 'Biểu đồ {name} {period}, từ {from} ngày {d0} lên {to} ngày {d1} ({pct}).'
        : 'Biểu đồ {name} {period}, từ {from} ngày {d0} xuống {to} ngày {d1} ({pct}).',
    )
      .replace('{name}', name)
      .replace('{period}', t(period))
      .replace('{from}', fmtIdx(first.v))
      .replace('{d0}', dateOf(first))
      .replace('{to}', fmtIdx(last.v))
      .replace('{d1}', dateOf(last))
      .replace('{pct}', fmtPct(total, 1)) +
    (mk != null ? ' ' + t('Ngày follow-through {d}.').replace('{d}', pts[mk].d) : '')

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.shiftKey ? 10 : 1
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      setHover((h) =>
        clamp((h ?? pts.length - 1) + (e.key === 'ArrowLeft' ? -step : step), 0, pts.length - 1),
      )
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      setHover(e.key === 'Home' ? 0 : pts.length - 1)
    } else if (e.key === 'Escape') setHover(null)
  }

  return (
    <div ref={ref} className="relative min-w-0">
      <div className="num mb-2 flex h-4 items-baseline gap-3 text-micro c-muted" aria-live="polite">
        {hp ? (
          <>
            <span>{dateOf(hp)}</span>
            <span className="c-fg">{fmtIdx(hp.v)}</span>
          </>
        ) : (
          <>
            <span>{dateOf(last)}</span>
            <span className="c-fg">{fmtIdx(last.v)}</span>
            {change != null && <Pct v={change} />}
          </>
        )}
      </div>
      {w > 0 ? (
        <svg
          width={W}
          height={H}
          role="img"
          aria-label={summary}
          tabIndex={0}
          className="block outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lime)]"
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setHover(
              clamp(
                Math.round(((e.clientX - r.left - m.l) / pw) * (pts.length - 1)),
                0,
                pts.length - 1,
              ),
            )
          }}
        >
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--lime)" stopOpacity=".16" />
              <stop offset="1" stopColor="var(--lime)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke="rgba(var(--hl),.07)" />
              <text x={W - m.r + 6} y={y(t) + 3} className="tick">
                {Math.round(t).toLocaleString('en-US')}
              </text>
            </g>
          ))}
          {months.map(([p, i]) => (
            <text key={i} x={x(i)} y={H - 6} className="tick">
              {monthTick(p.m)}
            </text>
          ))}
          <path
            d={`${d} L${x(pts.length - 1)} ${m.t + ph} L${m.l} ${m.t + ph} Z`}
            fill={`url(#${gid})`}
          />
          <path d={d} fill="none" stroke="var(--lime)" strokeWidth="1.5" />
          {mk != null &&
            (() => {
              const left = x(mk) + 132 > W - m.r
              const bx = left ? x(mk) - 128 : x(mk) + 6
              return (
                <g>
                  <line
                    x1={x(mk)}
                    x2={x(mk)}
                    y1={m.t}
                    y2={m.t + ph}
                    stroke="var(--gold)"
                    strokeDasharray="3 3"
                  />
                  <rect
                    x={x(mk) - 4}
                    y={y(pts[mk].v) - 4}
                    width="8"
                    height="8"
                    fill="var(--gold)"
                  />
                  <rect
                    x={bx}
                    y={m.t + 2}
                    width="122"
                    height="18"
                    fill="var(--background)"
                    stroke={mix('var(--gold)', 50)}
                  />
                  <text x={bx + 6} y={m.t + 14} className="f-mono" fontSize="10" fill="var(--gold)">
                    Follow-through {pts[mk].d}
                  </text>
                </g>
              )
            })()}
          <rect
            x={x(pts.length - 1) - 3}
            y={y(last.v) - 3}
            width="6"
            height="6"
            fill="var(--lime)"
          />
          {hp && hover != null && (
            <g pointerEvents="none">
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={m.t}
                y2={m.t + ph}
                stroke="rgba(var(--hl),.25)"
              />
              <rect
                x={x(hover) - 3}
                y={y(hp.v) - 3}
                width="6"
                height="6"
                fill="var(--foreground)"
              />
              {(() => {
                const prev = hover > 0 ? pts[hover - 1].v : null
                const chg = prev ? (hp.v / prev - 1) * 100 : null
                const bw = 112
                const bh = chg != null ? 50 : 36
                const bx = x(hover) + 10 + bw > W - m.r ? x(hover) - 10 - bw : x(hover) + 10
                const by = clamp(y(hp.v) - bh - 10, m.t, m.t + ph - bh)
                return (
                  <g data-testid="index-tooltip">
                    <rect
                      x={bx}
                      y={by}
                      width={bw}
                      height={bh}
                      fill="var(--background)"
                      stroke="rgba(var(--hl),.2)"
                    />
                    <text x={bx + 8} y={by + 14} className="tick">
                      {dateOf(hp)}
                    </text>
                    <text
                      x={bx + 8}
                      y={by + 30}
                      className="num"
                      fontSize="13"
                      fill="var(--foreground)"
                    >
                      {fmtIdx(hp.v)}
                    </text>
                    {chg != null && (
                      <text
                        x={bx + 8}
                        y={by + 44}
                        className="num"
                        fontSize="11"
                        fill={chg >= 0 ? 'var(--lime)' : 'var(--coral)'}
                      >
                        {fmtPct(chg, 2)}
                      </text>
                    )}
                  </g>
                )
              })()}
            </g>
          )}
        </svg>
      ) : (
        <div style={{ height: H }} aria-hidden />
      )}
      <div className="sr-only">
        <table>
          <caption>
            {name} {t('theo tháng')}
          </caption>
          <tbody>
            {months.map(([p, i]) => (
              <tr key={i}>
                <td>{dateOf(p)}</td>
                <td>{fmtIdx(p.v)}</td>
              </tr>
            ))}
            <tr>
              <td>{dateOf(last)}</td>
              <td>{fmtIdx(last.v)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
