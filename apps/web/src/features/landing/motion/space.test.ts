import { describe, expect, it } from 'vitest'
import { project, rotX, rotY, type V3 } from './space'

const len = (p: V3) => Math.hypot(p[0], p[1], p[2])

describe('rotations', () => {
  it('keep the length of a vector', () => {
    const p: V3 = [0.3, -0.5, 0.6]
    for (const a of [0, 0.4, 1.7, -2.3, Math.PI]) {
      expect(len(rotY(p, a))).toBeCloseTo(len(p), 10)
      expect(len(rotX(p, a))).toBeCloseTo(len(p), 10)
    }
  })

  it('rotY turns around the vertical axis: +x swings toward the viewer (+z is near)', () => {
    const [x, y, z] = rotY([1, 0.25, 0], -Math.PI / 2)
    expect(x).toBeCloseTo(0, 10)
    expect(y).toBeCloseTo(0.25, 10)
    expect(z).toBeCloseTo(1, 10)
  })

  it('rotX turns around the horizontal axis and leaves x alone', () => {
    const [x, y, z] = rotX([0.4, 1, 0], Math.PI / 2)
    expect(x).toBeCloseTo(0.4, 10)
    expect(y).toBeCloseTo(0, 10)
    expect(z).toBeCloseTo(1, 10)
  })
})

describe('project', () => {
  it('is the identity on the z = 0 plane', () => {
    expect(project([0.5, -0.25, 0])).toEqual({ x: 0.5, y: -0.25, s: 1 })
  })

  it('draws a nearer point larger and further from the centre than a far one', () => {
    const near = project([0.5, 0.5, 0.6])
    const far = project([0.5, 0.5, -0.6])
    expect(near.s).toBeGreaterThan(1)
    expect(far.s).toBeLessThan(1)
    expect(near.x).toBeGreaterThan(far.x)
    expect(near.y).toBeGreaterThan(far.y)
  })

  it('never divides by zero when a point reaches the camera', () => {
    const p = project([0.2, 0.2, 3.4], 3.4)
    expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.s)).toBe(true)
  })
})
