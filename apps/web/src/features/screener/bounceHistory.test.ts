import { describe, expect, it } from 'vitest'
import { bounceHistory, histBins, summarize } from './bounceHistory'

// Small synthetic bars. h = l = c unless overridden; every close is a hand-picked number so the
// expected returns can be computed by eye. d/y are only labels here.
type B = { d: string; y: number; h: number; l: number; c: number; v: number }
const mk = (c: number, o: Partial<B> = {}): B => ({
  d: '01/01',
  y: 2024,
  h: c,
  l: c,
  c,
  v: 1,
  ...o,
})
// `len` bars of 100, then `over` replaces closes at given indices.
const series = (len: number, over: Record<number, number> = {}) =>
  Array.from({ length: len }, (_, i) => mk(over[i] ?? 100))

describe('bounceHistory episodes', () => {
  it('matches hand-computed episodes', () => {
    // Today (idx 91) closes 90 under a 100 high: depth -10%. Two past dips of -10% (idx 25, 70).
    const r = bounceHistory(
      series(92, {
        25: 90,
        35: 99,
        45: 105,
        70: 90,
        80: 88,
        90: 99,
        91: 90,
      }),
    )
    expect(r.depth).toBeCloseTo(-0.1, 10)
    expect(r.episodes).toHaveLength(2)
    expect(r.skipped).toBe(0)
    expect(r.episodes[0].r10).toBeCloseTo(99 / 90 - 1, 10)
    expect(r.episodes[0].r20).toBeCloseTo(105 / 90 - 1, 10)
    expect(r.episodes[1].r10).toBeCloseTo(88 / 90 - 1, 10)
    expect(r.episodes[1].r20).toBeCloseTo(99 / 90 - 1, 10)
    expect(r.episodes[0].dip).toBeCloseTo(-0.1, 10)

    expect(r.stats10.n).toBe(2)
    expect(r.stats10.avg).toBeCloseTo((99 / 90 - 1 + (88 / 90 - 1)) / 2, 10)
    expect(r.stats10.median).toBeCloseTo((99 / 90 - 1 + (88 / 90 - 1)) / 2, 10)
    expect(r.stats10.pos).toBeCloseTo(0.5, 10)
    expect(r.stats20.n).toBe(2)
    expect(r.stats20.avg).toBeCloseTo((105 / 90 - 1 + (99 / 90 - 1)) / 2, 10)
    expect(r.stats20.pos).toBeCloseTo(1, 10)
  })

  it('cooldown keeps one episode per dip', () => {
    // Dip bars 25-27 are one dip; 45 is still inside the 20-bar cooldown; 46 starts a new one.
    const r = bounceHistory(series(70, { 25: 90, 26: 90, 27: 90, 45: 90, 46: 90, 69: 90 }))
    expect(r.episodes).toHaveLength(2)
    expect(r.stats10.n).toBe(2)
    // first episode enters on the first similar bar (idx 25): c[35]/c[25]
    expect(r.episodes[0].r10).toBeCloseTo(100 / 90 - 1, 10)
  })

  it('excludes episodes without 20 forward bars', () => {
    // last idx 50. A dip at 30 has its full window (30+20 = 50); a dip at 31 does not.
    const full = bounceHistory(series(51, { 30: 90, 50: 90 }))
    expect(full.episodes).toHaveLength(1)
    expect(full.episodes[0].r20).toBeCloseTo(0, 10) // c[50] = 90 = c[30]
    const short = bounceHistory(series(51, { 31: 90, 50: 90 }))
    expect(short.episodes).toHaveLength(0)
    expect(short.stats10.n).toBe(0)
    expect(short.stats20.n).toBe(0)
  })

  it('fewer than 41 bars gives N=0, 41 bars can give one episode', () => {
    const tooShort = bounceHistory(series(40, { 20: 90, 39: 90 }))
    expect(tooShort.episodes).toHaveLength(0)
    expect(tooShort.stats10.n).toBe(0)
    expect(tooShort.stats10.avg).toBeNull()
    const enough = bounceHistory(series(41, { 20: 90, 40: 90 }))
    expect(enough.episodes).toHaveLength(1)
    expect(bounceHistory([]).episodes).toEqual([])
  })

  it.each([
    [87.1, 1], // -12.9% is 2.9pp from -10%: similar
    [92.9, 1], // -7.1% is 2.9pp from -10%: similar
    [86.9, 0], // 3.1pp away
    [93.1, 0], // 3.1pp away
  ])('tolerance is +-3pp: a dip bar closing %s gives %i episode(s)', (close, n) => {
    const r = bounceHistory(series(71, { 25: close, 70: 90 }))
    expect(r.depth).toBeCloseTo(-0.1, 10)
    expect(r.episodes).toHaveLength(n)
  })

  it('skips episodes straddling a >15% one-day gap and counts them', () => {
    // 100 -> 120 (+20%) at idx 30, inside the 20 bars after the idx-25 entry.
    const r = bounceHistory(series(71, { 25: 90, 30: 120, 70: 90 }))
    expect(r.episodes).toHaveLength(0)
    expect(r.skipped).toBe(1)
    expect(r.stats10.n).toBe(0)
  })

  it('a gap of exactly 15% is kept, 15.1% is skipped', () => {
    const kept = bounceHistory(series(71, { 25: 90, 40: 115, 70: 90 }))
    expect(kept.episodes).toHaveLength(1)
    expect(kept.skipped).toBe(0)
    const cut = bounceHistory(series(71, { 25: 90, 40: 115.1, 70: 90 }))
    expect(cut.episodes).toHaveLength(0)
    expect(cut.skipped).toBe(1)
  })

  it('depth equals C/HH21-1 including today high and ignoring the 22nd bar back', () => {
    const bars = series(30)
    bars[29] = mk(99, { h: 110 }) // today's own high counts
    bars[8] = mk(100, { h: 200 }) // 21 bars back from idx 29 is idx 9: idx 8 is outside
    expect(bounceHistory(bars).depth).toBeCloseTo(99 / 110 - 1, 10)
  })
})

