/**
 * Hero background: a slow, seamless 30 s canvas loop behind the landing hero.
 *
 * Midnight-navy void, a perspective grid receding to a horizon, a rising crescent moon
 * rim-lit in cyan with a thin gold edge, the VietLens lens mark as a luminous wireframe
 * mesh that gently dissolves and re-assembles, upward-trending price curves and candles,
 * drifting data particles, faint numeric glyphs, light beams and bokeh. A slow push-in with
 * parallax per depth layer. The left side of the frame is kept calm for the headline.
 *
 * Every frame is a pure function of the loop phase p ∈ [0, 1): all periodic terms use whole
 * cycles of 2πp and every wrapping element fades out at its wrap point, so frame(1) = frame(0).
 * Pauses off-screen; prefers-reduced-motion draws one still frame. Decorative (aria-hidden).
 */
import { useEffect, useRef } from 'react'
import { VIETLENS_MARK_PATH, useReducedMotion } from './primitives'

const LOOP_S = 30
const TAU = Math.PI * 2

type Tone = {
  dark: boolean
  cyan: string
  cyanRgb: string
  gold: string
  goldRgb: string
  whiteRgb: string
  meshRgb: string
  blend: GlobalCompositeOperation
  gain: number
}

const DARK_TONE: Tone = {
  dark: true,
  cyan: '#5fe6ff',
  cyanRgb: '95,230,255',
  gold: '#f6c76d',
  goldRgb: '246,199,109',
  whiteRgb: '235,248,255',
  meshRgb: '95,230,255',
  blend: 'lighter',
  gain: 1,
}
const LIGHT_TONE: Tone = {
  dark: false,
  cyan: '#0e7fa3',
  cyanRgb: '14,127,163',
  gold: '#a87400',
  goldRgb: '168,116,0',
  whiteRgb: '22,48,90',
  meshRgb: '18,52,98',
  blend: 'source-over',
  gain: 0.75,
}

/* ------------------------------------------------------------------ helpers */

/** Deterministic PRNG (mulberry32) so the scene is identical on every load. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
/** 0 → 1 → 0 bump over [0, 1]; used to fade wrapping elements in and out. */
const bump = (u: number) => Math.sin(Math.PI * clamp01(u))
const frac = (x: number) => x - Math.floor(x)

/** Soft round sprite (radial falloff), drawn once and scaled with drawImage. */
function makeSprite(rgb: string, hard = 0.0) {
  const s = 64
  const c = document.createElement('canvas')
  c.width = c.height = s
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
  grad.addColorStop(0, `rgba(${rgb},1)`)
  grad.addColorStop(hard, `rgba(${rgb},${hard ? 0.9 : 0.55})`)
  grad.addColorStop(1, `rgba(${rgb},0)`)
  g.fillStyle = grad
  g.fillRect(0, 0, s, s)
  return c
}

/* ------------------------------------------------------------- lens mesh */

type Node = { x: number; y: number; dx: number; dy: number; ph: number; edge: boolean }
type Mesh = { nodes: Node[]; links: [number, number][]; outline: number[] }

/**
 * Sample the VietLens lens path (64×64 viewBox) into outline + interior nodes and link each
 * node to its nearest neighbours: a triangulated-looking holographic mesh.
 */
