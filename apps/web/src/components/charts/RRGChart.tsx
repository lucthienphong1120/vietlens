/**
 * Relative Rotation Graph (prototype `RRGChart`). Pure SVG, colours through CSS
 * variables so both themes work. `anim` is a fractional week offset (12 → 0) used
 * by the replay animation; `tail` is the number of past weeks drawn behind each node.
 * Tail index 0 = current week (see SectorWave.tail).
 */
import { useMemo, type KeyboardEvent } from 'react'
import { useI18n } from '../../lib/i18n'
import { PHASES, phaseOf, type PhaseKey } from '../../lib/domain'
import { clamp } from '../../lib/format'
import type { SectorWave } from '../../lib/market/types'

/** The fields the chart reads; ticker points fit without the sector-only ones. */
export type RRGPoint = Pick<SectorWave, 'id' | 'name' | 'short' | 'phase' | 'rs' | 'mom' | 'tail'>

const VW = 640
const VH = 500
const M = { l: 44, r: 16, t: 16, b: 40 }
/**
 * Axis domain symmetric around 100 so the four quadrants stay centred. The half-range
 * covers every tail point (all weeks, so the replay never clips), with a 5.5 minimum.
 */
function scaleFor(sectors: RRGPoint[]) {
  let span = 5.5
  for (const s of sectors)
    for (const [x, y] of s.tail.length ? s.tail : [[s.rs, s.mom] as [number, number]])
      span = Math.max(span, Math.abs(x - 100) * 1.08, Math.abs(y - 100) * 1.08)
  const half = Math.ceil(span * 2) / 2
  const D = { x0: 100 - half, x1: 100 + half, y0: 100 - half, y1: 100 + half }
  const step = half <= 6 ? 2 : half <= 12 ? 4 : 5
  const ticks: number[] = []
  for (let t = 100 - Math.floor(half / step) * step; t <= 100 + half; t += step) ticks.push(t)
  return {
    ticks,
    sx: (v: number) => M.l + ((clamp(v, D.x0, D.x1) - D.x0) / (D.x1 - D.x0)) * (VW - M.l - M.r),
    sy: (v: number) => M.t + (1 - (clamp(v, D.y0, D.y1) - D.y0) / (D.y1 - D.y0)) * (VH - M.t - M.b),
  }
}
const grid = 'rgba(var(--hl),.05)'
const axis = 'rgba(var(--hl),.28)'

/** Interpolated [rs, mom] at fractional week offset k (0 = now). */
function at(s: RRGPoint, k: number): [number, number] {
  const last = s.tail.length - 1
  const kk = clamp(k, 0, last)
  const k0 = Math.floor(kk)
  const k1 = Math.min(last, k0 + 1)
  const f = kk - k0
  const a = s.tail[k0] ?? [s.rs, s.mom]
  const b = s.tail[k1] ?? a
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
}

interface Placed {
  x: number
  y: number
  w: number
  h: number
}

