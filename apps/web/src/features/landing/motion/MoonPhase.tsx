/**
 * The landing moon as a flat SVG whose phase and VietLens mark can be driven without a React
 * render.
 */
import { useImperativeHandle, useRef, type CSSProperties, type Ref } from 'react'
import { BRAND } from '../../../lib/theme'
import { VIETLENS_MARK_PATH } from '../primitives'
import { clamp01, moonPath } from './math'

const R = 31

export interface MoonHandle {
  /** phase 0 (new) … 1 (full); mark 0…1 fades the VietLens mark in. */
  set: (phase: number, mark?: number) => void
}

export function MoonPhase({
  phase = 1,
  mark = 0,
  tilt = -18,
  className,
  style,
  ref,
}: {
  phase?: number
  mark?: number
  /** Degrees; rotates the lit limb. */
  tilt?: number
  className?: string
  style?: CSSProperties
  ref?: Ref<MoonHandle>
}) {
  const svg = useRef<SVGSVGElement>(null)
  const lit = useRef<SVGPathElement>(null)
  const markG = useRef<SVGGElement>(null)
  useImperativeHandle(ref, () => ({
    set(p, mark) {
      lit.current?.setAttribute('d', moonPath(p, R))
      svg.current?.setAttribute('data-phase', clamp01(p).toFixed(2))
      if (mark != null && markG.current) markG.current.style.opacity = clamp01(mark).toFixed(3)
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
      <g ref={markG} style={{ opacity: clamp01(mark) }} transform="translate(-32 -32)">
        <path d={VIETLENS_MARK_PATH} fill={BRAND.ink} fillRule="evenodd" />
      </g>
    </svg>
  )
}
