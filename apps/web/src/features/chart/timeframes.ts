/** Chart timeframes: 1H comes from hourly bars (4H built from them), 1W/1M from daily bars. */
import type { Bar } from '../../lib/market/types'

export type TF = '1H' | '4H' | '1D' | '1W' | '1M'
export const TFS: TF[] = ['1H', '4H', '1D', '1W', '1M']
export const isHourly = (tf: TF) => tf === '1H' || tf === '4H'

/** Vietnam is UTC+7 with no DST. */
const VN = 7 * 3600

/**
 * Lightweight Charts renders time as UTC, so intraday instants are shifted to VN wall clock;
 * daily bars use an ISO business day.
 */
export const barTime = (b: Bar): number | string =>
  b.ts != null ? b.ts + VN : `${b.y}-${b.d.slice(3, 5)}-${b.d.slice(0, 2)}`

function merge(group: Bar[]): Bar {
  const first = group[0]
  const last = group[group.length - 1]
  return {
    ...last,
    // the bucket is labelled by its first bar (TradingView convention)
    d: first.d,
    y: first.y,
    m: first.m,
    ...(first.ts != null ? { ts: first.ts } : {}),
    o: first.o,
    h: Math.max(...group.map((b) => b.h)),
    l: Math.min(...group.map((b) => b.l)),
    c: last.c,
    v: group.reduce((s, b) => s + b.v, 0),
  }
}

function bucketKey(b: Bar, tf: TF): string | number {
  // 4H: VN-clock 4-hour blocks (HOSE 09–11 | 13–14 → 08–12, 12–16), as TradingView shows it
  if (tf === '4H') return Math.floor(((b.ts ?? 0) + VN) / (4 * 3600))
  const date = new Date(Date.UTC(b.y, +b.d.slice(3, 5) - 1, +b.d.slice(0, 2)))
  if (tf === '1M') return `${b.y}-${b.d.slice(3, 5)}`
  // 1W: Monday of the bar's week
  const dow = (date.getUTCDay() + 6) % 7
  return date.getTime() - dow * 86400_000
}

/** Bars (oldest first) → bars of `tf`. 1H and 1D come back unchanged. */
export function resample(bars: Bar[], tf: TF): Bar[] {
  if (tf === '1H' || tf === '1D') return bars
  const out: Bar[] = []
  let group: Bar[] = []
  let key: string | number | null = null
  for (const b of bars) {
    const k = bucketKey(b, tf)
    if (k !== key && group.length) {
      out.push(merge(group))
      group = []
    }
    key = k
    group.push(b)
  }
  if (group.length) out.push(merge(group))
  return out
}
