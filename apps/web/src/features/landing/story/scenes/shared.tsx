/**
 * The four scenes of the method story. SVG carries geometry only; every label is an HTML overlay
 * placed in percentages so text keeps its real size on a phone. Motion is pure CSS: the scene's
 * local progress --q (written by story.css) drives the .tl-* helpers through [--a, --b] windows.
 */
import type { CSSProperties, ReactNode } from 'react'
import { PHASES, type PhaseKey } from '../../../../lib/domain'
import { useI18n } from '../../../../lib/i18n'
import type { LandingData } from '../../data'
import { SH, SW, type StoryModel } from '../model'

export interface SceneProps {
  data: LandingData
  m: StoryModel
}

export const win = (a: number, b: number) => ({ '--a': a, '--b': b }) as CSSProperties
export const hair = { stroke: 'var(--line)', fill: 'none' } as CSSProperties
const pct = (v: number) => `${(v * 100).toFixed(2)}%`

/** Hairline-weight stroke that scales with the scene, not with the viewBox. */
export const NS = { vectorEffect: 'non-scaling-stroke' } as const

export function useL() {
  const { t, lang } = useI18n()
  return { t, L: (vi: string, en: string) => (lang === 'en' ? en : vi) }
}

/** SVG + overlays. The label sentence names what the picture shows. */
export function Stage({
  label,
  children,
  overlays,
}: {
  label: string
  children: ReactNode
  overlays: ReactNode
}) {
  return (
    <div className="story-stage">
      <svg
        viewBox={`0 0 ${SW} ${SH}`}
        role="img"
        aria-label={label}
        className="block h-auto w-full"
      >
        {children}
      </svg>
      <div aria-hidden="true" className="story-ov">
        {overlays}
      </div>
    </div>
  )
}

/** Text anchored at a viewBox point; the inner element animates, the outer one positions. */
export function Ov({
  x,
  y,
  a,
  b,
  cls = 'tl-fade',
  anchor = '-50%, -50%',
  className = '',
  hideXs,
  children,
}: {
  x: number
  y: number
  a: number
  b: number
  cls?: string
  anchor?: string
  className?: string
  hideXs?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={`story-at ${hideXs ? 'hidden sm:block' : ''}`}
      style={{ left: pct(x / SW), top: pct(y / SH), transform: `translate(${anchor})` }}
    >
      <div className={`tl ${cls} ${className}`} style={win(a, b)}>
        {children}
      </div>
    </div>
  )
}

export function Readout({ items }: { items: [string, ReactNode, string?][] }) {
  return (
    <div className="story-readout f-mono tl tl-fade" style={win(0.72, 0.92)}>
      {items.map(([k, v, color], i) => (
        <span key={i}>
          <span className="c-subtle">{k}</span>{' '}
          <span className="num" style={{ color: color ?? 'var(--foreground)' }}>
            {v}
          </span>
        </span>
      ))}
    </div>
  )
}

export const phaseColor = (p: PhaseKey) => PHASES[p].color
