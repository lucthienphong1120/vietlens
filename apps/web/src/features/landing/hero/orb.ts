/**
 * Pure model of the hero orb: what floats inside the glass moon and where each token is at a
 * given time. Units: the sphere has radius 1. No DOM.
 *
 * Honesty: tickers are real symbols of the session and their tone is the sign of their real
 * change. BTC, ETH, SOL and gold are decoration: the product has no data for them, so they
 * carry no figure at all.
 */
import { rng } from '../../../lib/format'
import { project, rotX, rotY, type V3 } from '../motion/space'

export const ORB_ASSETS = ['btc', 'eth', 'sol', 'gold'] as const
export type OrbKind = (typeof ORB_ASSETS)[number] | 'ticker'
export type OrbTone = 'up' | 'down' | 'flat'

export interface OrbToken {
  id: string
  kind: OrbKind
  /** Text on a ticker coin; the asset's name otherwise (assets are drawn as glyphs). */
  label: string
  /** Sign of the ticker's change of the day; null for the assets. */
  tone: OrbTone | null
  /** Coin radius. */
  size: number
  /** Orbit radius. */
  r: number
  /** Tilt of the orbit plane, radians. */
  incl: number
  /** Turn of the orbit plane around the vertical axis, radians. */
  node: number
  /** Radians per second; the sign is the direction. */
  speed: number
  phase: number
  /** How fast the coin rocks around its own axis, radians per second. */
  wobble: number
}

export interface OrbPoint {
  token: OrbToken
  /** Projected position, sphere radius = 1. */
  x: number
  y: number
  /** Depth after the orb's turn: −1 far … +1 near. */
  z: number
  /** Perspective size factor (1 on the middle plane). */
  s: number
}

const ASSET_R = [0.46, 0.6, 0.7, 0.34]
const ASSET_LABEL = { btc: 'BTC', eth: 'ETH', sol: 'SOL', gold: 'XAU' } as const
const TAU = Math.PI * 2

/**
 * The four assets, then up to `maxTickers` unique tickers in the order given. Every orbit keeps
 * its whole coin inside the glass.
 */
export function buildOrb(
  rows: readonly { symbol: string; change: number }[],
  maxTickers = 7,
  seed = 7,
): OrbToken[] {
  const rand = rng(seed)
  let k = 0
  const orbit = (r: number) => ({
    r,
    // planes fan out by the golden angle and lean alternately, so coins rarely bunch up
    incl: (k % 2 ? -1 : 1) * (0.3 + rand() * 0.85),
    node: k++ * 2.39996 + rand() * 0.5,
    // inner tokens go round faster, as in any orbit; the direction is mixed
    speed: ((0.17 + rand() * 0.1) / (0.35 + r)) * (rand() < 0.5 ? -1 : 1),
    phase: rand() * TAU,
    wobble: 0.5 + rand() * 0.6,
  })
  const tokens: OrbToken[] = ORB_ASSETS.map((kind, i) => ({
    id: kind,
    kind,
    label: ASSET_LABEL[kind],
    tone: null,
    size: 0.142,
    ...orbit(ASSET_R[i]),
  }))
  const symbols: { symbol: string; change: number }[] = []
  for (const row of rows) {
    if (symbols.length >= maxTickers) break
    if (!symbols.some((s) => s.symbol === row.symbol)) symbols.push(row)
  }
  symbols.forEach((row, i) => {
    // shells from the core outward, so the coins spread through the whole volume
    const shell = symbols.length > 1 ? i / (symbols.length - 1) : 0.5
    tokens.push({
      id: row.symbol,
      kind: 'ticker',
      label: row.symbol,
      tone: row.change > 0 ? 'up' : row.change < 0 ? 'down' : 'flat',
      size: 0.112,
      ...orbit(0.38 + shell * 0.34 + (rand() - 0.5) * 0.04),
    })
  })
  return tokens
}

/** Where a token is on its own orbit at `time` (seconds), before the orb's turn. */
export function orbitPos(t: OrbToken, time: number): V3 {
  const a = t.phase + t.speed * time
  // a slow breath in and out keeps the motion from looking mechanical
  const r = t.r * (1 + 0.035 * Math.sin(time * 0.6 + t.phase))
  return rotY(rotX([r * Math.cos(a), 0, r * Math.sin(a)], t.incl), t.node)
}

/** A token as seen after the orb's own turn (`yaw` around the vertical, then `pitch`). */
export function orbPoint(token: OrbToken, time: number, yaw: number, pitch: number): OrbPoint {
  const p = rotX(rotY(orbitPos(token, time), yaw), pitch)
  const { x, y, s } = project(p)
  return { token, x, y, z: p[2], s }
}

/** Every token at `time`, sorted far → near so that painting in order gives correct overlap. */
export function orbFrame(
  tokens: readonly OrbToken[],
  time: number,
  yaw: number,
  pitch: number,
): OrbPoint[] {
  return tokens.map((t) => orbPoint(t, time, yaw, pitch)).sort((a, b) => a.z - b.z)
}
