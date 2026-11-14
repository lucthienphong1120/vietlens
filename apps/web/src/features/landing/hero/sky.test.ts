import { describe, expect, it } from 'vitest'
import { buildSky, skyBlips, tideY } from './sky'

const SECTORS = [
  { id: 'ck', phase: 'leading' as const, score: 82 },
  { id: 'nh', phase: 'improving' as const, score: 61 },
  { id: 'bds', phase: 'lagging' as const, score: 24 },
]

describe('buildSky', () => {
  it('draws one tide line per sector and none without data', () => {
    const sky = buildSky(1440, 800, SECTORS, 'ck')
    expect(sky.tides.map((t) => t.id)).toEqual(['ck', 'nh', 'bds'])
    expect(sky.tides.filter((t) => t.showcase).map((t) => t.id)).toEqual(['ck'])
    expect(sky.tides.map((t) => t.phase)).toEqual(['leading', 'improving', 'lagging'])
    expect(buildSky(1440, 800, [], null).tides).toEqual([])
  })

  it('a stronger sector makes a taller wave', () => {
    const sky = buildSky(1440, 800, SECTORS, null)
    const amp = Object.fromEntries(sky.tides.map((t) => [t.id, t.amp]))
    expect(amp.ck).toBeGreaterThan(amp.nh)
    expect(amp.nh).toBeGreaterThan(amp.bds)
    for (const t of sky.tides) expect(t.amp).toBeGreaterThan(0)
  })

  it('an empty or broken canvas size gives an empty sky, not NaN', () => {
    for (const [w, h] of [
      [0, 0],
      [0, 600],
      [800, 0],
      [-5, 300],
      [Number.NaN, 300],
    ]) {
      const sky = buildSky(w, h, SECTORS, 'ck')
      expect(sky.stars).toEqual([])
      expect(sky.tides).toEqual([])
    }
  })

  it('the same seed gives the same stars, inside the canvas, in a bounded number', () => {
    const a = buildSky(1440, 800, SECTORS, 'ck', 7)
    const b = buildSky(1440, 800, SECTORS, 'ck', 7)
    expect(a.stars).toEqual(b.stars)
    expect(a.stars.length).toBeGreaterThan(20)
    expect(a.stars.length).toBeLessThanOrEqual(260)
    for (const s of a.stars) {
      expect(s.x).toBeGreaterThanOrEqual(0)
      expect(s.x).toBeLessThanOrEqual(1440)
      expect(s.y).toBeGreaterThanOrEqual(0)
      expect(s.y).toBeLessThanOrEqual(800)
      expect(s.r).toBeGreaterThan(0)
    }
    // a phone gets fewer stars than a desktop
    expect(buildSky(375, 700, SECTORS, 'ck', 7).stars.length).toBeLessThan(a.stars.length)
  })
})

describe('tideY', () => {
  const sky = buildSky(1440, 800, SECTORS, 'ck')

  it('stays finite and inside the canvas while it flows', () => {
    for (const t of sky.tides)
      for (const time of [0, 3.7, 120])
        for (let x = 0; x <= 1440; x += 180) {
          const y = tideY(t, x, time, sky, 0)
          expect(Number.isFinite(y)).toBe(true)
          expect(y).toBeGreaterThanOrEqual(0)
          expect(y).toBeLessThanOrEqual(800)
        }
  })

  it('calm = 1 flattens every tide into the same straight line', () => {
    const ys = new Set<number>()
    for (const t of sky.tides)
      for (let x = 0; x <= 1440; x += 240) ys.add(Math.round(tideY(t, x, 12.3, sky, 1) * 100))
    expect(ys.size).toBe(1)
  })
})

describe('skyBlips', () => {
  const OPTS = { every: 2.5, life: 4.5, slots: 2, from: 0.5, to: 0.9 }

  it('shows nothing without tides', () => {
    expect(skyBlips(30, 0, OPTS)).toEqual([])
    expect(skyBlips(Number.NaN, 19, OPTS)).toEqual([])
  })

  it('never shows more than `slots` at once, one per slot, on real tides, inside the band', () => {
    let seen = 0
    for (let time = 0; time < 200; time += 0.37) {
      const blips = skyBlips(time, 19, OPTS)
      seen = Math.max(seen, blips.length)
      expect(blips.length).toBeLessThanOrEqual(2)
      expect(new Set(blips.map((b) => b.slot)).size).toBe(blips.length)
      for (const b of blips) {
        expect(Number.isInteger(b.tide) && b.tide >= 0 && b.tide < 19).toBe(true)
        expect(b.x).toBeGreaterThanOrEqual(0.5)
        expect(b.x).toBeLessThanOrEqual(0.9)
        expect(b.a).toBeGreaterThanOrEqual(0)
        expect(b.a).toBeLessThanOrEqual(1)
      }
    }
    expect(seen).toBe(2)
  })

  it('goes through every tide before repeating one, and never the same tide twice in a row', () => {
    const tideOf = (n: number) => {
      const b = skyBlips(n * OPTS.every + 1, 19, OPTS).find((x) => x.n === n)
      expect(b).toBeDefined()
      return b!.tide
    }
    const cycle = Array.from({ length: 19 }, (_, n) => tideOf(n))
    expect(new Set(cycle).size).toBe(19)
    for (let n = 1; n < 40; n++) expect(tideOf(n)).not.toBe(tideOf(n - 1))
    // a single tide is simply shown again
    expect(skyBlips(11, 1, OPTS).every((b) => b.tide === 0)).toBe(true)
  })

  it('a blip fades in, holds, and fades out', () => {
    const at = (age: number) => skyBlips(10 * OPTS.every + age, 19, OPTS).find((b) => b.n === 10)
    expect(at(0)!.a).toBe(0)
    expect(at(0.2)!.a).toBeGreaterThan(0)
    expect(at(0.2)!.a).toBeLessThan(1)
    expect(at(2.2)!.a).toBe(1)
    expect(at(4.4)!.a).toBeLessThan(0.5)
    expect(at(4.6)).toBeUndefined()
  })

  it('is a pure function of time', () => {
    expect(skyBlips(33.3, 19, OPTS)).toEqual(skyBlips(33.3, 19, OPTS))
  })
})
