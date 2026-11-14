/** Small daily candle chart for an expanded row: optional box, horizontal levels, MA50, failed-break marks. */
import { fmtP, fmtPct, mix } from '../../lib/format'
import type { Bar } from '../../lib/market/types'
import { closeVsPoc, pocPrice, volumeProfile, type VolumeProfile } from './accProfile'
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
/** Width of the volume-profile strip on the right edge. */
const PW = 96
const PAD = 10
const MONO = { fontFamily: 'IBM Plex Mono, monospace' }

export function ScrCandles({
  bars,
  n = 90,
  box,
  failsUp = [],
  failsDn = [],
  lines = [],
  profile,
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
  /** Volume profile of the bars from `from` (yyyy-mm-dd) on the right edge, on the chart's price axis. */
  profile?: { from: string; closeLabel?: string; estimateLabel?: string }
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
  const p0 = profile ? boxStart(bars, profile.from) : -1
  const prof = p0 >= 0 ? volumeProfile(bars.slice(p0), lo, hi) : null
  const cw = prof ? W - PW : W
  const bw = cw / seg.length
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
  const svg = (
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
      {prof && profileMarks(prof, y, cw)}
      {lv.map((x, i) => (
        <g key={x.l + i}>
          <line
            x1={0}
            x2={cw}
            y1={y(x.v)}
            y2={y(x.v)}
            stroke={x.c}
            strokeDasharray="5 4"
            strokeWidth={1}
            opacity={0.8}
          />
          <text
            x={i % 2 ? cw - 4 : 4}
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
  if (!prof) return svg
  return (
    <>
      {svg}
      {profileCaption(prof, bars[bars.length - 1].c, profile?.estimateLabel, profile?.closeLabel)}
    </>
  )
}

/** POC figures as HTML under the chart, so they stay readable on phones and reach screen readers. */
function profileCaption(
  p: VolumeProfile,
  close: number,
  estimateLabel?: string,
  closeLabel?: string,
) {
  return (
    <div className="f-mono mt-1 text-micro c-subtle">
      <span className="c-lime" aria-hidden="true">
        ▮{' '}
      </span>
      {estimateLabel && `${estimateLabel} · `}
      POC {fmtP(pocPrice(p))}
      {closeLabel && ` · ${closeLabel} ${fmtPct(closeVsPoc(p, close) * 100, 1)}`}
    </div>
  )
}

/** Strip of horizontal bars (value area brighter, POC lime) plus a dashed POC line. */
function profileMarks(p: VolumeProfile, y: (v: number) => number, cw: number) {
  const max = p.bins[p.poc]
  const yPoc = Math.round(y(pocPrice(p)))
  return (
    <g>
      {p.bins.map((v, i) => {
        if (!(v > 0)) return null
        const top = Math.round(y(p.lo + (i + 1) * p.step))
        const w = Math.max(1, Math.round((v / max) * (PW - 8)))
        return (
          <rect
            key={i}
            x={W - w}
            y={top}
            width={w}
            height={Math.max(1, Math.round(y(p.lo + i * p.step)) - top - 1)}
            fill={
              i === p.poc
                ? 'var(--lime)'
                : i >= p.va[0] && i <= p.va[1]
                  ? 'var(--sky)'
                  : 'var(--muted-foreground)'
            }
            opacity={i === p.poc ? 0.9 : i >= p.va[0] && i <= p.va[1] ? 0.55 : 0.3}
          />
        )
      })}
      <line
        x1={0}
        x2={cw}
        y1={yPoc}
        y2={yPoc}
        stroke="var(--lime)"
        strokeDasharray="2 3"
        opacity={0.7}
      />
    </g>
  )
}
