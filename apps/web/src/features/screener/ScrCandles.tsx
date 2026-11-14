/** Small daily candle chart for an expanded row: optional box, horizontal levels, MA50, failed-break marks. */
import { fmtP, mix } from '../../lib/format'
import type { Bar } from '../../lib/market/types'
import { boxStart, markIndices, scale, sma } from './charts'

export interface CandleLevel {
  v: number
  l: string
  c: string
}
export interface CandleBox {
  /** First bar of the box, yyyy-mm-dd. */
  from: string
  hh: number
  ll: number
  color: string
}

const W = 640
const H = 172
const PAD = 10
const MONO = { fontFamily: 'IBM Plex Mono, monospace' }

export function ScrCandles({
  bars,
  n = 90,
  box,
  failsUp = [],
  failsDn = [],
  lines = [],
  label,
}: {
  bars: Bar[]
  n?: number
  box?: CandleBox
  /** Failed-break dates (yyyy-mm-dd): up marks sit above the high, down marks below the low. */
  failsUp?: string[]
  failsDn?: string[]
  /** Horizontal levels (thousand đồng); levels far from the shown range are skipped. */
  lines?: CandleLevel[]
  label: string
}) {
  const seg = bars.slice(-n)
  if (!seg.length) return null
  const off = bars.length - seg.length
  const ma = sma(
    bars.map((b) => b.c),
    50,
  ).slice(-n)
  const lo0 = Math.min(...seg.map((b) => b.l))
  const hi0 = Math.max(...seg.map((b) => b.h))
  const lv = lines.filter((x) => x.v >= lo0 * 0.9 && x.v <= hi0 * 1.1)
  const lo = Math.min(lo0, ...lv.map((x) => x.v))
  const hi = Math.max(hi0, ...lv.map((x) => x.v))
  const y = scale(lo, hi, H - PAD, PAD)
  const bw = W / seg.length
  const maPath = ma
    .map((v, i) =>
      v == null
        ? ''
        : `${i && ma[i - 1] != null ? 'L' : 'M'}${(i * bw + bw / 2).toFixed(1)} ${y(v).toFixed(1)}`,
    )
    .join(' ')
  const b0 = box ? boxStart(bars, box.from) : -1
  const bx = Math.max(0, b0 - off)
  const marks = [
    ...markIndices(bars, failsUp).map((i) => [i, 'up'] as const),
    ...markIndices(bars, failsDn).map((i) => [i, 'dn'] as const),
  ].filter(([i]) => i >= off)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={label}>
      {box && b0 >= 0 && (
        <rect
          x={bx * bw}
          y={y(box.hh)}
          width={(seg.length - bx) * bw}
          height={y(box.ll) - y(box.hh)}
          fill={mix(box.color, 9)}
          stroke={mix(box.color, 50)}
          strokeDasharray="4 3"
        />
      )}
      {lv.map((x, i) => (
        <g key={x.l + i}>
          <line
            x1={0}
            x2={W}
            y1={y(x.v)}
            y2={y(x.v)}
            stroke={x.c}
            strokeDasharray="5 4"
            strokeWidth={1}
            opacity={0.8}
          />
          <text
            x={i % 2 ? W - 4 : 4}
            textAnchor={i % 2 ? 'end' : 'start'}
            y={y(x.v) - 4}
            fontSize={10}
            fill={x.c}
            style={MONO}
          >
            {x.l} {fmtP(x.v)}
          </text>
        </g>
      ))}
      <path d={maPath} fill="none" stroke="var(--sky)" strokeWidth={1.2} opacity={0.7} />
      {seg.map((b, i) => {
        const col = b.c >= b.o ? 'var(--lime)' : 'var(--coral)'
        const x = i * bw + bw / 2
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={y(b.h)} y2={y(b.l)} stroke={col} strokeWidth={1} />
            <rect
              x={x - bw * 0.32}
              width={bw * 0.64}
              y={y(Math.max(b.o, b.c))}
              height={Math.max(1, Math.abs(y(b.o) - y(b.c)))}
              fill={col}
            />
          </g>
        )
      })}
      {marks.map(([i, dir]) => {
        const x = (i - off) * bw + bw / 2
        const b = bars[i]
        const p =
          dir === 'up'
            ? `M${x - 4} ${y(b.h) - 10} L${x + 4} ${y(b.h) - 10} L${x} ${y(b.h) - 4}Z`
            : `M${x - 4} ${y(b.l) + 10} L${x + 4} ${y(b.l) + 10} L${x} ${y(b.l) + 4}Z`
        return <path key={i + dir} d={p} fill="var(--gold)" />
      })}
    </svg>
  )
}
