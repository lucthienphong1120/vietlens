/**
 * Fundamentals fixture (8 quarters, tỷ ₫) used by So sánh mã, Bộ lọc and the AI answers.
 * Ported from prototype `finFor`: deterministic per symbol, anchored on sector base
 * revenue / margin / P/E, with known tickers overridden. Where `company.json` has real
 * quarterly figures (SSI) those are used as-is.
 *
 * Replace with the gateway's financial-statement endpoint when it lands (docs/03); the
 * shape below is what the UI consumes.
 */
import companySnapshot from '../../data/company.json'
import { clamp, hash, rng } from '../format'
import type { StockRow } from './types'

export const QUARTERS = ['Q4/24', 'Q1/25', 'Q2/25', 'Q3/25', 'Q4/25', 'Q1/26', 'Q2/26', 'Q3/26']

/** [base quarterly revenue, net margin, sector P/E] */
const FIN_SECTOR: Record<string, [number, number, number]> = {
  ck: [1600, 0.3, 15.2],
  tech: [9000, 0.12, 21],
  steel: [22000, 0.06, 13.5],
  kcn: [700, 0.36, 14],
  chem: [3200, 0.15, 12.5],
  retail: [30000, 0.04, 17],
  bank: [12000, 0.34, 8.5],
  port: [1800, 0.22, 12],
  oil: [9000, 0.07, 13],
  re: [6000, 0.18, 16],
}
const FIN_TICKER: Record<string, [number, number]> = {
  HPG: [36500, 0.093],
  HSG: [9800, 0.031],
  NKG: [5600, 0.026],
  FPT: [17100, 0.135],
  CMG: [2200, 0.065],
  MWG: [34200, 0.045],
  VCI: [1150, 0.29],
  HCM: [980, 0.27],
  VND: [1320, 0.25],
  SHS: [620, 0.34],
  DGC: [2600, 0.27],
  DCM: [3500, 0.12],
  DPM: [3700, 0.07],
  PNJ: [9100, 0.055],
  STB: [9800, 0.33],
  KBC: [900, 0.3],
  SZC: [260, 0.33],
}
const CAPEX_RATIO: Record<string, number> = {
  steel: 0.08,
  tech: 0.06,
  chem: 0.05,
  oil: 0.07,
  port: 0.09,
  kcn: 0.1,
  retail: 0.02,
  re: 0.03,
}

export interface Fundamentals {
  quarters: string[]
  revenue: number[]
  profit: number[]
  revTTM: number
  profTTM: number
  /** Financial company (bank / broker): no gross margin. */
  fin: boolean
  pe: number
  pb: number
  roe: number
  roa: number
  de: number
  netM: number
  netMPrev: number
  grossM: number | null
  mcap: number
  equity: number
  debt: number
  assets: number
  cash: number
  cfo: number
  capex: number
  fcf: number
  revG: number
  epsG: number
  revYoY: number
  profYoY: number
  div: number
  eps: number
}

type CompanyFin = {
  financials: { revenue: number[]; profit: number[]; ratios: { k: string; v: string }[] }
}
const COMPANY = companySnapshot as unknown as Record<string, CompanyFin>
const sumR = (a: number[], i: number, j: number) => a.slice(i, j).reduce((x, y) => x + y, 0)
const CACHE = new Map<string, Fundamentals>()

export function fundamentalsFor(s: StockRow): Fundamentals {
  const hit = CACHE.get(s.symbol)
  if (hit) return hit
  const r = rng(hash(s.symbol) + 911)
  const [sBase, sM, sPE] = FIN_SECTOR[s.sectorId] ?? FIN_SECTOR.retail
  const [base, m] = FIN_TICKER[s.symbol] ?? [
    Math.round(sBase * (0.4 + r())),
    sM * (0.8 + r() * 0.4),
  ]
  const fundScore = s.scores[1] ?? 50
  const g = (fundScore - 52) / 700
  const real = COMPANY[s.symbol]?.financials
  const revenue =
    real?.revenue ??
    QUARTERS.map((_, i) =>
      Math.round(base * Math.pow(1 + g, i - 7) * (i === 7 ? 1 : 1 + (r() - 0.5) * 0.07)),
    )
  const profit =
    real?.profit ??
    revenue.map((v, i) =>
      Math.round(v * m * (1 + g * 2.2 * (i - 7)) * (i === 7 ? 1 : 1 + (r() - 0.5) * 0.12)),
    )
  const revTTM = sumR(revenue, 4, 8)
  const profTTM = sumR(profit, 4, 8)
  const fin = s.sectorId === 'ck' || s.sectorId === 'bank'
  const realPe = Number(real?.ratios.find((x) => x.k === 'P/E')?.v)
  const pe =
    Number.isFinite(realPe) && realPe > 0 ? realPe : +(sPE * (0.72 + r() * 0.56)).toFixed(1)
  const netM = (profit[7] / revenue[7]) * 100
  // Non-financials: ROE tracks net margin; financials: driven by the fundamentals score.
  const roe = +clamp(
    fin ? 9 + (fundScore - 45) / 3.2 + r() * 4 : 4 + netM * 1.05 + (fundScore - 50) / 8 + r() * 3,
    3.5,
    29,
  ).toFixed(1)
  const pb = +((pe * roe) / 100).toFixed(2)
  const de =
    s.sectorId === 'bank'
      ? +(8.5 + r() * 3).toFixed(2)
      : s.sectorId === 'ck'
        ? +(1.1 + r() * 0.9).toFixed(2)
        : +(0.15 + r() * 0.9).toFixed(2)
  const roa = +((roe / (1 + de)) * (fin ? 1 : 1.25)).toFixed(1)
  const grossM = fin ? null : +(netM * 1.5 + 6 + r() * 8).toFixed(1)
  const mcap = Math.round(profTTM * pe)
  const shares = (mcap * 1e9) / (s.price * 1000)
  const equity = Math.round(profTTM / (roe / 100))
  const debt = Math.round(equity * de)
  const assets = Math.round(equity + debt + equity * (fin ? 0.4 : 0.35 + r() * 0.3))
  const cfo = Math.round(profTTM * (0.55 + r() * 0.8))
  const capex = -Math.round(revTTM * (CAPEX_RATIO[s.sectorId] ?? 0.004))
  const out: Fundamentals = {
    quarters: QUARTERS,
    revenue,
    profit,
    revTTM,
    profTTM,
    fin,
    pe,
    pb,
    roe,
    roa,
    de,
    netM,
    netMPrev: (profit[3] / revenue[3]) * 100,
    grossM,
    mcap,
    equity,
    debt,
    assets,
    cash: Math.round(assets * (0.05 + r() * 0.1)),
    cfo,
    capex,
    fcf: cfo + capex,
    revG: (revTTM / sumR(revenue, 0, 4) - 1) * 100,
    epsG: (profTTM / sumR(profit, 0, 4) - 1) * 100,
    revYoY: (revenue[7] / revenue[3] - 1) * 100,
    profYoY: (profit[7] / profit[3] - 1) * 100,
    div: +(0.8 + r() * 4.2).toFixed(1),
    eps: Math.round((profTTM * 1e9) / shares),
  }
  CACHE.set(s.symbol, out)
  return out
}
