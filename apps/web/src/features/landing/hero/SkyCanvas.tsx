/**
 * Canvas sky behind the hero: twinkling stars and one flowing tide line per sector. Now and then
 * a line surfaces its sector's figure (name, index change of the day, 13-week spark) on a chip
 * that rides the wave.
 */
import { useEffect, useRef, type RefObject } from 'react'
import { PHASES } from '../../../lib/domain'
import { fmtPct } from '../../../lib/format'
import { useI18n } from '../../../lib/i18n'
import type { SectorWave } from '../../../lib/market/types'
import { usePalette } from '../../../lib/theme'
import { fitSeries, smoothPath } from '../motion/curve'
import { clamp01 } from '../motion/math'
import { useReducedMotion } from '../primitives'
import { buildSky, skyBlips, tideY, type BlipOptions, type SkyLayout, type SkyTide } from './sky'

const STEP = 8
/** The water moves slowly; 30 frames a second is plenty and halves the work on fast displays. */
const FRAME_MS = 1000 / 30
/** Chips in the pool: the most figures ever on screen at once. */
const SLOTS = 2
/** Right of the headline. A phone has no free room around its narrow tide band: no chips there. */
const BLIPS: Required<BlipOptions> = { every: 2.6, life: 4.6, slots: SLOTS, from: 0.5, to: 0.9 }
const BLIPS_FROM = 640
/** Room a chip needs to the right of its point before it flips to the left. */
const CHIP_W = 176

