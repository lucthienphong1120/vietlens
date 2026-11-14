/** Chapter 1: the sector rotation map, revealed by one clockwise sweep. */
import type { ReactNode } from 'react'
import { PHASES, type PhaseKey } from '../../../../lib/domain'
import { mix } from '../../../../lib/format'
import { PhasePill } from '../../../../components/ui'
import { NS, Ov, Readout, Stage, hair, phaseColor, useL, win, type SceneProps } from './shared'

/** Window of the scene's progress during which the hand makes its one turn. */
const SWEEP = [0.12, 0.68] as const
/** Clockwise from 9 o'clock: the order a sector travels through the phases. */
const QUADS: { k: PhaseKey; h: 'l' | 'r'; v: 't' | 'b' }[] = [
  { k: 'improving', h: 'l', v: 't' },
  { k: 'leading', h: 'r', v: 't' },
  { k: 'weakening', h: 'r', v: 'b' },
  { k: 'lagging', h: 'l', v: 'b' },
]

export function SectorsScene({ data, m }: SceneProps) {
  const { t, L } = useL()
  const { box, cx, cy, sectors } = m.rrg
  const hero = sectors.find((s) => s.showcase)
  const others = sectors.filter((s) => !s.showcase)
  // clockwise arrowhead on the dashed rotation hint
  const rr = box.h * 0.36
  const th = (-40 * Math.PI) / 180
  const P = [cx + rr * Math.cos(th), cy + rr * Math.sin(th)]
  const T = [-Math.sin(th), Math.cos(th)]
  const N = [Math.cos(th), Math.sin(th)]
  const arrow = `M${P[0] - 12 * T[0] + 5 * N[0]} ${P[1] - 12 * T[1] + 5 * N[1]}L${P[0]} ${P[1]}L${P[0] - 12 * T[0] - 5 * N[0]} ${P[1] - 12 * T[1] - 5 * N[1]}Z`

  // The scene plays as one clockwise sweep from 9 o'clock (the order of the four phases):
  // a sector appears when the hand passes over it.
  const at = (f: number) => SWEEP[0] + f * (SWEEP[1] - SWEEP[0])
  const turn = (x: number, y: number) => {
    const deg = (Math.atan2(y - cy, x - cx) * 180) / Math.PI // 0 = right, clockwise on screen
    return ((((deg - 180) % 360) + 360) % 360) / 360
  }
  const tail = (s: (typeof sectors)[number]) => {
    const a = at(turn(s.x, s.y))
    return (
      <g key={s.id}>
        {/* public data carries no weekly history; tiers that do get their path drawn */}
        {s.tail.length > 1 && !s.showcase && (
          <polyline
            points={s.tail.map((p) => p.join(',')).join(' ')}
            pathLength={1}
            className="tl tl-draw"
            style={{ ...win(a - 0.05, a + 0.04), ...hair, stroke: phaseColor(s.phase) }}
            opacity={0.55}
            strokeWidth={1.25}
            strokeLinejoin="round"
            {...NS}
          />
        )}
        <circle
          cx={s.x}
          cy={s.y}
          r={5}
          className="tl tl-pop"
          style={{ ...win(a, a + 0.05), fill: phaseColor(s.phase) }}
        />
      </g>
    )
  }
  const s0 = data.sectors.find((s) => s.id === hero?.id)
  const left = hero ? hero.x > cx + box.w * 0.2 : false

  return (
    <>
      <Stage
        label={L(
          `Bản đồ xoay vòng ${sectors.length} ngành` +
            (s0 ? `; ${t(s0.short)} đang ở pha ${t(PHASES[s0.phase].label)}.` : '.'),
          `Rotation map of ${sectors.length} sectors` +
            (s0 ? `; ${t(s0.short)} is in the ${t(PHASES[s0.phase].label)} phase.` : '.'),
        )}
        overlays={
          <>
            {QUADS.map(({ k, h, v }, i) => (
              <Ov
                key={k}
                x={h === 'l' ? box.x : box.x + box.w}
                y={v === 't' ? box.y - 10 : box.y + box.h + 10}
                anchor={`${h === 'l' ? '0' : '-100'}%, ${v === 't' ? '-100' : '0'}%`}
                a={at(i / 4)}
                b={at(i / 4) + 0.07}
                className="f-mono uppercase"
              >
                <span className="story-quad" style={{ color: PHASES[k].color }}>
                  {t(PHASES[k].label)}
                </span>
              </Ov>
            ))}
            {hero && (
              <Ov
                x={hero.x + (left ? -16 : 16)}
                y={hero.y}
                anchor={left ? '-100%, -50%' : '0, -50%'}
                a={0.78}
                b={0.95}
                cls="tl-rise"
              >
                <span className="story-name">
                  <span className="f-mono text-[12px]">{t(hero.short)}</span>
                  <span className="hidden sm:inline-flex">
                    <PhasePill p={hero.phase} size="sm" />
                  </span>
                </span>
              </Ov>
            )}
          </>
        }
      >
        <rect
          x={box.x}
          y={box.y}
          width={box.w}
          height={box.h}
          className="tl tl-fade"
          style={{ ...win(0, 0.15), ...hair }}
          {...NS}
        />
        <line
          x1={cx}
          x2={cx}
          y1={box.y}
          y2={box.y + box.h}
          pathLength={1}
          className="tl tl-draw"
          style={{ ...win(0.05, 0.25), stroke: 'rgba(var(--hl), .3)' }}
          {...NS}
        />
        <line
          x1={box.x}
          x2={box.x + box.w}
          y1={cy}
          y2={cy}
          pathLength={1}
          className="tl tl-draw"
          style={{ ...win(0.05, 0.25), stroke: 'rgba(var(--hl), .3)' }}
          {...NS}
        />
        <g className="tl tl-fade" style={win(0.1, 0.25)}>
          <circle
            cx={cx}
            cy={cy}
            r={rr}
            strokeDasharray="3 7"
            style={{ ...hair, stroke: 'rgba(var(--hl), .25)' }}
            {...NS}
          />
          <path d={arrow} style={{ fill: 'rgba(var(--hl), .4)' }} />
        </g>
        {/* each quadrant takes a wash of its phase colour as the hand enters it */}
        {QUADS.map(({ k, h, v }, i) => (
          <rect
            key={k}
            x={h === 'l' ? box.x : cx}
            y={v === 't' ? box.y : cy}
            width={box.w / 2}
            height={box.h / 2}
            className="tl tl-fade"
            style={{ ...win(at(i / 4), at(i / 4) + 0.1), fill: mix(PHASES[k].color, 6) }}
          />
        ))}
        <g className="tl tl-fade" style={win(0.04, SWEEP[0])}>
          <g className="tl st-out" style={win(SWEEP[1], SWEEP[1] + 0.08)}>
            <line
              x1={cx}
              y1={cy}
              x2={cx - box.h / 2 + 8}
              y2={cy}
              className="tl st-hand"
              style={{
                ...win(SWEEP[0], SWEEP[1]),
                transformOrigin: `${cx}px ${cy}px`,
                stroke: 'var(--lime)',
              }}
              strokeWidth={1.5}
              {...NS}
            />
          </g>
        </g>
        <g className={hero ? 'tl st-dim' : undefined} style={hero ? win(0.74, 1) : undefined}>
          {others.map(tail)}
        </g>
        {hero && (
          <g>
            {tail(hero)}
            {hero.tail.length > 1 && (
              <polyline
                points={hero.tail.map((p) => p.join(',')).join(' ')}
                pathLength={1}
                className="tl tl-draw"
                style={{ ...win(0.74, 1), ...hair, stroke: phaseColor(hero.phase) }}
                strokeWidth={2.25}
                strokeLinejoin="round"
                {...NS}
              />
            )}
            <circle
              cx={hero.x}
              cy={hero.y}
              r={12}
              className="tl tl-pop"
              style={{ ...win(0.8, 0.92), ...hair, stroke: 'var(--lime)' }}
              {...NS}
            />
          </g>
        )}
      </Stage>
      <Readout
        items={[
          [L('Ngành', 'Sectors'), sectors.length],
          ...(s0
            ? ([
                [t(s0.short), t(PHASES[s0.phase].label), phaseColor(s0.phase)],
                ['RS', s0.rs.toFixed(1)],
                [L('Động lượng', 'Momentum'), s0.mom.toFixed(1)],
              ] as [string, ReactNode, string?][])
            : []),
        ]}
      />
    </>
  )
}
