/**
 * Market view types for workstream F pages (Hỏi AI, Agents, Danh mục, Nhật ký). Real analytics
 * can be incomplete, so every analyst field may be null ("—" in the UI, never 0), and tier-locked
 * values carry a marker instead of a number (docs/13 §3.1, entitlements regime.exposure,
 * sector_flows / sector_flows.foreign).
 */
import type { PhaseKey } from './domain'
import type { RegimeView, SectorWave, StockRow } from './market/types'

export interface PartialStockRow extends Omit<
  StockRow,
  'phase' | 'volX' | 'early' | 'scores' | 'rs'
> {
  /** Sector phase; null when the sector has no sector_waves row yet. */
  phase: PhaseKey | null
  volX: number | null
  early: number | null
  /** Six analysts in ANALYSTS order; null = not scored yet. */
  scores: (number | null)[]
  rs: [number | null, number | null]
}
export interface SectorView extends Omit<SectorWave, 'score'> {
  score: number | null
}
/** Exposure lock uses the shared marker (`RegimeView.exposureLock`, docs/13 §3.1). */
export type RegimeLockView = RegimeView