function buildLensMesh(): Mesh {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.style.position = 'absolute'
  const path = document.createElementNS(NS, 'path')
  path.setAttribute('d', VIETLENS_MARK_PATH)
  svg.appendChild(path)
  document.body.appendChild(svg)
  const len = path.getTotalLength()
  const rand = rng(7)
  const nodes: Node[] = []
  const OUT = 78
  for (let i = 0; i < OUT; i++) {
    const pt = path.getPointAtLength((i / OUT) * len)
    nodes.push(node(pt.x, pt.y, true))
  }
  svg.remove()

  const probe = document.createElement('canvas').getContext('2d')!
  const p2d = new Path2D(VIETLENS_MARK_PATH)
  let tries = 0
  while (nodes.length < OUT + 70 && tries++ < 4000) {
    const x = 6 + rand() * 50
    const y = 4 + rand() * 58
    if (!probe.isPointInPath(p2d, x, y, 'evenodd')) continue
    if (nodes.some((n) => (n.x - x) ** 2 + (n.y - y) ** 2 < 16)) continue
    nodes.push(node(x, y, false))
  }

  const links = new Set<string>()
  const out: [number, number][] = []
  const add = (a: number, b: number) => {
    const k = a < b ? `${a}-${b}` : `${b}-${a}`
    if (!links.has(k)) {
      links.add(k)
      out.push([a, b])
    }
  }
  for (let i = 0; i < OUT; i++) add(i, (i + 1) % OUT)
  nodes.forEach((n, i) => {
    const near = nodes
      .map((m, j) => [j, (m.x - n.x) ** 2 + (m.y - n.y) ** 2] as const)
      .filter(([j, d]) => j !== i && d < 90)
      .sort((a, b) => a[1] - b[1])
      .slice(0, n.edge ? 2 : 4)
    near.forEach(([j]) => add(i, j))
  })
  return { nodes, links: out, outline: Array.from({ length: OUT }, (_, i) => i) }

  function node(x: number, y: number, edge: boolean): Node {
    const a = rand() * TAU
    return { x, y, dx: Math.cos(a), dy: Math.sin(a) - 0.6, ph: rand(), edge }
  }
}

/* ------------------------------------------------------------ static decor */

type Speck = { x: number; y: number; r: number; s: number; ph: number; amp: number; gold: boolean }
type Glyph = { x: number; y: number; text: string; ph: number }

function buildDecor() {
  const r = rng(42)
  const particles: Speck[] = Array.from({ length: 150 }, () => ({
    x: 0.3 + r() * 0.72,
    y: r(),
    r: 0.4 + r() * 1.3,
    s: 1 + Math.floor(r() * 2),
    ph: r(),
    amp: 0.004 + r() * 0.012,
    gold: r() < 0.16,
  }))
  const bokeh: Speck[] = Array.from({ length: 22 }, () => ({
    x: 0.42 + r() * 0.62,
    y: r(),
    r: 10 + r() * 34,
    s: 1,
    ph: r(),
    amp: 0.01 + r() * 0.02,
    gold: r() < 0.3,
  }))
  const glyphs: Glyph[] = Array.from({ length: 16 }, (_, i) => {
    const v = 900 + r() * 1400
    const d = (r() * 6 - 2).toFixed(2)
    const opts = [v.toFixed(1), `${Number(d) >= 0 ? '+' : ''}${d}`, (r() * 100).toFixed(2)]
    return { x: 0.5 + r() * 0.48, y: r(), text: opts[i % 3], ph: r() }
  })
  return { particles, bokeh, glyphs }
}

/* -------------------------------------------------------------- the scene */

type Scene = {
  mesh: Mesh
  decor: ReturnType<typeof buildDecor>
  moon: HTMLCanvasElement
  moonR: number
  lay: Layout
  dot: { cyan: HTMLCanvasElement; gold: HTMLCanvasElement; white: HTMLCanvasElement }
  soft: { cyan: HTMLCanvasElement; gold: HTMLCanvasElement }
}

/** Where the scene sits, in canvas CSS px: the box of the hero's `[data-hero-scene]` slot. */
type Layout = { wide: boolean; ax: number; ay: number; aw: number; ah: number }

