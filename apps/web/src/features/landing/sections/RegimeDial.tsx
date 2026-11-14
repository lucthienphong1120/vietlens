/**
 * The market regime as a four-zone dial: a needle rests on the zone the market is in. A picture
 * of the label printed right under it, so it is hidden from assistive tech.
 */
import type { CSSProperties } from 'react'
import { REGIMES, type RegimeKey } from '../../../lib/domain'
import { arcPath, dialAngle, polar } from '../motion/curve'

/** Left to right, from "stay out" to "full risk": the order a gauge is read in. */
export const DIAL_ORDER: RegimeKey[] = [
  'downtrend',
  'correction',
  'uptrend_pressure',
  'confirmed_uptrend',
]

const CX = 120
const CY = 118
const R = 96
const ZONE = 180 / DIAL_ORDER.length

export function RegimeDial({ regime }: { regime: RegimeKey }) {
  const angle = dialAngle(DIAL_ORDER.indexOf(regime), DIAL_ORDER.length)
  const ticks = Array.from({ length: 19 }, (_, i) => -90 + i * 10)
  return (
    <div data-dial data-regime={regime} className="dial" aria-hidden="true">
      <svg viewBox="0 0 240 132" focusable="false">
        {ticks.map((a) => {
          const [x1, y1] = polar(CX, CY, R - 13, a)
          const [x2, y2] = polar(CX, CY, R - (a % 30 === 0 ? 22 : 18), a)
          return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} className="dial-tick" />
        })}
        {DIAL_ORDER.map((k, i) => (
          <path
            key={k}
            data-zone={k}
            data-on={k === regime || undefined}
            d={arcPath(CX, CY, R, -90 + i * ZONE + 1.6, -90 + (i + 1) * ZONE - 1.6)}
            className="dial-zone"
            style={{ stroke: REGIMES[k].color }}
          />
        ))}
        <g
          data-dial-needle
          data-angle={angle}
          className="dial-needle"
          style={{ '--ang': `${angle}deg`, color: REGIMES[regime].color } as CSSProperties}
        >
          <path d={`M${CX - 3.2} ${CY}L${CX} ${CY - R + 16}L${CX + 3.2} ${CY}Z`} />
          <circle cx={CX} cy={CY} r="6.5" />
          <circle cx={CX} cy={CY} r="2.2" className="dial-pin" />
        </g>
      </svg>
    </div>
  )
}
