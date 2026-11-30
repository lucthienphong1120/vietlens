/** Small landing helpers: CTA link, Reveal, Logo, header scroll state. */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { Link } from '@tanstack/react-router'
import { useApp } from '../../lib/AppProvider'
import { BRAND, prefersReducedMotion } from '../../lib/theme'
import { clamp, cx } from '../../lib/format'

/** Primary CTA target: sign-up for visitors, the app for signed-in users. */
export function StartLink({
  className,
  children,
  style,
}: {
  className: string
  children: ReactNode
  style?: CSSProperties
}) {
  const { profile } = useApp()
  return profile ? (
    <Link to="/dashboard" className={className} style={style} data-cta="start">
      {children}
    </Link>
  ) : (
    <Link to="/sign-up" className={className} style={style} data-cta="start">
      {children}
    </Link>
  )
}

// Used by the retired film / whiteboard / 3D desk, which are still on disk.
export const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2)
export const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a), 0, 1)

export function scrollToId(id: string) {
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
}

/** Live `prefers-reduced-motion` (false during SSR). */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!mq) return
    const update = () => setReduced(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return reduced
}

export function Reveal({
  children,
  className = '',
  delay = 0,
}: {
  children: ReactNode
  className?: string
  delay?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') {
      setOn(true)
      return
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setOn(true)
          io.disconnect()
        }
      },
      { threshold: 0.12 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div
      ref={ref}
      className={cx('hm-reveal', on && 'in', className)}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  )
}

/** Original VietLens lens mark used by landing illustrations. */
export const VIETLENS_MARK_PATH =
  'M32 4A28 28 0 1 1 32 60A28 28 0 1 1 32 4ZM32 11A21 21 0 1 0 32 53A21 21 0 1 0 32 11ZM48 48L60 60Q64 64 60 64L44 48Z'

function Mark({ size }: { size: number }) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
      style={{ filter: 'drop-shadow(0 0 10px rgba(var(--lime-rgb),.35))' }}
    >
      <circle cx="32" cy="32" r="31" fill={BRAND.lime} />
      <path d={VIETLENS_MARK_PATH} fill={BRAND.ink} fillRule="evenodd" />
    </svg>
  )
}

/** VietLens wordmark. Decorative text: the parent supplies the accessible name. */
export function Logo({ small }: { small?: boolean }) {
  const fs = small ? 18 : 22
  return (
    <span className="inline-flex items-center gap-2.5">
      <Mark size={Math.round(fs * 1.45)} />
      <span
        aria-hidden
        className="hm-wordmark f-head whitespace-nowrap leading-none"
        style={{ fontSize: fs, fontWeight: 600, letterSpacing: '-0.06em' }}
      >
        Viet<span className="c-lime">Lens</span>
      </span>
    </span>
  )
}

/**
 * Page scroll for the sticky header. Progress goes straight to `--sp` on the element (no React
 * render per frame); the two flags it returns change only when a threshold is crossed.
 */
export function useHeaderScroll(ref: RefObject<HTMLElement | null>) {
  const [st, setSt] = useState({ scrolled: false, deep: false })
  useEffect(() => {
    let raf = 0
    const read = () => {
      raf = 0
      const el = document.documentElement
      const max = el.scrollHeight - window.innerHeight
      const y = window.scrollY
      ref.current?.style.setProperty('--sp', (max > 0 ? clamp(y / max, 0, 1) : 0).toFixed(4))
      const scrolled = y > 12
      const deep = y >= 200
      setSt((s) => (s.scrolled === scrolled && s.deep === deep ? s : { scrolled, deep }))
    }
    const on = () => {
      if (!raf) raf = requestAnimationFrame(read)
    }
    read()
    window.addEventListener('scroll', on, { passive: true })
    window.addEventListener('resize', on)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', on)
      window.removeEventListener('resize', on)
    }
  }, [ref])
  return st
}

/** Hairline lime progress bar on the bottom edge of the sticky header; reads `--sp`. */
export function ScrollProgress() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute right-0 -bottom-px left-0 h-[2px] overflow-hidden"
    >
      <div
        className="bg-lime absolute inset-y-0 left-0 w-full origin-left"
        style={{ transform: 'scaleX(var(--sp, 0))' }}
      />
    </div>
  )
}
