/**
 * MarketSource: the single seam between UI and market data (docs/06 R2).
 *  - snapshotSource: src/data fixtures (dev, tests, offline SSR)
 *  - gatewaySource:  Go Data Gateway /internal/v1/* (server-side only, S3)
 * Pages read through route loaders → `market.*`, never import src/data directly.
 */
import type { SentimentKey, Tier } from '../domain'
import type {
  Bar,
  DeskQuery,
  NewsItem,
  OverviewView,
  Page,
  SectorWavesView,
  StockRow,
  StockView,
  View,
} from './types'
import { snapshotSource } from './snapshot'

export interface SourceOptions {
  tier?: Tier
}
export interface NewsQuery {
  symbol?: string
  sentiment?: SentimentKey
}

export interface MarketSource {
  overview(opts?: SourceOptions): Promise<View<OverviewView>>
  desk(q: DeskQuery, opts?: SourceOptions): Promise<View<Page<StockRow>>>
  radar(q: DeskQuery, opts?: SourceOptions): Promise<View<Page<StockRow>>>
  sectorWaves(opts?: SourceOptions): Promise<View<SectorWavesView>>
  stock(symbol: string, opts?: SourceOptions): Promise<View<StockView> | null>
  bars(symbol: string, tf?: '1D' | '1m' | '1H', opts?: SourceOptions): Promise<View<Bar[]>>
  news(q?: NewsQuery, opts?: SourceOptions): Promise<View<Page<NewsItem>>>
  quotes(symbols: string[], opts?: SourceOptions): Promise<View<StockRow[]>>
  symbolSearch(q: string, limit?: number): Promise<StockRow[]>
}

/**
 * gatewaySource is wired in S3 (services/gateway). Until then every environment
 * pages read the Gateway (default); HM_MARKET_SOURCE=snapshot keeps this fixture for tests and offline dev.
 */
export const market: MarketSource = snapshotSource
