/**
 * The Horsemoon moon as a flat SVG whose phase can be driven every frame without a React
 * render. At phase 1 with `horse` 1 it is exactly the brand mark (lime disc, ink horse).
 */
import { useImperativeHandle, useRef, type CSSProperties, type Ref } from 'react'
import { BRAND } from '../../../lib/theme'
import { HM_HORSE_PATH } from '../primitives'
import { clamp01, moonPath } from './math'

const R = 31

export interface MoonHandle {
  /** phase 0 (new) … 1 (full); horse 0…1 fades the horse in. */
  set: (phase: number, horse?: number) => void
}

export function MoonPhase({
  phase = 1,
  horse = 0,
  tilt = -18,
  className,
  style,
  ref,
}: {
  phase?: number
  horse?: number
  /** Degrees; rotates the lit limb. */
  tilt?: number
  className?: string
  style?: CSSProperties
  ref?: Ref<MoonHandle>
}) {
  const svg = useRef<SVGSVGElement>(null)
  const lit = useRef<SVGPathElement>(null)
  const horseG = useRef<SVGGElement>(null)
  useImperativeHandle(ref, () => ({
    set(p, h) {
      lit.current?.setAttribute('d', moonPath(p, R))
      svg.current?.setAttribute('data-phase', clamp01(p).toFixed(2))
      if (h != null && horseG.current) horseG.current.style.opacity = clamp01(h).toFixed(3)
    },
  }))
  const d = moonPath(phase, R)
  return (
    <svg
      ref={svg}
      viewBox="-32 -32 64 64"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
      data-moon
      data-phase={clamp01(phase).toFixed(2)}
    >
      <g transform={`rotate(${tilt})`}>
        <circle r={R} className="moon-shade" />
        {/* theme lime on the page, brand lime on the ink finale (set through --moon-lit) */}
        <path ref={lit} d={d} className="moon-lit" />
      </g>
      <g ref={horseG} style={{ opacity: clamp01(horse) }} transform="translate(-32 -32)">
        <path d={HM_HORSE_PATH} fill={BRAND.ink} />
        <circle cx="34.6" cy="20.4" r="2" fill={BRAND.lime} />
      </g>
    </svg>
  )
}