/** Crescent moon with halo, cyan rim light and a thin gold outer edge (pre-rendered). */
function renderMoon(R: number, tone: Tone, dpr: number) {
  const pad = R * 1.25
  const size = Math.ceil((R + pad) * 2)
  const c = document.createElement('canvas')
  c.width = c.height = Math.ceil(size * dpr)
  const g = c.getContext('2d')!
  g.scale(dpr, dpr)
  const o = size / 2

  // Lit disc: cool white core falling off to cyan, then navy toward the terminator.
  const body = g.createRadialGradient(o + R * 0.45, o - R * 0.35, R * 0.1, o, o, R)
  if (tone.dark) {
    body.addColorStop(0, 'rgba(236,250,255,0.95)')
    body.addColorStop(0.45, 'rgba(150,226,255,0.75)')
    body.addColorStop(1, 'rgba(40,110,170,0.55)')
  } else {
    body.addColorStop(0, 'rgba(120,205,235,0.95)')
    body.addColorStop(0.5, 'rgba(40,140,190,0.9)')
    body.addColorStop(1, 'rgba(18,70,130,0.9)')
  }
  g.fillStyle = body
  g.beginPath()
  g.arc(o, o, R, 0, TAU)
  g.fill()

  // Rim light: cyan glow ring + thin gold edge on the outer limb.
  g.save()
  g.shadowColor = tone.cyan
  g.shadowBlur = R * 0.22
  g.strokeStyle = `rgba(${tone.cyanRgb},0.9)`
  g.lineWidth = Math.max(1.5, R * 0.018)
  g.beginPath()
  g.arc(o, o, R * 0.995, -Math.PI * 0.62, Math.PI * 0.66)
  g.stroke()
  g.restore()
  g.strokeStyle = `rgba(${tone.goldRgb},0.95)`
  g.lineWidth = Math.max(1, R * 0.008)
  g.beginPath()
  g.arc(o, o, R * 1.012, -Math.PI * 0.42, Math.PI * 0.46)
  g.stroke()

  // Carve the crescent: a soft-edged shadow disc offset toward upper-left.
  g.globalCompositeOperation = 'destination-out'
  const sx = o - R * 0.42
  const sy = o - R * 0.16
  const cut = g.createRadialGradient(sx, sy, R * 0.82, sx, sy, R * 1.0)
  cut.addColorStop(0, 'rgba(0,0,0,1)')
  cut.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = cut
  g.beginPath()
  g.arc(sx, sy, R * 1.02, 0, TAU)
  g.fill()

  // Dark side (occludes what is behind the moon), then the halo, both behind the crescent.
  g.globalCompositeOperation = 'destination-over'
  const night = g.createRadialGradient(o, o, R * 0.2, o, o, R)
  night.addColorStop(0, tone.dark ? 'rgba(6,14,32,0.96)' : 'rgba(239,245,233,0.92)')
  night.addColorStop(1, tone.dark ? 'rgba(12,30,60,0.96)' : 'rgba(228,238,236,0.92)')
  g.fillStyle = night
  g.beginPath()
  g.arc(o, o, R, 0, TAU)
  g.fill()
  const halo = g.createRadialGradient(o + R * 0.3, o, R * 0.6, o, o, R + pad)
  halo.addColorStop(0, `rgba(${tone.cyanRgb},${tone.dark ? 0.22 : 0.14})`)
  halo.addColorStop(0.4, `rgba(${tone.cyanRgb},${tone.dark ? 0.07 : 0.05})`)
  halo.addColorStop(1, `rgba(${tone.cyanRgb},0)`)
  g.fillStyle = halo
  g.fillRect(0, 0, size, size)
  g.globalCompositeOperation = 'source-over'
  g.strokeStyle = `rgba(${tone.cyanRgb},0.1)`
  g.lineWidth = 1
  g.beginPath()
  g.arc(o, o, R, 0, TAU)
  g.stroke()
  return c
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  sc: Scene,
  tone: Tone,
  W: number,
  H: number,
  dpr: number,
  p: number,
) {
  const { wide, ax, ay, aw, ah } = sc.lay
  const cos1 = Math.cos(TAU * p)
  const sin1 = Math.sin(TAU * p)
  const breathe = 0.5 - 0.5 * cos1 // 0 → 1 → 0 over the loop: push-in and back
  const moonR = sc.moonR
  const mx = ax + aw * (wide ? 0.6 : 0.62)
  const my = ay + ah * (wide ? 0.42 : 0.45) - breathe * ah * 0.05 // slow rise
  const horizon = ay + ah * 0.74
  const cx = mx
  const cy = my
  const g = tone.gain

  /** Camera for a depth layer: push-in grows with depth, parallax drifts with depth. */
  const layer = (depth: number) => {
    const s = 1 + 0.045 * depth * breathe
    const dx = sin1 * 10 * depth
    const dy = Math.sin(TAU * p + 1.1) * 4 * depth
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (cx * (1 - s) + dx), dpr * (cy * (1 - s) + dy))
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.globalCompositeOperation = tone.blend

  /* Volumetric beams from upper right, breathing slowly. */
  layer(0.2)
  for (let i = 0; i < 3; i++) {
    const a = 0.05 + 0.035 * (0.5 + 0.5 * Math.sin(TAU * p + i * 2.1))
    const bx = mx + moonR * (0.2 + i * 0.5)
    ctx.save()
    ctx.translate(bx, -H * 0.05)
    ctx.rotate(0.42 + i * 0.07)
    const w = moonR * (0.5 + i * 0.25)
    const grad = ctx.createLinearGradient(0, 0, 0, H * 1.2)
    grad.addColorStop(0, `rgba(${tone.cyanRgb},${a * g})`)
    grad.addColorStop(0.6, `rgba(${tone.cyanRgb},${a * 0.35 * g})`)
    grad.addColorStop(1, `rgba(${tone.cyanRgb},0)`)
    ctx.fillStyle = grad
    ctx.fillRect(-w / 2, 0, w, H * 1.2)
    ctx.restore()
  }

  /* Perspective grid floor. */
  layer(0.3)
  ctx.lineWidth = 1
  const floor = H - horizon
  const spread = W * 0.11
  for (let i = -16; i <= 16; i++) {
    const xb = mx + i * spread
    const a = 0.16 * (1 - Math.abs(i) / 17) * g
    const grad = ctx.createLinearGradient(0, horizon, 0, H)
    grad.addColorStop(0, `rgba(${tone.cyanRgb},0)`)
    grad.addColorStop(1, `rgba(${tone.cyanRgb},${a})`)
    ctx.strokeStyle = grad
    ctx.beginPath()
    ctx.moveTo(mx + i * spread * 0.04, horizon)
    ctx.lineTo(xb, H + 4)
    ctx.stroke()
  }
  const ZMAX = 12
  const scroll = frac(p * 6) // 6 rows pass per loop
  for (let j = 0; j < ZMAX; j++) {
    const z = ZMAX - j - scroll + 0.0001 // far → near
    if (z < 0.6) continue
    const y = horizon + floor / z
    if (y > H + 2) continue
    const a = 0.2 * (1 - z / ZMAX) ** 1.6 * Math.min(1, (ZMAX - z) / 1.5) * g
    ctx.strokeStyle = `rgba(${tone.cyanRgb},${a})`
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(W, y)
    ctx.stroke()
  }
  const hz = ctx.createLinearGradient(0, 0, W, 0)
  hz.addColorStop(0, `rgba(${tone.cyanRgb},0)`)
  hz.addColorStop(0.7, `rgba(${tone.cyanRgb},${0.28 * g})`)
  hz.addColorStop(1, `rgba(${tone.cyanRgb},0.05)`)
  ctx.strokeStyle = hz
  ctx.beginPath()
  ctx.moveTo(0, horizon)
  ctx.lineTo(W, horizon)
  ctx.stroke()

  /* Far data particles (small, dim: shallow depth of field). */
  layer(0.4)
  for (const s of sc.decor.particles) {
    if (s.r > 1) continue
    drawParticle(s, 0.5)
  }

  /* Faint numeric glyphs drifting upward. */
  ctx.font = `500 ${wide ? 10 : 9}px var(--font-app-mono, 'IBM Plex Mono'), monospace`
  for (const gl of wide ? sc.decor.glyphs : []) {
    const u = frac(gl.y - p) // one pass per loop, bottom → top
    const a = 0.16 * bump(u) * g
    ctx.fillStyle = `rgba(${tone.cyanRgb},${a})`
    ctx.fillText(gl.text, gl.x * W + Math.sin(TAU * (p + gl.ph)) * 6, u * H)
  }

  /* Moon. */
  layer(0.55)
  const md = sc.moon.width / dpr
  ctx.globalCompositeOperation = 'source-over' // the dark side occludes beams and grid
  ctx.globalAlpha = 0.92 + 0.08 * Math.sin(TAU * p * 2)
  ctx.drawImage(sc.moon, mx - md / 2, my - md / 2, md, md)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = tone.blend

  /* Price curves and candles, trending upward left → right. */
  layer(0.75)
  const x0 = wide ? ax - aw * 0.3 : W * 0.02
  const x1 = W * 1.04
  const curve = (c: number, x: number) => {
    const u = (x - x0) / (x1 - x0)
    const base = ay + ah * (1.02 - c * 0.1) - u * ah * (0.55 + c * 0.08)
    return (
      base +
      Math.sin(u * 7.1 + TAU * p + c * 1.7) * ah * 0.026 +
      Math.sin(u * 15.3 - TAU * p * 2 + c) * ah * 0.011 +
      Math.sin(u * 3.2 + TAU * p + c * 2.9) * ah * 0.017
    )
  }
  const fadeIn = (x: number) => smooth(x0, x0 + W * 0.2, x)
  for (let c = 0; c < 3; c++) {
    const rgb = c === 1 ? tone.goldRgb : tone.cyanRgb
    const strength = c === 0 ? 1 : 0.55
    const grad = ctx.createLinearGradient(x0, 0, x1, 0)
    grad.addColorStop(0, `rgba(${rgb},0)`)
    grad.addColorStop(0.3, `rgba(${rgb},${0.5 * strength * g})`)
    grad.addColorStop(1, `rgba(${rgb},${0.8 * strength * g})`)
    for (const [w, a] of [
      [7, 0.12],
      [1.3, 1],
    ] as const) {
      ctx.globalAlpha = a
      ctx.strokeStyle = grad
      ctx.lineWidth = w
      ctx.beginPath()
      for (let x = x0; x <= x1; x += 6) {
        const y = curve(c, x)
        if (x === x0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    // Fixed nodes on the curve plus pulses flowing along it (fade at both ends to wrap).
    const sprite = c === 1 ? sc.dot.gold : sc.dot.cyan
    for (let k = 0; k < 7; k++) {
      const x = x0 + (x1 - x0) * (0.18 + k * 0.12 + c * 0.03)
      const a = fadeIn(x) * (0.55 + 0.45 * Math.sin(TAU * p * 2 + k + c)) * strength
      dot(sprite, x, curve(c, x), 5, a)
    }
    for (let k = 0; k < 2; k++) {
      const u = frac(p * (2 + c) + k * 0.5 + c * 0.21)
      const x = x0 + (x1 - x0) * u
      dot(sc.dot.white, x, curve(c, x), 9, bump(u) * fadeIn(x) * 0.9)
    }
  }
  // Candles ride just under the main curve and scroll left; 48 shifts per loop with a
  // 48-candle pattern keeps the wrap seamless.
  const K = 48
  const step = Math.max(9, W / 78)
  const shift = p * K * step
  ctx.lineWidth = 1
  for (let j = 0; j < Math.ceil((x1 - x0) / step) + K + 2; j++) {
    const x = x0 + j * step - shift
    if (x < x0 - step || x > x1) continue
    const h = hash(((j % K) + K) % K)
    const h2 = hash((((j % K) + K) % K) + 99)
    const yc = curve(0, x) + ah * 0.1
    const up = h > 0.36
    const body = (0.25 + h2 * 0.9) * step * 1.5
    const wick = body + step * (0.4 + hash((j % K) + 7) * 1.2)
    const a = fadeIn(x) * smooth(x1, x1 - W * 0.08, x) * 0.55 * g
    const rgb = up ? tone.cyanRgb : tone.goldRgb
    ctx.strokeStyle = `rgba(${rgb},${a * 0.7})`
    ctx.beginPath()
    ctx.moveTo(x, yc - wick / 2)
    ctx.lineTo(x, yc + wick / 2)
    ctx.stroke()
    ctx.fillStyle = `rgba(${rgb},${a * (up ? 0.6 : 0.4)})`
    ctx.fillRect(x - step * 0.22, yc - body / 2, step * 0.44, body)
  }

  /* VietLens mark: a holographic wireframe in front of the moon. */
  layer(0.9)
  const hs = (moonR * 1.75) / 58
  const hx = mx - moonR * 0.95
  const hy = my - moonR * 0.9
  const scan = 0.5 - 0.5 * Math.cos(TAU * p) // 0 → 1 → 0: scan line down and back up
  const pos = sc.mesh.nodes.map((n) => {
    const wave = 0.5 + 0.5 * Math.sin(TAU * p - (n.x / 64) * TAU * 0.8 + n.ph * 1.2)
    const dis = smooth(0.62, 1, wave) // only part of the head dissolves at a time
    const jit = Math.sin(TAU * (p * 3 + n.ph)) * 0.35
    const x = hx + (n.x + n.dx * dis * 9 + jit) * hs
    const y = hy + (n.y + n.dy * dis * 9 + jit * 0.6) * hs
    const sb = Math.exp(-(((n.y / 64 - scan) * 7) ** 2)) // scan highlight
    return { x, y, a: (1 - 0.85 * dis) * (0.7 + 0.6 * sb), sb }
  })
  for (const [a, b] of sc.mesh.links) {
    const A = pos[a]
    const B = pos[b]
    const rim = sc.mesh.nodes[a].edge && sc.mesh.nodes[b].edge
    ctx.lineWidth = rim ? 1.3 : 0.8
    const al = Math.min(A.a, B.a) * (rim ? 0.95 : 0.4) * g
    if (al < 0.02) continue
    ctx.strokeStyle = `rgba(${tone.meshRgb},${al})`
    ctx.beginPath()
    ctx.moveTo(A.x, A.y)
    ctx.lineTo(B.x, B.y)
    ctx.stroke()
  }
  pos.forEach((q, i) => {
    const n = sc.mesh.nodes[i]
    const sprite = i % 11 === 0 ? sc.dot.gold : n.edge ? sc.dot.cyan : sc.dot.white
    dot(sprite, q.x, q.y, n.edge ? 5 + q.sb * 5 : 3.5, q.a * (n.edge ? 1 : 0.55))
  })
  // Eye: a small steady gold node.
  dot(sc.dot.gold, hx + 34.6 * hs, hy + 20.4 * hs, 8, 0.9)

  /* Near particles and foreground bokeh. */
  layer(1.1)
  for (const s of sc.decor.particles) {
    if (s.r <= 1) continue
    drawParticle(s, 0.8)
  }
  layer(1.4)
  for (const b of sc.decor.bokeh) {
    const x = (b.x + Math.sin(TAU * (p + b.ph)) * b.amp) * W
    const y = (b.y + Math.cos(TAU * (p + b.ph)) * b.amp * 1.5) * H
    const a = (0.05 + 0.05 * Math.sin(TAU * (p * 2 + b.ph))) * g
    const sp = b.gold ? sc.soft.gold : sc.soft.cyan
    ctx.globalAlpha = a
    ctx.drawImage(sp, x - b.r, y - b.r, b.r * 2, b.r * 2)
  }
  ctx.globalAlpha = 1

  /* Keep the headline side calm: fade everything toward the left on wide layouts. */
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = 'destination-in'
  const m = wide
    ? ctx.createLinearGradient(0, 0, ctx.canvas.width, 0)
    : ctx.createLinearGradient(0, 0, 0, ctx.canvas.height)
  if (wide) {
    m.addColorStop(0, 'rgba(0,0,0,0.06)')
    m.addColorStop(0.36, 'rgba(0,0,0,0.12)')
    m.addColorStop(0.52, 'rgba(0,0,0,0.85)')
    m.addColorStop(1, 'rgba(0,0,0,1)')
  } else {
    // Stacked layout: the scene sits below the copy; keep it quiet behind the text.
    m.addColorStop(0, 'rgba(0,0,0,0.18)')
    m.addColorStop(clamp01((ay - ah * 0.15) / H), 'rgba(0,0,0,0.22)')
    m.addColorStop(clamp01((ay + ah * 0.1) / H), 'rgba(0,0,0,1)')
    m.addColorStop(1, 'rgba(0,0,0,1)')
  }
  ctx.fillStyle = m
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.globalCompositeOperation = 'source-over'

  function dot(sprite: HTMLCanvasElement, x: number, y: number, size: number, a: number) {
    if (a <= 0.01) return
    ctx.globalAlpha = Math.min(1, a * g)
    ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size)
    ctx.globalAlpha = 1
  }
  function drawParticle(s: Speck, base: number) {
    const u = frac(s.y - p * s.s) // drifts upward, whole passes per loop
    const x = (s.x + Math.sin(TAU * (p + s.ph)) * s.amp) * W
    const a = base * bump(u) * (0.5 + 0.5 * Math.sin(TAU * (p * 3 + s.ph)))
    dot(s.gold ? sc.dot.gold : sc.dot.cyan, x, u * H, s.r * 4, a)
  }
}

/* -------------------------------------------------------------- component */

function readTone(): Tone {
  return document.documentElement.getAttribute('data-theme') === 'light' ? LIGHT_TONE : DARK_TONE
}

export function HeroBackdrop({ className = '' }: { className?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reduced = useReducedMotion()

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!wrap || !canvas || !ctx) return

    const mesh = buildLensMesh()
    const decor = buildDecor()
    let tone = readTone()
    let W = 0
    let H = 0
    let dpr = 1
    let scene: Scene | null = null
    let raf = 0
    let visible = true
    const start = performance.now()

    const rebuild = () => {
      const r = wrap.getBoundingClientRect()
      W = Math.max(1, r.width)
      H = Math.max(1, r.height)
      dpr = Math.min(window.devicePixelRatio || 1, 1.75)
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      const slot = wrap.parentElement?.querySelector<HTMLElement>('[data-hero-scene]')
      const sr = slot?.getBoundingClientRect()
      const lay: Layout =
        sr && sr.height > 0
          ? {
              wide: sr.left - r.left > W * 0.3,
              ax: sr.left - r.left,
              ay: sr.top - r.top,
              aw: sr.width,
              ah: sr.height,
            }
          : { wide: W >= 1280, ax: W * 0.5, ay: H * 0.15, aw: W * 0.45, ah: H * 0.7 }
      const moonR = Math.min(lay.ah * (lay.wide ? 0.36 : 0.34), lay.aw * (lay.wide ? 0.3 : 0.26))
      scene = {
        mesh,
        decor,
        moon: renderMoon(moonR, tone, dpr),
        moonR,
        lay,
        dot: {
          cyan: makeSprite(tone.cyanRgb, 0.25),
          gold: makeSprite(tone.goldRgb, 0.25),
          white: makeSprite(tone.whiteRgb, 0.3),
        },
        soft: { cyan: makeSprite(tone.cyanRgb), gold: makeSprite(tone.goldRgb) },
      }
      wrap.dataset.tone = tone.dark ? 'dark' : 'light'
    }
    const paint = (now: number) => {
      if (!scene) return
      const p = reduced ? 0.18 : frac((now - start) / 1000 / LOOP_S)
      drawFrame(ctx, scene, tone, W, H, dpr, p)
    }
    const tick = (now: number) => {
      paint(now)
      raf = visible && !reduced ? requestAnimationFrame(tick) : 0
    }
    const kick = () => {
      if (!raf && visible && !reduced) raf = requestAnimationFrame(tick)
    }

    rebuild()
    paint(performance.now())
    kick()

    const ro = new ResizeObserver(() => {
      rebuild()
      paint(performance.now())
    })
    ro.observe(wrap)
    const slot = wrap.parentElement?.querySelector('[data-hero-scene]')
    if (slot) ro.observe(slot)
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      kick()
    })
    io.observe(wrap)
    const mo = new MutationObserver(() => {
      tone = readTone()
      rebuild()
      paint(performance.now())
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      mo.disconnect()
    }
  }, [reduced])

  return (
    <div ref={wrapRef} aria-hidden className={`hm-hero-backdrop ${className}`}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
    </div>
  )
}
