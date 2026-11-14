/** Pullback legs from the base high (measurements only, no label): zigzag on high/low. */
import type { Bar } from '../../lib/market/types'

export interface BaseLeg {
  hi: number
  lo: number
  iHi: number
  iLo: number
  /** low / high - 1, negative. */
  depth: number
  /** Mean volume of the bars from the high to the low, inclusive. */
  vol: number
  /** Decline past the threshold whose low is not confirmed yet. */
  open: boolean
}

type Hlv = Pick<Bar, 'h' | 'l' | 'v'>
const PRE = 60
const REV = 0.03

/** Base high = highest high of the 60 bars before the box (box start included, latest on a tie). */
export function baseLegs(bars: Hlv[], b0: number) {
  if (b0 < 0) return null
  const from = Math.max(0, b0 - PRE)
  let start = from
  for (let i = from; i <= b0; i++) if (bars[i].h >= bars[start].h) start = i
  const leg = (iHi: number, iLo: number, open: boolean): BaseLeg => {
    const seg = bars.slice(iHi, iLo + 1)
    return {
      hi: bars[iHi].h,
      lo: bars[iLo].l,
      iHi,
      iLo,
      depth: bars[iLo].l / bars[iHi].h - 1,
      vol: seg.reduce((s, b) => s + b.v, 0) / seg.length,
      open,
    }
  }
  const legs: BaseLeg[] = []
  let iHi = start // running high
  let iLo = -1 // running low after that high, -1 = none past the threshold yet
  for (let i = start + 1; i < bars.length; i++) {
    const b = bars[i]
    if (iLo < 0) {
      if (b.h >= bars[iHi].h) iHi = i
      else if (b.l <= bars[iHi].h * (1 - REV)) iLo = i
    } else if (b.l < bars[iLo].l) iLo = i
    else if (b.h >= bars[iLo].l * (1 + REV)) {
      legs.push(leg(iHi, iLo, false))
      iHi = i
      iLo = -1
    }
  }
  if (iLo >= 0) legs.push(leg(iHi, iLo, true))
  const d = legs.map((l) => -l.depth)
  let contractions = 0
  for (let i = d.length - 1; i > 0 && d[i] < d[i - 1]; i--) contractions++
  const smaller = d.filter((x, i) => i > 0 && x < d[i - 1]).length
  return { start, short: b0 < PRE, legs, contractions, smaller }
}
