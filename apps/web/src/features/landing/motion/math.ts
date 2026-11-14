/** Pure motion math for the landing page: scroll → progress, damping, moon geometry, count-ups. */

export type RangeMode = 'through' | 'pin' | 'enter' | 'exit'

/** Clamp to 0…1; NaN becomes 0. */
export const clamp01 = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3)

/**
 * Scroll progress of a section, from its viewport `top`, its `height` and the viewport height.
 * - `through`: 0 when its top reaches the viewport bottom, 1 when its bottom leaves the top.
 * - `enter`: 0 at the same start, 1 when its top reaches the viewport top.
 * - `pin`: for a tall section with a sticky child: 0 when its top reaches the viewport top,
 *   1 when its bottom reaches the viewport bottom.
 * - `exit`: 0 until its top reaches the viewport top, 1 when its bottom leaves the top.
 */
export function rangeProgress(top: number, height: number, vh: number, mode: RangeMode): number {
  const start = mode === 'pin' || mode === 'exit' ? 0 : vh
  const end =
    mode === 'through' || mode === 'exit' ? -height : mode === 'enter' ? 0 : -(height - vh)
  const span = start - end
  if (!(span > 0)) return top < start ? 1 : 0
  return clamp01((start - top) / span)
}

/** Frame-rate independent exponential smoothing; snaps to the target once it is close. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  if (!(dt > 0)) return current
  const next = target + (current - target) * Math.exp(-lambda * dt)
  return Math.abs(target - next) < 1e-4 ? target : next
}

/**
 * Where a pointer is over a box, as −1…1 on each axis (0,0 = the centre). Clamped outside the
 * box; an empty box gives 0,0.
 */
export function tiltOf(
  x: number,
  y: number,
  r: { left: number; top: number; width: number; height: number },
): [number, number] {
  if (!(r.width > 0 && r.height > 0)) return [0, 0]
  const u = (v: number) => clamp01(v) * 2 - 1
  return [u((x - r.left) / r.width), u((y - r.top) / r.height)]
}

/** Which of `steps` equal chapters the progress `p` (0…1) is in. */
export function stepAt(p: number, steps: number): number {
  return Math.max(0, Math.min(steps - 1, Math.floor(clamp01(p) * steps)))
}

/** Horizontal radius of the terminator ellipse for a moon of radius `r` (0 = new, 1 = full). */
export const terminatorRx = (phase: number, r: number) => r * Math.abs(1 - 2 * clamp01(phase))

const n2 = (v: number) => +v.toFixed(2)

/**
 * SVG path of the lit part of a waxing moon centred on 0,0 (lit limb on the right).
 * Empty at new moon, the whole disc at full.
 */
export function moonPath(phase: number, r: number): string {
  const f = clamp01(phase)
  if (f <= 0) return ''
  const rx = n2(terminatorRx(f, r))
  const R = n2(r)
  const limb = `M0 ${-R}A${R} ${R} 0 0 1 0 ${R}`
  if (rx < 0.01) return `${limb}L0 ${-R}Z`
  // crescent: the terminator bulges into the lit side; gibbous: away from it
  return `${limb}A${rx} ${R} 0 0 ${f < 0.5 ? 0 : 1} 0 ${-R}Z`
}

/**
 * A whole-number count in the page's language: "1.516" in Vietnamese, "1,516" in English.
 * (lib/format `fmtInt` is always Vietnamese-format, which is right for the app's tables.)
 */
export const fmtCount = (v: number, lang: 'vi' | 'en') =>
  Math.round(v)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'en' ? ',' : '.')

/** Whole-number count-up: 0 at t ≤ 0, exactly `target` at t ≥ 1, never past it. */
export function countAt(target: number, t: number): number {
  if (t >= 1) return target
  if (!(t > 0)) return 0
  return Math.min(target, Math.round(target * easeOut(t)))
}
