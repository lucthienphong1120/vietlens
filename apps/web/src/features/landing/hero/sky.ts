/** Pure layout of the hero sky: seeded stars and one tide line per sector. No DOM. */
import { clamp, rng } from '../../../lib/format'
import type { PhaseKey } from '../../../lib/domain'

export interface SkyStar {
  x: number
  y: number
  r: number
  /** Base alpha 0.1…0.6. */
  a: number
  /** Twinkle phase, radians. */
  tw: number
}

export interface SkyTide {
  id: string
  phase: PhaseKey
  showcase: boolean
  /** Resting y in px. */
  base: number
  amp: number
  /** Wavelength in px. */
  len: number
  speed: number
  shift: number
}

export interface SkyLayout {
  w: number
  h: number
  stars: SkyStar[]
  tides: SkyTide[]
}

export function buildSky(
  w: number,
  h: number,
  sectors: { id: string; phase: PhaseKey; score: number }[],
  showcaseId: string | null,
  seed = 1,
): SkyLayout {
  if (!(Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0))
    return { w: 0, h: 0, stars: [], tides: [] }
  const rand = rng(seed)
  const count = Math.round(clamp((w * h) / 9000, 24, 260))
  const stars: SkyStar[] = Array.from({ length: count }, () => ({
    x: rand() * w,
    y: (rand() < 0.85 ? rand() * 0.7 : 0.7 + rand() * 0.3) * h,
    r: 0.4 + rand(),
    a: 0.1 + rand() * 0.5,
    tw: rand() * Math.PI * 2,
  }))
  const n = sectors.length
  // a phone stacks the copy over the full width, so its tides keep to a low, shallow band
  const narrow = w < 640
  // a short window leaves less room under the copy, so the band starts lower
  const top = narrow ? 0.82 : h < 760 ? 0.74 : 0.66
  const band = narrow ? 0.14 : h < 760 ? 0.2 : 0.28
  const swell = h * (narrow ? 0.028 : 0.06)
  const tides: SkyTide[] = sectors.map((s, i) => ({
    id: s.id,
    phase: s.phase,
    showcase: s.id === showcaseId,
    base: h * (n > 1 ? top + (band * i) / (n - 1) : top + band / 2),
    amp: 5 + (clamp(s.score, 0, 100) / 100) * swell,
    len: w * (0.6 + rand() * 0.8),
    speed: 0.25 + rand() * 0.35,
    shift: rand() * Math.PI * 2,
  }))
  return { w, h, stars, tides }
}

/**
 * y of tide `t` at `x`; `calm` 0 = full wave, 1 = the shared flat line at the bottom edge.
 * With `pullX` (the moon's x) the water swells toward the moon above that point.
 */
export function tideY(
  t: SkyTide,
  x: number,
  time: number,
  sky: SkyLayout,
  calm: number,
  pullX?: number | null,
): number {
  const k = (Math.PI * 2 * x) / t.len
  const wave =
    (Math.sin(k + time * t.speed + t.shift) +
      0.5 * Math.sin(k * 2.13 - time * t.speed * 1.3 + t.shift * 2)) /
    1.5
  const d = pullX == null ? Infinity : (x - pullX) / (sky.w * 0.17)
  const swell = sky.h * 0.045 * Math.exp(-d * d)
  const c = clamp(calm, 0, 1)
  const y = (t.base + t.amp * wave - swell) * (1 - c) + (sky.h - 1) * c
  return clamp(y, 0, sky.h)
}

/** One figure surfacing on a tide line. */
export interface SkyBlip {
  /** Sequence number: blip `n` is born at `n * every` seconds. */
  n: number
  /** Which pooled chip shows it. */
  slot: number
  /** Index into the tides (the sector whose figure this is). */
  tide: number
  /** Where along the line, as a fraction of the sky's width. */
  x: number
  /** Opacity envelope 0…1: fades in, holds, fades out. */
  a: number
}

export interface BlipOptions {
  /** Seconds between two births. */
  every?: number
  /** Seconds a blip stays. Keep it ≤ `every * slots` so a slot is free again in time. */
  life?: number
  slots?: number
  /** Band of the width the blips may use, 0…1. */
  from?: number
  to?: number
}

const FADE_IN = 0.6
const FADE_OUT = 0.7
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

/**
 * The figures showing at `time`: a pure schedule, so the same second always shows the same
 * sectors. Tides are visited with a stride coprime to their count: every sector gets its turn
 * before any repeats, and two blips in a row are far apart in the band.
 */
export function skyBlips(time: number, tideCount: number, opts: BlipOptions = {}): SkyBlip[] {
  const { every = 2.6, life = 4.6, slots = 2, from = 0.5, to = 0.92 } = opts
  if (!(tideCount > 0) || !Number.isFinite(time) || time < 0) return []
  let stride = Math.max(1, Math.round(tideCount * 0.38))
  while (stride > 1 && gcd(stride, tideCount) !== 1) stride--
  const out: SkyBlip[] = []
  const newest = Math.floor(time / every)
  for (let n = newest; n >= 0 && n > newest - slots; n--) {
    const age = time - n * every
    if (age >= life) break
    out.push({
      n,
      slot: n % slots,
      tide: (n * stride) % tideCount,
      // the golden ratio spreads successive blips evenly without a visible pattern
      x: from + ((n * 0.61803398875) % 1) * (to - from),
      a: clamp(Math.min(age / FADE_IN, (life - age) / FADE_OUT), 0, 1),
    })
  }
  return out
}
