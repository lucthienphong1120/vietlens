import { describe, expect, it } from 'vitest'
import { ORB_ASSETS, buildOrb, orbFrame, orbitPos } from './orb'

const ROWS = [
  { symbol: 'SSI', change: 0 },
  { symbol: 'CCP', change: 14.63 },
  { symbol: 'HDC', change: -1.15 },
  { symbol: 'CCP', change: 14.63 },
  { symbol: 'CTS', change: 2.41 },
  { symbol: 'QTC', change: 8.33 },
]

describe('buildOrb', () => {
  it('always holds the four assets, then unique session tickers up to the cap', () => {
    const orb = buildOrb(ROWS, 3)
    expect(orb.slice(0, 4).map((t) => t.kind)).toEqual([...ORB_ASSETS])
    expect(orb.slice(4).map((t) => t.label)).toEqual(['SSI', 'CCP', 'HDC'])
    expect(orb.slice(4).every((t) => t.kind === 'ticker')).toBe(true)
    // without market data the assets still float
    expect(buildOrb([]).map((t) => t.kind)).toEqual([...ORB_ASSETS])
    expect(new Set(buildOrb(ROWS, 9).map((t) => t.id)).size).toBe(4 + 5)
  })

  it('a ticker’s tone is the sign of its real change; assets carry no figure', () => {
    const orb = buildOrb(ROWS, 9)
    const tone = Object.fromEntries(orb.map((t) => [t.label, t.tone]))
    expect(tone.SSI).toBe('flat')
    expect(tone.CCP).toBe('up')
    expect(tone.HDC).toBe('down')
    for (const t of orb.slice(0, 4)) expect(t.tone).toBeNull()
  })

  it('is deterministic for a seed', () => {
    expect(buildOrb(ROWS, 9, 3)).toEqual(buildOrb(ROWS, 9, 3))
    expect(buildOrb(ROWS, 9, 3)).not.toEqual(buildOrb(ROWS, 9, 4))
  })
})

describe('orbit and frame', () => {
  const orb = buildOrb(ROWS, 9)

  it('every coin stays inside the glass at any time and any turn of the orb', () => {
    for (let time = 0; time < 240; time += 1.7)
      for (const [yaw, pitch] of [
        [0, 0],
        [0.5, -0.3],
        [-1.2, 0.35],
      ]) {
        for (const p of orbFrame(orb, time, yaw, pitch)) {
          expect(Number.isFinite(p.x + p.y + p.z + p.s)).toBe(true)
          // projected coin (centre + its drawn radius) inside the unit disc
          expect(Math.hypot(p.x, p.y) + p.token.size * p.s).toBeLessThan(0.97)
        }
      }
  })

  it('a token moves along its orbit', () => {
    const t = orb[0]
    const a = orbitPos(t, 0)
    const b = orbitPos(t, 4)
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(0.01)
    expect(Math.hypot(...a)).toBeCloseTo(Math.hypot(...b), 1)
  })

  it('the frame is sorted far to near, and a nearer coin is drawn larger', () => {
    const f = orbFrame(orb, 12.5, 0.2, -0.1)
    expect(f).toHaveLength(orb.length)
    for (let i = 1; i < f.length; i++) {
      expect(f[i].z).toBeGreaterThanOrEqual(f[i - 1].z)
      expect(f[i].s).toBeGreaterThanOrEqual(f[i - 1].s)
    }
  })
})
