/**
 * Recommended capital allocation for the current market regime (prototype `allocPlan`).
 * Only sectors in phase Sóng mạnh / Khởi sóng get capital, weighted by sector score and
 * capped at 30% each; the rest of the regime's exposure stays in cash. Shared by
 * Chiến lược chỉ số and Danh mục (actual vs recommended).
 */
import type { SectorWave, StockRow } from './market/types'

export const SECTOR_CAP = 30

export interface SectorAllocation {
  sector: SectorWave
  /** % of total capital. */
  weight: number
  /** Up to 3 symbols in the sector with verdict Mua sớm / Chờ điểm mua, best convergence first. */
  picks: StockRow[]
}

export function allocPlan(sectors: SectorWave[], rows: StockRow[], exposure: number) {
  const strong = sectors
    .filter((s) => s.phase === 'leading' || s.phase === 'improving')
    .sort((a, b) => b.score - a.score)
  const sum = strong.reduce((a, s) => a + s.score, 0) || 1
  const alloc: SectorAllocation[] = strong.map((sector) => ({
    sector,
    weight: Math.min(SECTOR_CAP, (sector.score / sum) * exposure),
    picks: rows
      .filter((r) => r.sectorId === sector.id && (r.verdict === 'early' || r.verdict === 'entry'))
      .sort((a, b) => b.convergence - a.convergence)
      .slice(0, 3),
  }))
  const invested = alloc.reduce((a, x) => a + x.weight, 0)
  return { alloc, cash: 100 - invested, exposure }
}

/** Shares for a fixed-risk position, rounded down to the 100-share lot. Prices in nghìn ₫. */
export function positionSize(capital: number, riskPct: number, entry: number, stop: number) {
  const perShare = (entry - stop) * 1000
  if (!(perShare > 0) || !(capital > 0)) return { shares: 0, value: 0, risk: 0, pct: 0 }
  const risk = capital * (riskPct / 100)
  const shares = Math.floor(risk / perShare / 100) * 100
  const value = shares * entry * 1000
  return { shares, value, risk, pct: (value / capital) * 100 }
}
