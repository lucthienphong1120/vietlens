import { describe, expect, it } from 'vitest'
import type { Bar } from '../../lib/market/types'
import { TFS, barTime, isHourly, resample } from './timeframes'

const VN = 7 * 3600
/** Intraday bar opening at VN wall-clock hh:mm on 2026-11-06. */
const min = (hh: number, mm: number, o: number, c = o, v = 100): Bar => ({
  d: '06/11',
  y: 2026,
  m: 10,
  o,
  h: Math.max(o, c) + 1,
  l: Math.min(o, c) - 1,
  c,
  v,
  ts: Date.UTC(2026, 10, 6, hh, mm) / 1000 - VN,
})
const day = (iso: string, c: number): Bar => ({
  d: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
  y: +iso.slice(0, 4),
  m: +iso.slice(5, 7) - 1,
  o: c - 1,
  h: c + 2,
  l: c - 2,
  c,
  v: 10,
})

describe('chart timeframes', () => {
  it('TFS is 1H 4H 1D 1W 1M; only 1H/4H are hourly', () => {
    expect(TFS).toEqual(['1H', '4H', '1D', '1W', '1M'])
    expect(TFS.filter(isHourly)).toEqual(['1H', '4H'])
  })

  it('4H groups 1H bars by VN 4-hour blocks', () => {
    // HOSE hours 09,10,11 | 13,14 → blocks 08–12 and 12–16
    const bars = [9, 10, 11, 13, 14].map((hh, k) => min(hh, 0, 10 + k, 10.5 + k, 100))
    const out = resample(bars, '4H')
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ o: 10, c: 12.5, h: 13.5, l: 9, v: 300 })
    expect(out[0].ts).toBe(bars[0].ts)
    expect(out[1]).toMatchObject({ o: 13, c: 14.5, v: 200 })
  })

  it('1H passes through', () => {
    const b = [min(9, 0, 1), min(10, 0, 2)]
    expect(resample(b, '1H')).toBe(b)
  })

  it('1W groups by calendar week', () => {
    // Thu 5, Fri 6 | Mon 9, Tue 10 (Nov 2026)
    const bars = [
      day('2026-11-05', 10),
      day('2026-11-06', 11),
      day('2026-11-09', 12),
      day('2026-11-10', 13),
    ]
    const out = resample(bars, '1W')
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ o: 9, c: 11, h: 13, l: 8, v: 20 })
    expect(out[1]).toMatchObject({ o: 11, c: 13 })
  })

  it('1M groups by month', () => {
    const out = resample([day('2026-10-30', 5), day('2026-11-02', 6), day('2026-11-03', 7)], '1M')
    expect(out.map((b) => b.c)).toEqual([5, 7])
  })

  it('1D passes through', () => {
    const d = [day('2026-11-05', 10)]
    expect(resample(d, '1D')).toBe(d)
  })

  it('barTime: intraday shifted to VN wall clock, daily as ISO date', () => {
    const b = min(9, 15, 1)
    expect(barTime(b)).toBe(Date.UTC(2026, 10, 6, 9, 15) / 1000)
    expect(barTime(day('2026-11-05', 1))).toBe('2026-11-05')
  })
})