export function SkyCanvas({
  sectors,
  showcaseId,
  calm,
  pullX,
}: {
  sectors: SectorWave[]
  showcaseId: string | null
  calm: RefObject<number>
  /** x (px) the tides swell toward: the moon's centre. */
  pullX: RefObject<number | null>
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const chips = useRef<(HTMLDivElement | null)[]>([])
  const palette = usePalette()
  const pal = useRef(palette)
  const redraw = useRef<() => void>(() => {})
  const reduced = useReducedMotion()
  const { t, lang } = useI18n()
  const tr = useRef({ t, lang })

  useEffect(() => {
    const el = wrap.current
    const canvas = cv.current
    const ctx = canvas?.getContext('2d')
    if (!el || !canvas || !ctx) return
    let sky: SkyLayout = buildSky(0, 0, [], null)
    let tides: SkyTide[] = []
    let dpr = 1
    let time = 12
    let raf = 0
    let last = 0
    let visible = true

    /** Put the sector's real figures on a chip (only when the chip changes sector). */
    const fill = (chip: HTMLDivElement, s: SectorWave) => {
      chip.style.setProperty('--c', PHASES[s.phase].color)
      const name = chip.querySelector<HTMLElement>('[data-blip-name]')
      const value = chip.querySelector<HTMLElement>('[data-blip-value]')
      const spark = chip.querySelector<SVGPathElement>('path')
      if (name) name.textContent = tr.current.t(s.short)
      if (value) {
        value.textContent = fmtPct(s.indexChange)
        value.dataset.tone = s.indexChange > 0 ? 'up' : s.indexChange < 0 ? 'down' : 'flat'
      }
      const d = smoothPath(fitSeries(s.spark, 46, 14))
      spark?.setAttribute('d', d)
      spark?.parentElement?.toggleAttribute('hidden', !d)
    }
    const blips = (c: number, pull: number | null) => {
      // the settled frame shows the schedule at a moment when every chip is fully in
      const at = reduced ? BLIPS.every * 5 + 1 : time
      const live = sky.w >= BLIPS_FROM ? skyBlips(at, sky.tides.length, BLIPS) : []
      chips.current.forEach((chip, slot) => {
        if (!chip) return
        const b = live.find((x) => x.slot === slot)
        const s = b && sectors[b.tide]
        const opacity = b && s ? b.a * (1 - clamp01(c * 2.2)) : 0
        if (!b || !s || opacity <= 0) {
          chip.style.opacity = '0'
          chip.removeAttribute('data-on')
          return
        }
        // refilled when the sector changes, and when the language does
        const key = `${b.n}:${s.id}:${tr.current.lang}`
        if (chip.dataset.key !== key) {
          chip.dataset.key = key
          fill(chip, s)
        }
        const x = b.x * sky.w
        const y = tideY(sky.tides[b.tide], x, time, sky, c, pull)
        const flip = x + CHIP_W > sky.w
        // the upper lines run under the moon: their chips hang below the line, the rest sit above
        const below = b.tide < sky.tides.length * 0.4
        chip.toggleAttribute('data-flip', flip)
        chip.toggleAttribute('data-below', below)
        chip.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(${flip ? '-100%' : '0'},${below ? '0' : '-100%'})`
        chip.style.opacity = opacity.toFixed(3)
        chip.setAttribute('data-on', '')
      })
    }

    const draw = (c: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr)
      const pull = reduced ? null : pullX.current
      blips(c, pull)
      if (!sky.w) return // zero-size layout: nothing to draw
      const p = pal.current
      ctx.fillStyle = p.foreground
      for (const s of sky.stars) {
        ctx.globalAlpha = s.a * (0.75 + 0.25 * Math.sin(time * 0.8 + s.tw))
        ctx.beginPath()
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2)
        ctx.fill()
      }
      for (const t of tides) {
        const color = p[PHASES[t.phase].token]
        ctx.strokeStyle = color
        ctx.fillStyle = color
        ctx.lineWidth = t.showcase ? 1.75 : 1
        ctx.globalAlpha = t.showcase ? 0.95 : 0.42 * (1 - 0.6 * c)
        ctx.beginPath()
        for (let x = 0; x <= sky.w + STEP; x += STEP) {
          const y = tideY(t, x, time, sky, c, pull)
          if (x === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
        if (t.showcase) {
          const dx = sky.w * 0.68
          ctx.beginPath()
          ctx.arc(dx, tideY(t, dx, time, sky, c, pull), 3.5, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.globalAlpha = 1
    }
    const still = () => draw(reduced ? 0 : (calm.current ?? 0))
    redraw.current = still

    const resize = () => {
      const r = el.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(0, Math.round(r.width * dpr))
      canvas.height = Math.max(0, Math.round(r.height * dpr))
      sky = buildSky(r.width, r.height, sectors, showcaseId)
      // showcase last so it sits on top
      tides = [...sky.tides].sort((a, b) => +a.showcase - +b.showcase)
      still()
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (last && now - last < FRAME_MS - 2) return
      time += last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      draw(calm.current ?? 0)
    }
    const sync = () => {
      const run = !reduced && visible && !document.hidden
      if (run && !raf) raf = requestAnimationFrame(frame)
      if (!run && raf) {
        cancelAnimationFrame(raf)
        raf = 0
        last = 0
      }
    }

    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    let io: IntersectionObserver | undefined
    if (!reduced) {
      io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting
        sync()
      })
      io.observe(el)
      document.addEventListener('visibilitychange', sync)
      sync()
    }
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io?.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [sectors, showcaseId, calm, pullX, reduced])

  // a theme or language change repaints (and refills the chips) without restarting the scene
  useEffect(() => {
    pal.current = palette
    tr.current = { t, lang }
    redraw.current()
  }, [palette, t, lang])

  return (
    <>
      <div ref={wrap} data-sky aria-hidden="true" className="hero-sky">
        <canvas ref={cv} />
      </div>
      {/* decoration over figures the story section states in full: hidden from assistive tech */}
      <div data-blips aria-hidden="true" className="hero-blips">
        {Array.from({ length: SLOTS }, (_, i) => (
          <div
            key={i}
            ref={(el) => {
              chips.current[i] = el
            }}
            data-blip
            className="blip"
          >
            <i className="blip-ring hm-dot" />
            <i className="blip-dot hm-dot" />
            <div className="blip-card">
              <span data-blip-name className="blip-name f-mono" />
              <span className="blip-row">
                <span data-blip-value className="blip-value num" />
                <svg className="blip-spark" viewBox="0 0 46 14" focusable="false">
                  <path />
                </svg>
              </span>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
