/**
 * The inside of the hero moon: a glass sphere with a slow wireframe globe and tokens (session
 * tickers, BTC, ETH, SOL, gold) orbiting in depth. Canvas 2D with our own projection; the
 * crescent and the glass highlights are layered over it by the hero.
 */
import { useEffect, useRef } from 'react'
import { usePalette, type Palette } from '../../../lib/theme'
import { clamp01, damp, tiltOf } from '../motion/math'
import { project, rotX, rotY, type V3 } from '../motion/space'
import { useReducedMotion } from '../primitives'
import { buildOrb, orbFrame, orbPoint, type OrbPoint, type OrbToken } from './orb'

/** The sphere is the disc MoonPhase draws: radius 31 in a 64 box. */
const DISC = 31 / 32
const TAU = Math.PI * 2
const TRAIL = 10
const TRAIL_DT = 0.2
/** The settled frame under reduced motion: a moment when the coins are well spread. */
const STILL = 21

/** Fixed colours of the asset coins: objects, the same in both themes. */
const ASSET = {
  btc: { face: '#f7931a', ink: '#ffffff' },
  eth: { face: '#6b7fe8', ink: '#ffffff' },
  sol: { face: '#12161c', ink: '#14f195' },
  gold: { face: '#f2c14e', ink: '#5b3d00' },
} as const

const alpha = (hex: string, a: number) => {
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex)
  return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : hex
}

/** Latitude and longitude circles of the globe, as unit-sphere polylines. */
const WIRE: V3[][] = (() => {
  const out: V3[][] = []
  const N = 44
  for (let m = 0; m < 6; m++) {
    const lon = (m * Math.PI) / 6
    out.push(
      Array.from({ length: N + 1 }, (_, i) => {
        const a = (i / N) * TAU
        return rotY([Math.sin(a), Math.cos(a), 0], lon)
      }),
    )
  }
  for (const lat of [-0.9, -0.45, 0, 0.45, 0.9]) {
    const r = Math.cos(lat)
    out.push(
      Array.from({ length: N + 1 }, (_, i): V3 => {
        const a = (i / N) * TAU
        return [r * Math.cos(a), Math.sin(lat), r * Math.sin(a)]
      }),
    )
  }
  return out
})()

/** Fill a polygon given as x0, y0, x1, y1, … */
function poly(ctx: CanvasRenderingContext2D, ...xy: number[]) {
  ctx.beginPath()
  for (let i = 0; i < xy.length; i += 2) ctx.lineTo(xy[i], xy[i + 1])
  ctx.closePath()
  ctx.fill()
}

/** Glyph of an asset coin, drawn in a unit circle (the coin's radius is 1). */
function glyph(ctx: CanvasRenderingContext2D, kind: keyof typeof ASSET) {
  ctx.fillStyle = ASSET[kind].ink
  if (kind === 'btc') {
    ctx.font = '800 1.18px system-ui, -apple-system, "Segoe UI", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('B', 0.02, 0.05)
    for (const x of [-0.13, 0.11]) {
      ctx.fillRect(x, -0.66, 0.1, 0.2)
      ctx.fillRect(x, 0.5, 0.1, 0.2)
    }
  } else if (kind === 'eth') {
    // the upper kite and the lower chevron, each with a lighter right facet
    ctx.globalAlpha *= 0.72
    poly(ctx, 0, -0.66, 0.4, 0.02, 0, 0.26)
    poly(ctx, 0, 0.66, 0.4, 0.16, 0, 0.4)
    ctx.globalAlpha /= 0.72
    poly(ctx, 0, -0.66, -0.4, 0.02, 0, 0.26)
    poly(ctx, 0, 0.66, -0.4, 0.16, 0, 0.4)
  } else if (kind === 'sol') {
    const g = ctx.createLinearGradient(-0.5, 0.5, 0.5, -0.5)
    g.addColorStop(0, '#9945ff')
    g.addColorStop(1, '#14f195')
    ctx.fillStyle = g
    // three slanted bars, the middle one leaning the other way
    ;[-0.34, 0, 0.34].forEach((y, i) => {
      const k = i === 1 ? -0.1 : 0.1
      poly(ctx, -0.46 + k, y - 0.11, 0.46 + k, y - 0.11, 0.46 - k, y + 0.11, -0.46 - k, y + 0.11)
    })
  } else {
    // an ingot: the top face lighter, then the front face
    ctx.globalAlpha *= 0.62
    poly(ctx, -0.3, -0.3, 0.3, -0.3, 0.38, -0.04, -0.38, -0.04)
    ctx.globalAlpha /= 0.62
    poly(ctx, -0.38, 0.02, 0.38, 0.02, 0.54, 0.34, -0.54, 0.34)
  }
}