describe('bounceHistory volume of the current move', () => {
  // 30 bars. Highest high of the last 21 is idx 15 (120); lowest low from there is idx 20 (80).
  const base = () => {
    const bars = Array.from({ length: 30 }, () => mk(100))
    bars[10] = mk(100, { l: 50 }) // lower low BEFORE the high: must be ignored
    bars[15] = mk(100, { h: 120, v: 100 })
    bars[16] = mk(100, { v: 100 })
    bars[17] = mk(100, { v: 200 })
    bars[18] = mk(100, { v: 200 })
    bars[19] = mk(100, { v: 300 })
    bars[20] = mk(100, { l: 80, v: 300 })
    return bars
  }

  it('rebound volume vs decline volume ratio', () => {
    const bars = base()
    for (let i = 21; i < 30; i++) bars[i] = mk(100, { v: 150 })
    const { vol } = bounceHistory(bars)
    expect(vol.decline).toBeCloseTo(200, 10) // mean v[15..20]
    expect(vol.rebound).toBeCloseTo(150, 10) // mean v[21..29]
    expect(vol.ratio).toBeCloseTo(0.75, 10)
  })

  it('volume ratio null when the low is the last bar (zero-day rebound leg)', () => {
    const bars = base()
    for (let i = 21; i < 29; i++) bars[i] = mk(100, { v: 100 })
    bars[29] = mk(100, { l: 70, v: 100 })
    const { vol } = bounceHistory(bars)
    expect(vol.rebound).toBeNull()
    expect(vol.ratio).toBeNull()
  })
})

describe('summarize', () => {
  it('avg, median, share positive and n', () => {
    const s = summarize([0.1, -0.02, 0.3, 0])
    expect(s.n).toBe(4)
    expect(s.avg).toBeCloseTo(0.095, 10)
    expect(s.median).toBeCloseTo(0.05, 10)
    expect(s.pos).toBeCloseTo(0.5, 10) // strictly > 0: 0.1 and 0.3 of 4
    expect(summarize([0.2, -0.1, 0.05]).median).toBeCloseTo(0.05, 10)
  })

  it('empty gives n=0 and null measures', () => {
    expect(summarize([])).toEqual({ n: 0, avg: null, median: null, pos: null })
  })
})

describe('bounceHistory review round 1', () => {
  it('ratio is null when the decline leg has no volume (R3)', () => {
    // High at idx 24 (last 100), low at 25, rebound 26-27; the decline leg 24..25 trades nothing.
    const bars = series(28, { 25: 90, 26: 92, 27: 95 }).map((b, i) => ({
      ...b,
      v: i <= 25 ? 0 : 5,
    }))
    const r = bounceHistory(bars)
    expect(r.vol.decline).toBe(0)
    expect(r.vol.ratio).toBeNull()
  })

  it('depth is null with fewer than 21 bars, like Python dip21 (R4)', () => {
    expect(bounceHistory(series(10, { 9: 90 })).depth).toBeNull()
  })
})

describe('histBins', () => {
  it('histBins colours the zero bin neutral and counts up/down', () => {
    // n=15 over [-0.2, 0.2]: width 0.4/15, the middle bin (index 7) is centred on 0.
    const r = histBins([-0.1, -0.05, 0, 0.005, 0.1, 0.15], -0.2, 0.2, 15)
    expect(r.bins).toHaveLength(15)
    expect(r.bins.map((b) => b.sign)).toEqual([...Array(7).fill(-1), 0, ...Array(7).fill(1)])
    expect(r.bins[7].count).toBe(2) // 0 and 0.005 share the neutral bin
    expect(r.bins[3].count).toBe(1) // -0.1
    expect(r.bins[11].count).toBe(1) // 0.1
    expect(r.bins.reduce((a, b) => a + b.count, 0)).toBe(6)
    expect(r.bins[0].x0).toBeCloseTo(-0.2, 10)
    expect(r.bins[14].x1).toBeCloseTo(0.2, 10)
    // up/down are strict: the exact 0 is neither
    expect(r.up).toBe(3)
    expect(r.down).toBe(2)
  })

  it('defaults to 16 bins; no bin is centred on 0, so each side keeps its sign', () => {
    const r = histBins([-0.01, 0.01])
    expect(r.bins).toHaveLength(16)
    expect(r.bins[7]).toMatchObject({ count: 1, sign: -1 })
    expect(r.bins[8]).toMatchObject({ count: 1, sign: 1 })
    expect(r.up).toBe(1)
    expect(r.down).toBe(1)
  })

  it('a value equal to hi lands in the last bin; empty input is all zero', () => {
    expect(histBins([0.2]).bins[15].count).toBe(1)
    const e = histBins([])
    expect(e.up).toBe(0)
    expect(e.down).toBe(0)
    expect(e.bins.every((b) => b.count === 0)).toBe(true)
  })
})
