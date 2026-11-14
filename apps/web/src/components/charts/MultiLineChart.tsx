/**
 * Multi-series line chart (prototype §7.5 `MultiLineChart`): one shared y-axis (never
 * dual-axis), 2px lines, end markers with a panel-colour ring, de-collided direct labels,
 * crosshair tooltip on hover/focus (← → keys), auto-thinned x labels and an sr-only table.
 * Colours come from CSS variables (`--s1…--s4` for compared entities).
 */
import { useEffect, useRef, useState } from 'react'
import { useT } from '../../lib/i18n'
import { clamp } from '../../lib/format'

export interface LineSeries {
  key: string
  label: string
  /** CSS colour, usually `var(--sN)`. */
  color: string
  values: number[]
}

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

export function niceStep(span: number, n: number) {
  const raw = span / n
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / p
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p
}

export function MultiLineChart({
  labels,
  series,
  height = 280,
  fmt = (v) => v.toFixed(0),
  baseline,
  unit = '',
  title,
  endLabels = true,
}: {
  labels: string[]
  series: LineSeries[]
  height?: number
  fmt?: (v: number) => string
  /** Dashed reference line (e.g. 100 for indexed series). */
  baseline?: number
  unit?: string
  /** Accessible name; defaults to a generated description. */
  title?: string
  /** Name each line at its end; turn off when a SeriesKey legend sits above the chart. */
  endLabels?: boolean
}) {
  const [ref, w] = useMeasure<HTMLDivElement>()
  const [hi, setHi] = useState<number | null>(null)
  const t = useT()
  const pad = { l: 46, r: endLabels ? 64 : 14, t: 16, b: 28 }
  const all = series.flatMap((s) => s.values)
  let lo = Math.min(...all, baseline ?? Infinity)
  let top = Math.max(...all, baseline ?? -Infinity)
  const span0 = top - lo || 1
  lo -= span0 * 0.08
  top += span0 * 0.08
  const step = niceStep(top - lo, 4)
  const ticks: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= top; v += step) ticks.push(+v.toFixed(6))
  const iw = Math.max(10, w - pad.l - pad.r)
  const ih = height - pad.t - pad.b
  const n = labels.length
  const X = (i: number) => pad.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1))
  const Y = (v: number) => pad.t + ih - ((v - lo) / (top - lo)) * ih
  const ends = series
    .map((s) => ({ key: s.key, y: Y(s.values[n - 1]), label: s.label }))
    .sort((a, b) => a.y - b.y)
  for (let i = 1; i < ends.length; i++)
    if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 58))))
  const rows =
    hi == null ? [] : series.map((s) => ({ ...s, v: s.values[hi] })).sort((a, b) => b.v - a.v)
  const name =
    title ??
    t('Biểu đồ {n} đường, {from} đến {to}. Dùng phím mũi tên để xem từng kỳ.')
      .replace('{n}', String(series.length))
      .replace('{from}', labels[0])
      .replace('{to}', labels[n - 1])
  return (
    <div ref={ref} className="relative select-none">
      {w > 0 && (
        <svg
          width={w}
          height={height}
          role="img"
          tabIndex={0}
          aria-label={name}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setHi(clamp(Math.round(((e.clientX - rect.left - pad.l) / iw) * (n - 1)), 0, n - 1))
          }}
          onMouseLeave={() => setHi(null)}
          onBlur={() => setHi(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') setHi((h) => (h == null ? 0 : Math.min(n - 1, h + 1)))
            if (e.key === 'ArrowLeft') setHi((h) => (h == null ? n - 1 : Math.max(0, h - 1)))
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={pad.l}
                x2={pad.l + iw}
                y1={Y(t)}
                y2={Y(t)}
                stroke={`rgba(var(--hl),${t === baseline ? 0.28 : 0.07})`}
                strokeDasharray={t === baseline ? '3 3' : undefined}
              />
              <text x={pad.l - 8} y={Y(t) + 3} textAnchor="end" className="tick">
                {fmt(t)}
              </text>
            </g>
          ))}
          {labels.map((l, i) => {
            if (i % every && i !== n - 1) return null
            if (i !== n - 1 && n - 1 - i < every * 0.6) return null
            return (
              <text key={l + i} x={X(i)} y={height - 8} textAnchor="middle" className="tick">
                {l}
              </text>
            )
          })}
          {hi != null && (
            <line x1={X(hi)} x2={X(hi)} y1={pad.t} y2={pad.t + ih} stroke="rgba(var(--hl),.28)" />
          )}
          {series.map((s) => (
            <path
              key={s.key}
              d={s.values
                .map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`)
                .join('')}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {series.map((s) => (
            <circle
              key={s.key}
              cx={X(hi ?? n - 1)}
              cy={Y(s.values[hi ?? n - 1])}
              r={4}
              fill={s.color}
              stroke="var(--panel)"
              strokeWidth={2}
            />
          ))}
          {endLabels &&
            ends.map((e) => (
              <text
                key={e.key}
                x={pad.l + iw + 10}
                y={e.y + 3.5}
                className="f-mono"
                style={{ fontSize: 10.5, fill: 'var(--foreground)' }}
              >
                {e.label}
              </text>
            ))}
        </svg>
      )}
      {hi != null && (
        <div
          className="bg-pop bd pointer-events-none absolute z-10 min-w-[150px] px-3 py-2"
          style={{ top: 8, left: clamp(X(hi) + 12, 0, Math.max(0, w - 170)) }}
        >
          <div className="f-mono mb-1 text-micro c-subtle">{labels[hi]}</div>
          {rows.map((r) => (
            <div key={r.key} className="flex items-center gap-2 text-[12px] leading-[1.6]">
              <span aria-hidden className="h-[2px] w-3" style={{ background: r.color }} />
              <span className="f-mono">{r.label}</span>
              <span className="num ml-auto pl-3">
                {fmt(r.v)}
                {unit}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="sr-only">
        <table>
          <caption>{name}</caption>
          <thead>
            <tr>
              <th>{t('Kỳ')}</th>
              {series.map((s) => (
                <th key={s.key}>{s.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((l, i) => (
              <tr key={l + i}>
                <td>{l}</td>
                {series.map((s) => (
                  <td key={s.key}>
                    {fmt(s.values[i])}
                    {unit}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Legend for MultiLineChart (always shown for ≥ 2 series). */
export function SeriesKey({ items }: { items: { key: string; label: string; color: string }[] }) {
  const t = useT()
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label={t('Chú giải')}>
      {items.map((it) => (
        <span key={it.key} className="f-mono inline-flex items-center gap-1.5 text-micro">
          <span aria-hidden className="h-[3px] w-3.5" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  )
}
