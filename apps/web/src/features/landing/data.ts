/**
 * Landing data: loaded in the `/` route loader through the `getLanding` server fn
 * (Gateway, Max data, the same for every visitor). The film, hero and feature cards
 * all tell one worked example (the "showcase"): a leading stock with its trade plan
 * (existing landing rule) and its sector.
 */
import { getLanding } from '../../lib/market/pages'
import type { Bar, LockedBlock, SectorWave, StockRow, TradePlan } from '../../lib/market/types'
import type { RegimeKey, VerdictKey } from '../../lib/domain'

export interface Showcase {
  symbol: string
  name: string
  exchange: string
  sector: string
  sectorId: string
  vn30: boolean
  price: number
  change: number
  /** Pivot used in copy: plan zone low when a plan exists, else the row pivot. */
  pivot: number | null
  volX: number
  convergence: number
  verdict: VerdictKey
  scores: number[]
  plan: TradePlan | null
  bars: Bar[]
}

export interface LandingData {
  totalTickers: number
  /** dd/mm of the data (meta.asOf). */
  asOf: string
  indices: { id: string; value: number; change: number }[]
  /** null when the Gateway has no regime; exposureLock is unset now that the public landing reads Max. */
  regime: {
    key: RegimeKey
    label: string
    exposure: number
    exposureLock?: LockedBlock
    reasons: { k: string; v: string }[]
  } | null
  /** Level-2 sectors (RRG, alerts, film). */
  sectors: SectorWave[]
  /** Showcase first, then the strongest Early Score rows (tape, hero, film, desk). */
  rows: StockRow[]
  showcase: Showcase
}

/** null → the route renders the static landing (no market data available). */
export function loadLanding(): Promise<LandingData | null> {
  return getLanding()
}

/** Sector of the showcase stock, or the strongest sector. */
export function showcaseSector(sc: Showcase, sectors: SectorWave[]): SectorWave | undefined {
  return sectors.find((x) => x.id === sc.sectorId) ?? sectors[0]
}
