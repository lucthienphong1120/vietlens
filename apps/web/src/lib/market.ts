import stockSnapshot from '../data/stocks.json'
import newsSnapshot from '../data/news.json'
import sectorSnapshot from '../data/sectors.json'
export type Stock = (typeof stockSnapshot)[number]
export type NewsArticle = (typeof newsSnapshot)[number]
export const stocks: Stock[] = stockSnapshot
export const news: NewsArticle[] = newsSnapshot
export const sectors = sectorSnapshot
export const stockBySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]))
export const snapshotDate = '05/11/2026'
export const analystNames = ['Kỹ thuật', 'Cơ bản', 'Dòng tiền', 'Vĩ mô', 'Tin tức', 'Rủi ro']
export function price(value: number) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
export function money(value: number) {
  return value.toLocaleString('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  })
}
export function percent(value: number) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}
export function tone(value: number) {
  return value >= 0 ? 'text-lime' : 'text-coral'
}
export function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
}
export interface StockFilters {
  query?: string
  sector?: string
  verdict?: string
  stage?: string
  minEarly?: number
  sort?: string
}
export function filterStocks(filters: StockFilters, source = stocks) {
  const query = normalize(filters.query || '')
  return source
    .filter(
      (s) =>
        (!query || normalize(`${s.symbol} ${s.name}`).includes(query)) &&
        (!filters.sector || s.sector === filters.sector) &&
        (!filters.verdict || s.verdict === filters.verdict) &&
        (!filters.stage || s.stage === filters.stage) &&
        s.earlyScore >= (filters.minEarly || 0),
    )
    .sort((a, b) => {
      switch (filters.sort) {
        case 'symbol':
          return a.symbol.localeCompare(b.symbol)
        case 'change':
          return b.change - a.change
        case 'early':
          return b.earlyScore - a.earlyScore
        case 'pivot':
          return Math.abs(a.pivot ?? Infinity) - Math.abs(b.pivot ?? Infinity)
        case 'volume':
          return (b.relativeVolume || 0) - (a.relativeVolume || 0)
        case 'rs':
          return (b.rs[0] || 0) - (a.rs[0] || 0)
        default:
          return b.convergence - a.convergence
      }
    })
}
