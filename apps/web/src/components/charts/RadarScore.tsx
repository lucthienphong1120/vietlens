/**
 * Six-analyst radar (prototype `RadarScore`). Pure SVG, colours via CSS variables.
 * The text summary lives in `aria-label` (09 §5).
 */
import { ANALYSTS } from '../../lib/domain'
import { mix, scoreColor } from '../../lib/format'
import { useT } from '../../lib/i18n'

/** [axis, score] pairs drawn in the shape; missing axes (no analyst data) are skipped. */
export function radarAxes(scores: number[], missing: number[]): [number, number][] {
  return scores.flatMap((v, i) => (missing.includes(i) ? [] : [[i, v] as [number, number]]))
}

export function RadarScore({
  scores,
  center,
  size = 280,
  locked,
  missing = [],
}: {
  scores: number[]
  center: number
  size?: number
  /** Hides the convergence number (scores stay visible: they are public). */
  locked?: boolean
  /** Indexes with no analyst data: no vertex dot, label —. */
  missing?: number[]
}) {
  const t = useT()
  const c = size / 2
  const R = size / 2 - 38
  const ang = (i: number) => -Math.PI / 2 + (i * Math.PI * 2) / ANALYSTS.length
  const pt = (i: number, v: number): [number, number] => [
    c + Math.cos(ang(i)) * R * (v / 100),
    c + Math.sin(ang(i)) * R * (v / 100),
  ]
  // Axes without analyst data are no vertex: the shape runs through the others.
  const poly = radarAxes(scores, missing)
    .map(([i, v]) => pt(i, v).join(','))
    .join(' ')
  const summary = `${t('Điểm hội tụ')} ${locked ? t('bị khóa') : center}. ${ANALYSTS.map((a, i) => `${t(a.name)} ${missing.includes(i) ? '—' : (scores[i] ?? '—')}`).join(', ')}.`
  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="mx-auto block h-auto w-full max-w-[300px]"
        role="img"
        aria-label={summary}
      >
        {[25, 50, 75, 100].map((lv) => (
          <polygon
            key={lv}
            points={ANALYSTS.map((_, i) => pt(i, lv).join(',')).join(' ')}
            fill="none"
            style={{ stroke: 'rgba(var(--hl),.09)' }}
          />
        ))}
        {ANALYSTS.map((_, i) => (
          <line
            key={i}
            x1={c}
            y1={c}
            x2={pt(i, 100)[0]}
            y2={pt(i, 100)[1]}
            style={{ stroke: 'rgba(var(--hl),.07)' }}
          />
        ))}
        <polygon
          points={poly}
          fillOpacity=".13"
          strokeWidth="1.3"
          style={{ fill: 'var(--lime)', stroke: 'var(--lime)' }}
        />
        {scores.map((v, i) => {
          if (missing.includes(i)) return null
          const [px, py] = pt(i, v)
          return (
            <rect
              key={i}
              x={px - 2.5}
              y={py - 2.5}
              width="5"
              height="5"
              style={{ fill: scoreColor(v) }}
            />
          )
        })}
        {ANALYSTS.map((a, i) => {
          const [lx, ly] = pt(i, 128)
          return (
            <g key={a.key}>
              <text
                x={lx}
                y={ly - 3}
                textAnchor="middle"
                className="f-mono"
                fontSize="9"
                style={{ fill: 'var(--subtle)' }}
              >
                {t(a.name).split(' ')[0].toUpperCase()}
              </text>
              <text
                x={lx}
                y={ly + 9}
                textAnchor="middle"
                className="f-mono"
                fontSize="11"
                style={{ fill: missing.includes(i) ? 'var(--subtle)' : 'var(--foreground)' }}
              >
                {missing.includes(i) ? '—' : scores[i]}
              </text>
            </g>
          )
        })}
        <rect
          x={c - 30}
          y={c - 22}
          width="60"
          height="44"
          style={{ fill: 'var(--background)', stroke: mix('var(--lime)', 40) }}
        />
        <text
          x={c}
          y={c + 4}
          textAnchor="middle"
          className="f-head"
          fontSize="24"
          fontWeight="500"
          letterSpacing="-1"
          style={{ fill: 'var(--lime)' }}
        >
          {locked ? '••' : center}
        </text>
        <text
          x={c}
          y={c + 16}
          textAnchor="middle"
          className="f-mono"
          fontSize="7.5"
          letterSpacing="1"
          style={{ fill: 'var(--subtle)' }}
        >
          {t('HỘI TỤ')}
        </text>
      </svg>
    </figure>
  )
}
