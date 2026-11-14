/**
 * Scroll engine of the landing page. No React re-render per frame: hooks measure in rAF and
 * write CSS custom properties / data attributes on the element; CSS does the drawing.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useReducedMotion } from '../primitives'
import { damp, rangeProgress, stepAt, tiltOf, type RangeMode } from './math'

export interface ScrubOptions {
  /** How the element's position maps to 0…1 (see `rangeProgress`). Default `through`. */
  mode?: RangeMode
  /** Also write `data-step` = 0…steps-1. */
  steps?: number
  /** Smoothing strength (higher = tighter). 0 follows the scroll exactly. Default 9. */
  damping?: number
  /** Do not run; the element keeps whatever CSS gives `--p`. */
  disabled?: boolean
  /** Called with the smoothed progress whenever it changes. */
  onUpdate?: (p: number) => void
}

/**
 * Writes the element's scroll progress to `--p` (and `data-step`). Runs only while the value is
 * moving; idle pages cost nothing. Under `prefers-reduced-motion` it writes nothing, so the
 * settled values from CSS apply.
 */
export function useScrub<T extends HTMLElement>(ref: RefObject<T | null>, opts: ScrubOptions = {}) {
  const reduced = useReducedMotion()
  const { mode = 'through', steps, damping = 9, disabled = false } = opts
  const onUpdate = useRef(opts.onUpdate)
  onUpdate.current = opts.onUpdate

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (disabled || reduced) {
      el.style.removeProperty('--p')
      return
    }
    let raf = 0
    let last = 0
    let cur = -1
    const write = (p: number) => {
      el.style.setProperty('--p', p.toFixed(4))
      if (steps) el.dataset.step = String(stepAt(p, steps))
      onUpdate.current?.(p)
    }
    const frame = (now: number) => {
      raf = 0
      const r = el.getBoundingClientRect()
      const target = rangeProgress(r.top, r.height, window.innerHeight, mode)
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60
      last = now
      // the very first frame and un-damped scrubs jump straight to the target
      const next = cur < 0 || !damping ? target : damp(cur, target, damping, dt)
      if (next !== cur) {
        cur = next
        write(cur)
      }
      if (cur !== target) raf = requestAnimationFrame(frame)
      else last = 0
    }
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }
    kick()
    window.addEventListener('scroll', kick, { passive: true })
    window.addEventListener('resize', kick)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', kick)
      window.removeEventListener('resize', kick)
    }
  }, [ref, mode, steps, damping, disabled, reduced])
}

/** True while (or, with `once`, after) the element is in view. False during SSR. */
export function useInView<T extends Element>(
  ref: RefObject<T | null>,
  { once = true, margin = '0px 0px -12% 0px' }: { once?: boolean; margin?: string } = {},
) {
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const io = new IntersectionObserver(
      ([e]) => {
        setInView(e.isIntersecting)
        if (e.isIntersecting && once) io.disconnect()
      },
      { rootMargin: margin },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [ref, once, margin])
  return inView
}

/**
 * Tracks a fine pointer over the element as `--mx` / `--my` (px from its top-left corner).
 * Touch devices and reduced motion get nothing.
 */
export function usePointerVars<T extends HTMLElement>(ref: RefObject<T | null>) {
  const reduced = useReducedMotion()
  useEffect(() => {
    const el = ref.current
    if (!el || reduced || !window.matchMedia?.('(pointer: fine)').matches) return
    let raf = 0
    let x = 0
    let y = 0
    const move = (e: PointerEvent) => {
      x = e.clientX
      y = e.clientY
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const r = el.getBoundingClientRect()
        el.style.setProperty('--mx', `${(x - r.left).toFixed(1)}px`)
        el.style.setProperty('--my', `${(y - r.top).toFixed(1)}px`)
      })
    }
    el.addEventListener('pointermove', move)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointermove', move)
    }
  }, [ref, reduced])
}

/**
 * Follows a fine pointer over the element as damped `--tx` / `--ty` (−1…1, 0 at the centre) and
 * eases back to rest when the pointer leaves. Best on the element that holds the perspective; on
 * a panel that turns itself keep the angle small, because the measured box turns with it. Touch
 * devices and reduced motion get nothing: CSS rests at 0.
 */
export function useTilt<T extends HTMLElement>(ref: RefObject<T | null>, lambda = 7) {
  const reduced = useReducedMotion()
  useEffect(() => {
    const el = ref.current
    if (!el || reduced || !window.matchMedia?.('(pointer: fine)').matches) return
    let raf = 0
    let last = 0
    let x = 0
    let y = 0
    let tx = 0
    let ty = 0
    const frame = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60
      last = now
      x = damp(x, tx, lambda, dt)
      y = damp(y, ty, lambda, dt)
      el.style.setProperty('--tx', x.toFixed(4))
      el.style.setProperty('--ty', y.toFixed(4))
      if (x !== tx || y !== ty) raf = requestAnimationFrame(frame)
      else raf = last = 0
    }
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }
    const move = (e: PointerEvent) => {
      ;[tx, ty] = tiltOf(e.clientX, e.clientY, el.getBoundingClientRect())
      kick()
    }
    const leave = () => {
      tx = ty = 0
      kick()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
      el.style.removeProperty('--tx')
      el.style.removeProperty('--ty')
    }
  }, [ref, reduced, lambda])
}
