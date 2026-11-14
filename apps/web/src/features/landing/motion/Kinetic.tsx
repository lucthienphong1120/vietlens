/**
 * Type in motion: lines that rise out of a mask (the hero and the finale only), a paragraph that
 * lights up word by word with the scroll, and numbers that count up. Server-rendered text is
 * always the final text.
 */
import {
  createElement,
  useEffect,
  useImperativeHandle,
  useRef,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react'
import { cx } from '../../../lib/format'
import { useReducedMotion } from '../primitives'
import { countAt } from './math'
import { useInView, useScrub } from './useScrub'

/* ------------------------------------------------------ section title */

/** Section heading: an h2 (`\n` in `title` starts a new line) and an optional lead. No motion. */
export function SectionTitle({
  title,
  desc,
  className,
}: {
  title: string
  desc?: ReactNode
  className?: string
}) {
  return (
    <div className={cx('max-w-[820px]', className)}>
      <h2 className="lp-h2 f-head text-[34px] leading-[1.04] sm:text-[46px] xl:text-[60px]">
        {title.split('\n').map((line, i) => (
          <span key={i} className="block">
            {line}
          </span>
        ))}
      </h2>
      {desc && (
        <p className="c-muted mt-5 max-w-[58ch] text-[15px] leading-relaxed md:text-[16px]">
          {desc}
        </p>
      )}
    </div>
  )
}

/* ------------------------------------------------------------- lines */

/**
 * Each line rises out of its own mask, one after the other. `when="load"` plays as soon as the
 * page paints (hero); `when="view"` waits until the block scrolls into view.
 */
export function KineticLines({
  lines,
  as = 'h2',
  when = 'view',
  delay = 0,
  className,
  id,
}: {
  lines: ReactNode[]
  as?: 'h1' | 'h2' | 'h3' | 'p'
  when?: 'load' | 'view'
  /** ms before the first line moves. */
  delay?: number
  className?: string
  id?: string
}) {
  const ref = useRef<HTMLElement>(null)
  const seen = useInView(ref)
  return createElement(
    as,
    {
      ref,
      id,
      className: cx('kl', when === 'view' && !seen && 'kl-wait', className),
      style: { '--kl-d': `${delay}ms` } as CSSProperties,
    },
    lines.map((line, i) => (
      <span key={i} className="kl-line">
        <span className="kl-in" style={{ '--i': i } as CSSProperties}>
          {line}
        </span>
      </span>
    )),
  )
}

/* ---------------------------------------------------------- count-up */

export interface CountHandle {
  play: () => void
}

/**
 * A whole number that counts up from 0 when `play()` is called. Until then (and under reduced
 * motion, and without JS) it shows the final value. Assistive tech always reads the final value:
 * the moving digits are hidden from it. `data-value` is the final text.
 */
export function CountUp({
  value,
  format = String,
  duration = 1100,
  className,
  ref,
}: {
  value: number
  format?: (v: number) => string
  duration?: number
  className?: string
  ref?: Ref<CountHandle>
}) {
  const live = useRef<HTMLSpanElement>(null)
  const reduced = useReducedMotion()
  const raf = useRef(0)
  const played = useRef(false)
  const final = format(value)
  useImperativeHandle(ref, () => ({
    play() {
      const node = live.current
      if (!node || played.current || reduced) return
      played.current = true
      node.parentElement?.setAttribute('data-played', '')
      const start = performance.now()
      const tick = (now: number) => {
        const t = (now - start) / duration
        node.textContent = format(countAt(value, t))
        raf.current = t < 1 ? requestAnimationFrame(tick) : 0
      }
      raf.current = requestAnimationFrame(tick)
    },
  }))
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  return (
    <span className={cx('countup', className)} data-countup data-value={final}>
      <span className="sr-only">{final}</span>
      {/* the final value, invisible, reserves the exact width while the digits run */}
      <span className="cu-ghost" aria-hidden="true">
        {final}
      </span>
      <span ref={live} className="cu-live" aria-hidden="true">
        {final}
      </span>
    </span>
  )
}

/* ------------------------------------------------------- scrub words */

export type ScrubToken = string | { key: string; value: number; format?: (v: number) => string }

/** Part of the scroll range over which the words light up (shared with base.css through vars). */
const LIT_FROM = 0.14
const LIT_SPAN = 0.42

/**
 * A paragraph whose words light up one by one as it scrolls through the viewport. Number
 * tokens count up when their turn comes. The sentence is plain text for assistive tech.
 */
export function ScrubWords({
  tokens,
  as = 'p',
  className,
}: {
  /** Strings are split on spaces; objects are numbers that count up. */
  tokens: ScrubToken[]
  as?: 'p' | 'h2'
  className?: string
}) {
  const ref = useRef<HTMLElement>(null)
  const counts = useRef(new Map<number, CountHandle>())
  const words: { i: number; node: ReactNode; count: boolean; tail?: string }[] = []
  for (const tok of tokens) {
    if (typeof tok === 'string') {
      const parts = tok.split(/\s+/).filter(Boolean)
      // punctuation right after a number stays glued to it ("0." not "0 .")
      const prev = words[words.length - 1]
      if (prev?.count && parts.length && !/^\s/.test(tok) && /^[.,;:!?…)]+$/.test(parts[0]))
        prev.tail = parts.shift()
      for (const w of parts) words.push({ i: words.length, node: w, count: false })
    } else {
      const i = words.length
      words.push({
        i,
        count: true,
        node: (
          <CountUp
            value={tok.value}
            format={tok.format}
            ref={(h) => {
              if (h) counts.current.set(i, h)
              else counts.current.delete(i)
            }}
          />
        ),
      })
    }
  }
  const n = words.length
  useScrub(ref, {
    onUpdate(p) {
      const litUpTo = ((p - LIT_FROM) / LIT_SPAN) * (n + 2)
      for (const [i, h] of counts.current) if (litUpTo - i > 0.6) h.play()
    },
  })
  return createElement(
    as,
    {
      ref,
      className: cx('sw', className),
      style: { '--n': n, '--from': LIT_FROM, '--span': LIT_SPAN } as CSSProperties,
      'data-scrub-words': true,
    },
    words.map((w) => (
      <span
        key={w.i}
        className={cx('sw-w', w.count && 'sw-num')}
        style={{ '--i': w.i } as CSSProperties}
      >
        {w.node}
        {w.tail}{' '}
      </span>
    )),
  )
}
