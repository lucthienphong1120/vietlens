/** Scrolling market tape (prototype MarketTape): indices + leading names, live quotes. */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { Pause, Play } from 'lucide-react'
import { Pct } from '../../components/ui'
import { fmtIdx, fmtP } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { damp } from './motion/math'
import { useReducedMotion } from './primitives'
import type { LandingData } from './data'

const NO_LIVE: Record<string, { p: number; c: number }> = {}

/** Leans the tape with scroll velocity (down one way, up the other) and lets it settle. */
function useLean(ref: RefObject<HTMLDivElement | null>) {
  const reduced = useReducedMotion()
  useEffect(() => {
    const el = ref.current
    if (!el || reduced) return
    let raf = 0
    let lastY = window.scrollY
    let lastT = performance.now()
    let lean = 0
    let target = 0
    let prev = 0
    const frame = (now: number) => {
      raf = 0
      const dt = Math.min(0.05, (now - prev) / 1000)
      prev = now
      target *= Math.exp(-6 * dt) // the push fades unless scrolling continues
      lean = damp(lean, target, 12, dt)
      if (Math.abs(lean) < 0.01 && Math.abs(target) < 0.01) {
        lean = target = 0
        el.style.willChange = ''
      } else raf = requestAnimationFrame(frame)
      el.style.setProperty('--lean', lean.toFixed(2))
    }
    const onScroll = () => {
      const now = performance.now()
      const v = (window.scrollY - lastY) / Math.max(1, now - lastT)
      lastY = window.scrollY
      lastT = now
      target = Math.max(-7, Math.min(7, v * 3))
      if (!raf) {
        el.style.willChange = 'transform'
        prev = now
        raf = requestAnimationFrame(frame)
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
    }
  }, [ref, reduced])
}

export function MarketTape({ data }: { data: LandingData }) {
  const t = useT()
  const lean = useRef<HTMLDivElement>(null)
  useLean(lean)
  const [paused, setPaused] = useState(false)
  // Live quotes only while streaming; otherwise the Gateway's close is the price.
  const { live: liveAll, freshEff } = useHm()
  const live = freshEff === 'realtime' ? liveAll : NO_LIVE
  const items = [
    ...data.indices.map((ix) => ({ k: ix.id, v: fmtIdx(ix.value), c: ix.change })),
    ...data.rows.slice(0, 18).map((s) => ({
      k: s.symbol,
      v: fmtP(live[s.symbol]?.p ?? s.price),
      c: live[s.symbol]?.c ?? s.change,
    })),
  ]
  const row = (dup: boolean) =>
    items.map((it) => (
      <span
        key={it.k + String(dup)}
        className="bd-r inline-flex h-10 items-center gap-2 px-5"
        aria-hidden={dup || undefined}
      >
        <span className="f-mono c-muted text-[11.5px]">{it.k}</span>
        <span className="num text-[12px]">{it.v}</span>
        <Pct v={it.c} className="text-[11.5px]" />
      </span>
    ))
  return (
    <div className="tape bd-t bd-b bg-side relative overflow-hidden" data-paused={paused}>
      <div
        role="marquee"
        aria-label={`${t('Bảng giá chạy, dữ liệu phiên')} ${data.asOf}`}
        data-market-tape
      >
        <div ref={lean} className="tape-lean">
          <div className="marquee inline-flex whitespace-nowrap">
            {row(false)}
            {row(true)}
          </div>
        </div>
      </div>
      {/* moving content needs a stop control that works without a mouse (WCAG 2.2.2) */}
      <button
        type="button"
        className="tape-pause"
        aria-pressed={paused}
        aria-label={t('Tạm dừng bảng giá chạy')}
        onClick={() => setPaused((p) => !p)}
      >
        {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
      </button>
    </div>
  )
}
