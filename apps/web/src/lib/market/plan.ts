import type { TradePlan } from './types'

/** The one stock whose plan the public landing illustrates. */
export const SHOWCASE_SYMBOL = 'SSI'

export interface PlanItem {
  label: string
  value: string
}

const num = (s: string) => parseFloat(s.replace(/[^0-9.+\-−]/g, '').replace('−', '-'))
/** Fixture stores the plan as display strings; parse back to numbers. */
export function parsePlan(plan: PlanItem[] | null | undefined): TradePlan | null {
  if (!plan) return null
  const get = (label: string) => plan.find((p) => p.label === label)?.value ?? ''
  const [zoneLo, zoneHi] = get('Vùng mua')
    .split('–')
    .map((x) => num(x))
  const split = (v: string) => {
    const m = v.match(/^([\d.]+)([+\-−][\d.]+)%$/)
    return m ? [parseFloat(m[1]), parseFloat(m[2].replace('−', '-'))] : [num(v), 0]
  }
  const [stop, stopPct] = split(get('Dừng lỗ'))
  const [t1, t1Pct] = split(get('Mục tiêu 1'))
  const [t2, t2Pct] = split(get('Mục tiêu 2'))
  return {
    zoneLo,
    zoneHi,
    stop,
    stopPct,
    t1,
    t1Pct,
    t2,
    t2Pct,
    rr: num(get('Tỷ lệ R:R').split(':')[1] ?? '0'),
    // '—' (no sizing for this plan) stays null, never NaN or 0.
    size: Number.isFinite(num(get('Tỷ trọng gợi ý'))) ? num(get('Tỷ trọng gợi ý')) : null,
  }
}
