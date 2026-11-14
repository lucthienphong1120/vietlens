/**
 * Generic scatter map used by Tích lũy and Hồi & Điều chỉnh. Fixed 720-wide viewBox that
 * scales with its container. Points: { id, x, y, r, color, hollow?, dim? } in data units.
 */
import { mix } from '../../lib/format'
import { placeLabels, scale } from './charts'

export interface ScatterPoint {
  id: string
  x: number
  y: number
  r: number
  color: string
  /** Hollow dot (panel fill), e.g. a stock below its MA200. */
  hollow?: boolean
  /** Faded and labelled last. */
  dim?: boolean
}
export interface ScatterAxis {
  min: number
  max: number
  ticks: number[]
  fmt: (v: number) => string
  label: string
}
/** Horizontal reference line at `y`. */
export interface ScatterRef {
  l: string
  c: string
  y: number
}

const W = 720
const PL = 44
const PR = 14
const PT = 12
const PB = 34
const MONO = { fontFamily: 'IBM Plex Mono, monospace' }

export function ScrScatter({
  points,
  x,
  y,
  refs = [],
  sel,
  onPick,
  label,
  height = 300,
}: {
  points: ScatterPoint[]
  x: ScatterAxis
  y: ScatterAxis
  refs?: ScatterRef[]
  sel?: string
  onPick?: (id: string) => void
  label: string
  height?: number
}) {
  const H = height
  const sx = scale(x.min, x.max, PL, W - PR)
  const sy = scale(y.min, y.max, H - PB, PT)
  const out = placeLabels(
    points,
    (v) => sx(v),
    (v) => sy(v),
    W,
  )
  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="block h-auto w-full">
        {x.ticks.map((t) => (
          <g key={'x' + t}>
            <line x1={sx(t)} x2={sx(t)} y1={PT} y2={H - PB} stroke="var(--line)" />
            <text
              x={sx(t)}
              y={H - PB + 14}
              fontSize={10}
              textAnchor="middle"
              fill="var(--subtle)"
              style={MONO}
            >
              {x.fmt(t)}
            </text>
          </g>
        ))}
        {y.ticks.map((t) => (
          <g key={'y' + t}>
            <line x1={PL} x2={W - PR} y1={sy(t)} y2={sy(t)} stroke="var(--line)" />
            <text
              x={PL - 6}
              y={sy(t) + 3}
              fontSize={10}
              textAnchor="end"
              fill="var(--subtle)"
              style={MONO}
            >
              {y.fmt(t)}
            </text>
          </g>
        ))}
        {refs.map((r) => (
          <g key={r.l}>
            <line
              x1={PL}
              x2={W - PR}
              y1={sy(r.y)}
              y2={sy(r.y)}
              stroke={r.c}
              strokeDasharray="5 4"
            />
            <text
              x={W - PR - 4}
              y={sy(r.y) - 5}
              fontSize={10}
              textAnchor="end"
              fill={r.c}
              style={MONO}
            >
              {r.l}
            </text>
          </g>
        ))}
        <text x={W - PR} y={H - 4} fontSize={10} textAnchor="end" fill="var(--muted-foreground)">
          {x.label}
        </text>
        <text x={4} y={PT - 2} fontSize={10} fill="var(--muted-foreground)">
          {y.label}
        </text>
        {out.map((p) => {
          const on = sel === p.id
          return (
            <g
              key={p.id}
              className="cursor-pointer"
              onClick={() => onPick?.(p.id)}
              opacity={p.dim ? 0.35 : 1}
              role="button"
              aria-label={`${p.id}: ${x.label} ${x.fmt(p.x)}, ${y.label} ${y.fmt(p.y)}`}
            >
              <circle
                cx={sx(p.x)}
                cy={sy(p.y)}
                r={p.r + (on ? 2 : 0)}
                fill={p.hollow ? 'var(--panel)' : mix(p.color, 70)}
                stroke={p.color}
                strokeWidth={on ? 2.2 : 1.4}
              />
            </g>
          )
        })}
        {out.map((p) => {
          const on = sel === p.id
          if (!p.lab && !on) return null
          return (
            <text
              key={p.id + '-l'}
              x={p.lab ? p.lab.x : sx(p.x) + p.r + 4}
              y={p.lab ? p.lab.y : sy(p.y) + 3.5}
              textAnchor={p.lab ? p.lab.a : 'start'}
              fontSize={10.5}
              fill={on ? 'var(--foreground)' : 'var(--muted-foreground)'}
              opacity={p.dim ? 0.5 : 1}
              pointerEvents="none"
              style={MONO}
            >
              {p.id}
            </text>
          )
        })}
      </svg>
    </div>
  )
}
