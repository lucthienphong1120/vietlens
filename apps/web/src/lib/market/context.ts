/**
 * Shared loader payload for the dashboard pages that work over the whole universe
 * (Chiến lược, Vĩ mô, Bộ lọc, Bảng giá, Cảnh báo, Hỏi AI, Agents, So sánh mã, Danh mục,
 * Nhật ký). D5 (docs/13-mvp-plan.md §1): one Gateway call to /internal/v1/universe
 * (compact rows of every scored symbol + level-2 sectors, indices, regime, VNINDEX),
 * shaped and cached per tier. Runs on the server through getMarketContext.
 */
import { getMarketContext } from './pages'
import type { IndexQuote, Meta, RegimeView, SectorWave, SeriesPoint, StockRow } from './types'

export interface MarketContext {
  rows: StockRow[]
  sectors: SectorWave[]
  indices: IndexQuote[]
  regime: RegimeView
  vnindex: SeriesPoint[]
  meta: Meta
}

/**
 * Tier locks (docs/13 §3.1): a locked number travels as 0 plus a marker, never the real
 * value. Guard every printed exposure / sector flow with these.
 */
export const isExposureLocked = (regime: RegimeView): boolean => !!regime.exposureLock
/** 'foreign' = khối ngoại by sector (Max); 'prop' = tự doanh by sector (Pro+). */
export const isFlowLocked = (sector: SectorWave, flow: 'foreign' | 'prop' = 'foreign'): boolean =>
  !!sector.flowLock && (flow === 'foreign' || sector.flowLock.upgrade === 'pro')
/** The regime block is absent (no data or Gateway down): `regime` is a placeholder. */
export const isRegimeMissing = (ctx: Pick<MarketContext, 'meta'>): boolean =>
  ctx.meta.missing.includes('regime')

export function loadMarketContext(opts: { rows?: boolean } = {}): Promise<MarketContext> {
  return getMarketContext({ data: { rows: opts.rows !== false } })
}
