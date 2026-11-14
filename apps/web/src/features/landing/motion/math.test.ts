import { describe, expect, it } from 'vitest'
import {
  countAt,
  damp,
  fmtCount,
  moonPath,
  rangeProgress,
  stepAt,
  terminatorRx,
  tiltOf,
} from './math'

describe('tiltOf', () => {
  const box = { left: 100, top: 200, width: 400, height: 200 }

  it('is 0,0 at the centre and ±1 at the edges', () => {
    expect(tiltOf(300, 300, box)).toEqual([0, 0])
    expect(tiltOf(100, 200, box)).toEqual([-1, -1])
    expect(tiltOf(500, 400, box)).toEqual([1, 1])
    expect(tiltOf(400, 250, box)).toEqual([0.5, -0.5])
  })

  it('clamps outside the box and gives 0,0 for an empty box', () => {
    expect(tiltOf(9000, -9000, box)).toEqual([1, -1])
    expect(tiltOf(10, 10, { left: 0, top: 0, width: 0, height: 0 })).toEqual([0, 0])
  })
})

describe('fmtCount', () => {
  it('groups thousands the way the language writes them', () => {
    expect(fmtCount(1516, 'vi')).toBe('1.516')
    expect(fmtCount(1516, 'en')).toBe('1,516')
    expect(fmtCount(1234567, 'en')).toBe('1,234,567')
    expect(fmtCount(19, 'en')).toBe('19')
    expect(fmtCount(0, 'vi')).toBe('0')
    // a count-up passes fractional and tiny values on the way
    expect(fmtCount(999.6, 'en')).toBe('1,000')
  })
})

describe('rangeProgress', () => {
  const vh = 900

  it("'through' runs 0…1 while a section crosses the viewport", () => {
    // top at the viewport bottom → 0; bottom at the viewport top → 1
    expect(rangeProgress(900, 600, vh, 'through')).toBe(0)
    expect(rangeProgress(-600, 600, vh, 'through')).toBe(1)
    expect(rangeProgress(150, 600, vh, 'through')).toBeCloseTo(0.5, 5)
  })

  it("'pin' runs 0…1 while a tall section is pinned", () => {
    // top reaches the viewport top → 0; bottom reaches the viewport bottom → 1
    const h = 4 * vh
    expect(rangeProgress(0, h, vh, 'pin')).toBe(0)
    expect(rangeProgress(-(h - vh), h, vh, 'pin')).toBe(1)
    expect(rangeProgress(-(h - vh) / 2, h, vh, 'pin')).toBeCloseTo(0.5, 5)
  })

  it("'enter' runs 0…1 from the first pixel in view until the top reaches the viewport top", () => {
    expect(rangeProgress(900, 600, vh, 'enter')).toBe(0)
    expect(rangeProgress(0, 600, vh, 'enter')).toBe(1)
    expect(rangeProgress(450, 600, vh, 'enter')).toBeCloseTo(0.5, 5)
  })

  it('clamps outside the range and never divides by zero', () => {
    expect(rangeProgress(5000, 600, vh, 'through')).toBe(0)
    expect(rangeProgress(-5000, 600, vh, 'through')).toBe(1)
    // a section no taller than the viewport cannot be pinned: 0 before its top, 1 after
    expect(rangeProgress(10, vh, vh, 'pin')).toBe(0)
    expect(rangeProgress(-10, vh, vh, 'pin')).toBe(1)
    expect(Number.isFinite(rangeProgress(0, 0, 0, 'through'))).toBe(true)
  })

  it("'exit' stays 0 until the top reaches the viewport top, then runs to 1 as it leaves", () => {
    // the hero sits under the header at load: still 0
    expect(rangeProgress(64, 800, vh, 'exit')).toBe(0)
    expect(rangeProgress(0, 800, vh, 'exit')).toBe(0)
    expect(rangeProgress(-400, 800, vh, 'exit')).toBeCloseTo(0.5, 5)
    expect(rangeProgress(-800, 800, vh, 'exit')).toBe(1)
  })
})

describe('damp', () => {
  it('moves toward the target without overshooting and lands exactly', () => {
    let v = 0
    for (let i = 0; i < 10; i++) {
      const next = damp(v, 1, 8, 1 / 60)
      expect(next).toBeGreaterThan(v)
      expect(next).toBeLessThanOrEqual(1)
      v = next
    }
    for (let i = 0; i < 600; i++) v = damp(v, 1, 8, 1 / 60)
    expect(v).toBe(1)
  })

  it('a zero or negative frame time leaves the value alone', () => {
    expect(damp(0.3, 1, 8, 0)).toBe(0.3)
    expect(damp(0.3, 1, 8, -1)).toBe(0.3)
  })
})

describe('stepAt', () => {
  it('splits 0…1 into equal steps and clamps to the last one', () => {
    expect(stepAt(0, 4)).toBe(0)
    expect(stepAt(0.24, 4)).toBe(0)
    expect(stepAt(0.25, 4)).toBe(1)
    expect(stepAt(0.74, 4)).toBe(2)
    expect(stepAt(1, 4)).toBe(3)
    expect(stepAt(7, 4)).toBe(3)
    expect(stepAt(-1, 4)).toBe(0)
  })
})

describe('moon geometry', () => {
  it('the terminator is a full ellipse at new and full moon and a straight line at half', () => {
    expect(terminatorRx(0, 50)).toBe(50)
    expect(terminatorRx(0.5, 50)).toBeCloseTo(0, 6)
    expect(terminatorRx(1, 50)).toBe(50)
    expect(terminatorRx(0.25, 50)).toBeCloseTo(25, 6)
  })

  it('moonPath is empty at new moon and clamps beyond full', () => {
    expect(moonPath(0, 50)).toBe('')
    expect(moonPath(-0.2, 50)).toBe('')
    expect(moonPath(1, 50)).not.toBe('')
    expect(moonPath(1.4, 50)).toBe(moonPath(1, 50))
  })

  it('moonPath stays inside the disc and holds only finite numbers', () => {
    for (const phase of [0.05, 0.25, 0.5, 0.75, 1]) {
      const d = moonPath(phase, 50)
      expect(d.startsWith('M')).toBe(true)
      expect(d).not.toMatch(/NaN|Infinity/)
      const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
      for (const n of nums) expect(Math.abs(n)).toBeLessThanOrEqual(50)
    }
  })
})

describe('countAt', () => {
  it('starts at 0, ends exactly on the target and never passes it', () => {
    expect(countAt(1516, 0)).toBe(0)
    expect(countAt(1516, 1)).toBe(1516)
    expect(countAt(1516, 3)).toBe(1516)
    let prev = 0
    for (let t = 0; t <= 1; t += 0.05) {
      const v = countAt(1516, t)
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(prev)
      expect(v).toBeLessThanOrEqual(1516)
      prev = v
    }
  })

  it('a zero target stays zero', () => {
    expect(countAt(0, 0.4)).toBe(0)
    expect(countAt(0, 1)).toBe(0)
  })
})
