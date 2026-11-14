/** Chapter 2: six analysts converge on one score and verdict. */
import type { CSSProperties, ReactNode } from 'react'
import { VERDICTS } from '../../../../lib/domain'
import { scoreColor } from '../../../../lib/format'
import { VerdictPill } from '../../../../components/ui'
import { NS, Ov, Readout, Stage, hair, useL, win, type SceneProps } from './shared'

const RING = 118

/** A circle drawn as a gauge: pathLength 1, dash = `frac`, revealed by the --t window. */
const gauge = (frac: number): CSSProperties => ({
  strokeDasharray: `${frac} 2`,
  strokeDashoffset: `calc((1 - var(--t)) * ${frac}px)`,
})

export function LeaderScene({ data, m }: SceneProps) {
  const { t, L } = useL()
  const sc = data.showcase
  const { cx, cy, nodes } = m.desk
  const conv = sc.convergence
  return (
    <>
      <Stage
        label={L(
          `${m.desk.scored} nhà phân tích chấm ${sc.symbol}, hội tụ về ${conv}/100.`,
          `${m.desk.scored} analysts score ${sc.symbol}, converging on ${conv}/100.`,
        )}
        overlays={
          <>
            <Ov x={cx} y={cy - 6} a={0} b={0.15} anchor="-50%, -100%">
              <span className="f-head story-sym">{sc.symbol}</span>
            </Ov>
            <Ov x={cx} y={cy + 6} a={0.82} b={1} cls="tl-pop" anchor="-50%, 0">
              <div className="story-core">
                <span className="num text-[13px] font-medium sm:text-[18px]">{conv}/100</span>
                <span className="hidden sm:inline-flex">
                  <VerdictPill v={sc.verdict} size="sm" />
                </span>
              </div>
            </Ov>
            {nodes.map((n, i) => {
              const dx = (n.x - cx) / m.desk.r
              const dy = (n.y - cy) / m.desk.r
              const side = Math.abs(dx) < 0.3
              const a = 0.12 + i * 0.06
              return (
                <Ov
                  key={n.key}
                  x={n.x + (side ? 0 : Math.sign(dx) * 32)}
                  y={n.y + (side ? Math.sign(dy) * 38 : 0)}
                  anchor={side ? '-50%, -50%' : dx > 0 ? '0, -50%' : '-100%, -50%'}
                  a={a + 0.08}
                  b={a + 0.26}
                  className="f-mono text-[11px] sm:text-[12px]"
                >
                  <span className="story-node-name c-muted">{t(n.name)} </span>
                  {n.missing ? (
                    <span className="c-subtle">—</span>
                  ) : (
                    <span className="num" style={{ color: scoreColor(n.score) }}>
                      {n.score}
                    </span>
                  )}
                </Ov>
              )
            })}
          </>
        }
      >
        <circle
          cx={cx}
          cy={cy}
          r={RING}
          className="tl tl-fade"
          style={{ ...win(0, 0.15), stroke: 'var(--line)', fill: 'none' }}
          strokeWidth={3}
          {...NS}
        />
        <circle
          cx={cx}
          cy={cy}
          r={RING}
          pathLength={1}
          transform={`rotate(-90 ${cx} ${cy})`}
          className="tl"
          style={{
            ...win(0.5, 0.85),
            ...gauge(conv / 100),
            stroke: scoreColor(conv),
            fill: 'none',
          }}
          strokeWidth={3}
        />
        {nodes.map((n, i) => {
          const d = Math.hypot(n.x - cx, n.y - cy)
          const a = 0.5 + i * 0.04
          return (
            <line
              key={n.key}
              x1={n.x}
              y1={n.y}
              x2={cx + ((n.x - cx) / d) * (RING + 6)}
              y2={cy + ((n.y - cy) / d) * (RING + 6)}
              pathLength={1}
              className="tl tl-draw"
              style={{ ...win(a, a + 0.25), stroke: 'rgba(var(--hl), .3)' }}
              {...NS}
            />
          )
        })}
        {nodes.map((n, i) => {
          const a = 0.12 + i * 0.06
          return (
            <g key={n.key}>
              <g className="tl tl-fade" style={win(a + 0.04, a + 0.2)}>
                <circle cx={n.x} cy={n.y} r={22} style={hair} {...NS} />
                {/* no data from this analyst: an empty ring, no gauge */}
                {!n.missing && (
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={22}
                    pathLength={1}
                    transform={`rotate(-90 ${n.x} ${n.y})`}
                    className="tl"
                    style={{
                      ...win(a + 0.04, a + 0.26),
                      ...gauge(n.score / 100),
                      stroke: scoreColor(n.score),
                      fill: 'none',
                    }}
                    strokeWidth={2.5}
                  />
                )}
              </g>
              <rect
                x={n.x - 5}
                y={n.y - 5}
                width={10}
                height={10}
                className="tl tl-pop"
                style={{
                  ...win(a, a + 0.14),
                  fill: n.missing ? 'rgba(var(--hl), .32)' : scoreColor(n.score),
                }}
              />
            </g>
          )
        })}
      </Stage>
      <Readout
        items={[
          ...nodes.map(
            (n) =>
              (n.missing
                ? [t(n.name), '—', 'var(--subtle)']
                : [t(n.name), n.score, scoreColor(n.score)]) as [string, ReactNode, string],
          ),
          [L('Kết luận', 'Verdict'), t(VERDICTS[sc.verdict].label), VERDICTS[sc.verdict].color],
        ]}
      />
    </>
  )
}