export function RRGChart({
  sectors,
  tail = 0,
  selected = null,
  onSelect,
  anim,
  label,
}: {
  sectors: RRGPoint[]
  tail?: number
  selected?: string | null
  onSelect?: (id: string) => void
  /** Fractional week offset while the replay animation runs; omit for "now". */
  anim?: number | null | boolean
  /** Replaces the group's aria-label (the default names sectors). */
  label?: string
}) {
  const { t, lang } = useI18n()
  const { sx, sy, ticks: TICKS } = useMemo(() => scaleFor(sectors), [sectors])
  const cx0 = sx(100)
  const cy0 = sy(100)
  const offset = typeof anim === 'number' ? anim : 0
  const pos = sectors.map((s) => {
    const raw = at(s, offset)
    return { s, x: sx(raw[0]), y: sy(raw[1]), raw }
  })

  // label placement: greedy, avoids overlaps with other labels & dots
  const placed: Placed[] = []
  const labels = [...pos]
    .sort((a, b) => a.y - b.y)
    .map((p) => {
      const w = t(p.s.short).length * 6.4 + 8
      const h = 14
      const cands: [number, number][] = [
        [9, -16],
        [9, 4],
        [-w - 9, -16],
        [-w - 9, 4],
        [9, -30],
        [9, 18],
        [-w / 2, -30],
        [-w / 2, 14],
      ]
      let best = cands[0]
      for (const c of cands) {
        const r = { x: p.x + c[0], y: p.y + c[1], w, h }
        const hit =
          placed.some(
            (q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y,
          ) ||
          pos.some(
            (o) =>
              o !== p &&
              o.x > r.x - 4 &&
              o.x < r.x + r.w + 4 &&
              o.y > r.y - 4 &&
              o.y < r.y + r.h + 4,
          ) ||
          r.x < M.l ||
          r.x + r.w > VW - M.r ||
          r.y < M.t
        if (!hit) {
          best = c
          break
        }
      }
      const r = { x: p.x + best[0], y: p.y + best[1], w, h }
      placed.push(r)
      return { ...p, lx: r.x, ly: r.y, lw: w }
    })

  const quads: {
    k: PhaseKey
    x: number
    y: number
    w: number
    h: number
    lx: number
    ly: number
    anchor: 'start' | 'end'
  }[] = [
    {
      k: 'improving',
      x: M.l,
      y: M.t,
      w: cx0 - M.l,
      h: cy0 - M.t,
      lx: M.l + 10,
      ly: M.t + 18,
      anchor: 'start',
    },
    {
      k: 'leading',
      x: cx0,
      y: M.t,
      w: VW - M.r - cx0,
      h: cy0 - M.t,
      lx: VW - M.r - 10,
      ly: M.t + 18,
      anchor: 'end',
    },
    {
      k: 'weakening',
      x: cx0,
      y: cy0,
      w: VW - M.r - cx0,
      h: VH - M.b - cy0,
      lx: VW - M.r - 10,
      ly: VH - M.b - 10,
      anchor: 'end',
    },
    {
      k: 'lagging',
      x: M.l,
      y: cy0,
      w: cx0 - M.l,
      h: VH - M.b - cy0,
      lx: M.l + 10,
      ly: VH - M.b - 10,
      anchor: 'start',
    },
  ]
  const onKey = (id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect?.(id)
    }
  }

  return (
    <div>
      <svg
        viewBox={`0 0 ${VW} ${VH}`}
        className="block h-auto w-full"
        role="group"
        aria-label={
          label ??
          `${t('Biểu đồ xoay vòng ngành (RRG)')}. ${sectors.map((s) => `${t(s.name)}: ${t(PHASES[s.phase].label)}`).join('; ')}.`
        }
      >
        {quads.map((q) => (
          <g key={q.k} aria-hidden>
            <rect
              x={q.x}
              y={q.y}
              width={q.w}
              height={q.h}
              style={{ fill: PHASES[q.k].color }}
              fillOpacity="0.045"
            />
            <text
              x={q.lx}
              y={q.ly}
              textAnchor={q.anchor}
              className="f-mono"
              fontSize="10"
              letterSpacing="1.6"
              style={{ fill: PHASES[q.k].color }}
              fillOpacity=".85"
            >
              {lang === 'en' ? PHASES[q.k].en.toUpperCase() : PHASES[q.k].code}
            </text>
          </g>
        ))}
        <g aria-hidden>
          {TICKS.map((t) => (
            <g key={t}>
              <line x1={sx(t)} x2={sx(t)} y1={M.t} y2={VH - M.b} style={{ stroke: grid }} />
              <line x1={M.l} x2={VW - M.r} y1={sy(t)} y2={sy(t)} style={{ stroke: grid }} />
              <text x={sx(t)} y={VH - M.b + 16} textAnchor="middle" className="tick">
                {t}
              </text>
              <text x={M.l - 8} y={sy(t) + 3} textAnchor="end" className="tick">
                {t}
              </text>
            </g>
          ))}
          <line x1={cx0} x2={cx0} y1={M.t} y2={VH - M.b} style={{ stroke: axis }} />
          <line x1={M.l} x2={VW - M.r} y1={cy0} y2={cy0} style={{ stroke: axis }} />
          <rect
            x={M.l}
            y={M.t}
            width={VW - M.l - M.r}
            height={VH - M.t - M.b}
            fill="none"
            style={{ stroke: 'var(--line)' }}
          />
          <text x={VW - M.r} y={VH - 6} textAnchor="end" className="tick">
            RS-RATIO →
          </text>
          <text
            x={12}
            y={M.t + 4}
            className="tick"
            transform={`rotate(-90 12 ${M.t + 4})`}
            textAnchor="end"
          >
            RS-MOMENTUM →
          </text>
        </g>

        {tail > 0 &&
          pos.map(({ s }) => {
            const end = Math.min(s.tail.length - 1, offset + tail)
            const pts: [number, number][] = [at(s, offset)]
            for (let k = Math.ceil(offset + 0.0001); k <= end; k++) pts.push(s.tail[k])
            const dim = selected && selected !== s.id
            const color = PHASES[s.phase].color
            return (
              <g key={s.id + 't'} opacity={dim ? 0.3 : 1} pointerEvents="none" aria-hidden>
                {pts.slice(1).map((p, i) => {
                  const a = pts[i]
                  const op = 0.85 * (1 - (i + 1) / (pts.length + 1)) + 0.1
                  return (
                    <line
                      key={i}
                      x1={sx(a[0])}
                      y1={sy(a[1])}
                      x2={sx(p[0])}
                      y2={sy(p[1])}
                      style={{ stroke: color }}
                      strokeOpacity={op}
                      strokeWidth="1.4"
                    />
                  )
                })}
                {pts.slice(1).map((p, i) => (
                  <rect
                    key={'d' + i}
                    x={sx(p[0]) - 1.5}
                    y={sy(p[1]) - 1.5}
                    width="3"
                    height="3"
                    style={{ fill: color }}
                    fillOpacity={0.75 * (1 - (i + 1) / (pts.length + 1)) + 0.1}
                  />
                ))}
              </g>
            )
          })}

        {labels.map(({ s, x, y, raw, lx, ly, lw }) => {
          const ph = PHASES[phaseOf(raw[0], raw[1])]
          const sel = selected === s.id
          const dim = selected && !sel
          return (
            <g
              key={s.id}
              {...(onSelect && { tabIndex: 0, role: 'button', 'aria-pressed': sel })}
              aria-label={`${t(s.name)}: ${t(ph.label)}, RS-Ratio ${raw[0].toFixed(1)}, RS-Momentum ${raw[1].toFixed(1)}`}
              onClick={() => onSelect?.(s.id)}
              onKeyDown={onKey(s.id)}
              style={{ cursor: onSelect ? 'pointer' : undefined }}
              opacity={dim ? 0.45 : 1}
              className="rrg-node"
            >
              <line
                x1={x}
                y1={y}
                x2={lx < x ? lx + lw : lx}
                y2={ly + 7}
                style={{ stroke: ph.color }}
                strokeOpacity=".35"
              />
              <rect
                x={x - (sel ? 6 : 4.5)}
                y={y - (sel ? 6 : 4.5)}
                width={sel ? 12 : 9}
                height={sel ? 12 : 9}
                style={{ fill: ph.color, stroke: sel ? 'var(--foreground)' : 'var(--background)' }}
                strokeWidth={sel ? 1.5 : 1}
              />
              <rect
                x={lx}
                y={ly}
                width={lw}
                height={14}
                style={{ fill: 'var(--background)', stroke: sel ? ph.color : 'none' }}
                fillOpacity=".82"
              />
              <text
                x={lx + 4}
                y={ly + 10.5}
                className="f-mono"
                fontSize="10.5"
                style={{ fill: sel ? ph.color : 'var(--foreground)' }}
              >
                {t(s.short)}
              </text>
            </g>
          )
        })}
      </svg>
      <div className="sr-only">
        <table>
          <caption>{t('Vị trí ngành trên RRG')}</caption>
          <thead>
            <tr>
              <th>{t('Ngành')}</th>
              <th>{t('Pha')}</th>
              <th>RS-Ratio</th>
              <th>RS-Momentum</th>
            </tr>
          </thead>
          <tbody>
            {sectors.map((s) => (
              <tr key={s.id}>
                <td>{t(s.name)}</td>
                <td>{t(PHASES[s.phase].label)}</td>
                <td>{s.rs.toFixed(1)}</td>
                <td>{s.mom.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