export function OrbCanvas({ rows }: { rows: readonly { symbol: string; change: number }[] }) {
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const palette = usePalette()
  const pal = useRef<Palette>(palette)
  const redraw = useRef<() => void>(() => {})
  const reduced = useReducedMotion()

  useEffect(() => {
    const el = wrap.current
    const canvas = cv.current
    const ctx = canvas?.getContext('2d')
    if (!el || !canvas || !ctx) return
    const hero = el.closest<HTMLElement>('[data-hero]')
    const mono = getComputedStyle(el).fontFamily
    let tokens: OrbToken[] = []
    let dpr = 1
    let w = 0
    let h = 0
    let time = STILL
    let raf = 0
    let last = 0
    let visible = true
    let yaw = 0
    let pitch = 0
    let yawTo = 0
    let pitchTo = 0

    const coin = (p: OrbPoint, cx: number, cy: number, R: number, grow: number) => {
      const c = pal.current
      const t = p.token
      const x = cx + p.x * R
      const y = cy + p.y * R
      const r = t.size * grow * R * p.s
      const near = clamp01((p.z + 0.8) / 1.6)
      const tone = t.tone === 'up' ? c.lime : t.tone === 'down' ? c.coral : c['muted-foreground']
      const rock = Math.sin(time * t.wobble + t.phase)
      const sx = Math.cos(0.85 * rock)
      const asset = t.kind === 'ticker' ? null : ASSET[t.kind]

      // the path it has just travelled
      ctx.lineCap = 'round'
      ctx.strokeStyle = asset ? asset.face : tone
      let px = x
      let py = y
      for (let k = 1; k <= TRAIL; k++) {
        const q = orbPoint(t, time - k * TRAIL_DT, yaw, pitch)
        const qx = cx + q.x * R
        const qy = cy + q.y * R
        ctx.globalAlpha = 0.5 * (1 - k / (TRAIL + 1)) * (0.25 + 0.75 * near)
        ctx.lineWidth = Math.max(0.6, r * 0.16 * (1 - k / (TRAIL + 2)))
        ctx.beginPath()
        ctx.moveTo(px, py)
        ctx.lineTo(qx, qy)
        ctx.stroke()
        px = qx
        py = qy
      }
      ctx.globalAlpha = 1

      ctx.save()
      ctx.translate(x, y)
      // the rim shows on the side the coin is turning away from
      ctx.fillStyle = asset ? alpha(asset.ink, 0.35) : alpha(tone, 0.55)
      ctx.beginPath()
      ctx.ellipse(-Math.sign(rock) * (1 - sx) * r * 0.5, 0, r * sx, r, 0, 0, TAU)
      ctx.fill()
      ctx.scale(sx, 1)
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, TAU)
      if (asset) {
        const g = ctx.createLinearGradient(-r, -r, r, r)
        g.addColorStop(0, asset.face)
        g.addColorStop(1, alpha(asset.face, 0.78))
        ctx.fillStyle = c.background
        ctx.fill()
        ctx.fillStyle = g
        ctx.fill()
        ctx.save()
        ctx.scale(r, r)
        glyph(ctx, t.kind as keyof typeof ASSET)
        ctx.restore()
      } else {
        ctx.fillStyle = c.panel
        ctx.fill()
        ctx.lineWidth = Math.max(1, r * 0.09)
        ctx.strokeStyle = tone
        ctx.stroke()
        const size = r * (t.label.length > 3 ? 0.52 : 0.62)
        if (size >= 6.5) {
          ctx.fillStyle = c.foreground
          ctx.font = `600 ${size.toFixed(1)}px ${mono}`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(t.label, 0, size * 0.06)
        } else {
          ctx.fillStyle = tone
          ctx.beginPath()
          ctx.arc(0, 0, r * 0.3, 0, TAU)
          ctx.fill()
        }
      }
      // a soft light on the upper left of every coin, then depth haze on the far ones
      const hl = ctx.createLinearGradient(-r, -r, r * 0.4, r * 0.6)
      hl.addColorStop(0, 'rgba(255,255,255,0.28)')
      hl.addColorStop(0.55, 'rgba(255,255,255,0)')
      ctx.fillStyle = hl
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, TAU)
      ctx.fill()
      ctx.fillStyle = alpha(c.background, (1 - near) * 0.62)
      ctx.beginPath()
      ctx.arc(0, 0, r + 0.6, 0, TAU)
      ctx.fill()
      ctx.restore()
    }

    const wire = (cx: number, cy: number, R: number, front: boolean) => {
      const spin = time * 0.06 + yaw
      ctx.beginPath()
      for (const line of WIRE) {
        let prev: { x: number; y: number; z: number } | null = null
        for (const v of line) {
          const q = rotX(rotY(v, spin), pitch + 0.32)
          const s = project(q)
          const cur = { x: cx + s.x * R * 0.985, y: cy + s.y * R * 0.985, z: q[2] }
          if (prev && prev.z + cur.z > 0 === front) {
            ctx.moveTo(prev.x, prev.y)
            ctx.lineTo(cur.x, cur.y)
          }
          prev = cur
        }
      }
      ctx.lineWidth = 1
      ctx.strokeStyle = pal.current.foreground
      ctx.globalAlpha = front ? 0.11 : 0.06
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const R = (Math.min(w, h) / 2) * DISC
      if (!(R > 6)) return // zero-size layout: nothing to draw
      const c = pal.current
      const cx = w / 2
      const cy = h / 2
      // small moons get larger coins so the glyphs stay readable
      const grow = Math.min(1.5, Math.max(1, 150 / R))
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, TAU)
      ctx.clip()
      // the body of the glass: lighter where the light enters, upper left
      const body = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.05, cx, cy, R)
      body.addColorStop(0, alpha(c.foreground, 0.12))
      body.addColorStop(0.6, alpha(c.foreground, 0.045))
      body.addColorStop(1, alpha(c.foreground, 0.02))
      ctx.fillStyle = body
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2)
      // light of the lit limb spilling in from the right
      const spill = ctx.createRadialGradient(cx + R * 0.9, cy, 0, cx + R * 0.9, cy, R * 1.25)
      spill.addColorStop(0, alpha(c.lime, 0.2))
      spill.addColorStop(1, alpha(c.lime, 0))
      ctx.fillStyle = spill
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2)
      wire(cx, cy, R, false)
      for (const p of orbFrame(tokens, time, yaw, pitch)) coin(p, cx, cy, R, grow)
      wire(cx, cy, R, true)
      // glass gets denser toward its edge
      const edge = ctx.createRadialGradient(cx, cy, R * 0.72, cx, cy, R)
      edge.addColorStop(0, alpha(c.foreground, 0))
      edge.addColorStop(1, alpha(c.foreground, 0.13))
      ctx.fillStyle = edge
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2)
      ctx.restore()
    }
    redraw.current = draw

    const resize = () => {
      const r = el.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = r.width
      h = r.height
      canvas.width = Math.max(0, Math.round(w * dpr))
      canvas.height = Math.max(0, Math.round(h * dpr))
      // fewer tickers in a small moon; the four assets always
      const half = Math.min(w, h) / 2
      tokens = buildOrb(rows, half < 100 ? 3 : half < 170 ? 5 : 7)
      el.dataset.tokens = String(tokens.length)
      draw()
    }

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      time += dt
      yaw = damp(yaw, yawTo, 4, dt)
      pitch = damp(pitch, pitchTo, 4, dt)
      draw()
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
    // a fine pointer anywhere over the hero turns the orb a little
    const move = (e: PointerEvent) => {
      if (!hero) return
      const [tx, ty] = tiltOf(e.clientX, e.clientY, hero.getBoundingClientRect())
      yawTo = tx * 0.6
      pitchTo = ty * 0.38
    }
    const leave = () => {
      yawTo = pitchTo = 0
    }

    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    let io: IntersectionObserver | undefined
    const fine = !reduced && !!window.matchMedia?.('(pointer: fine)').matches
    if (!reduced) {
      io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting
        sync()
      })
      io.observe(el)
      document.addEventListener('visibilitychange', sync)
      sync()
    }
    if (fine && hero) {
      hero.addEventListener('pointermove', move)
      hero.addEventListener('pointerleave', leave)
    }
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      hero?.removeEventListener('pointermove', move)
      hero?.removeEventListener('pointerleave', leave)
    }
  }, [rows, reduced])

  // a theme change repaints with the new colours without restarting the scene
  useEffect(() => {
    pal.current = palette
    redraw.current()
  }, [palette])

  return (
    <div ref={wrap} data-orb aria-hidden="true" className="hero-orb f-mono">
      <canvas ref={cv} />
    </div>
  )
}
