import { describe, expect, it } from 'vitest'
import { groupSeries, periodLabel } from './groups'
import type { MacroSeriesView } from '../../lib/market/types'

const s = (
  code: string,
  name: string,
  freq: string,
  pts: [string, number][],
  unit = '%',
): MacroSeriesView => ({
  code,
  name,
  unit,
  freq,
  source: code.startsWith('usd') ? 'vietcombank' : 'worldbank',
  points: pts.map(([d, v]) => ({ d, v })),
})

describe('groupSeries', () => {
  const buy = s(
    'usd_buy',
    'USD/VND Vietcombank (mua chuyển khoản)',
    'daily',
    [
      ['06/11', 25400],
      ['07/11', 25410],
    ],
    'VND',
  )
  const sell = s(
    'usd_sell',
    'USD/VND Vietcombank (bán)',
    'daily',
    [
      ['06/11', 25780],
      ['07/11', 25790],
    ],
    'VND',
  )
  const central = s('usd_c', 'Tỷ giá trung tâm USD/VND', 'daily', [['07/11', 25615]], 'VND')
  const cpi = s('cpi', 'Lạm phát CPI (năm)', 'annual', [
    ['2023', 3.3],
    ['2024', 3.6],
    ['2025', 3.31],
  ])
  const gdp = s('gdp', 'Tăng trưởng GDP (năm)', 'annual', [
    ['2022', 8.1],
    ['2023', 5],
    ['2024', 7.1],
    ['2025', 8.02],
  ])
  const credit = s('cred', 'Tín dụng khu vực tư nhân / GDP', 'annual', [
    ['2021', 125],
    ['2022', 124.96],
  ])

  it('draws same-unit, same-scale series together and keeps one-point series out', () => {
    const g = groupSeries([central, buy, sell, cpi, gdp, credit])
    expect(g.map((x) => x.key)).toEqual(['usd_buy+usd_sell', 'cpi+gdp', 'cred'])
  })

  it('titles a group by its common name and shortens the legend labels', () => {
    const [fx] = groupSeries([buy, sell])
    expect(fx.title).toBe('USD/VND Vietcombank')
    expect(fx.lines.map((l) => l.label)).toEqual(['mua chuyển khoản', 'bán'])
  })

  it('aligns a group on the periods every series has', () => {
    const [annual] = groupSeries([cpi, gdp])
    expect(annual.labels).toEqual(['2023', '2024', '2025'])
    expect(annual.lines[1].values).toEqual([5, 7.1, 8.02])
    expect(annual.title).toBe('Lạm phát CPI · Tăng trưởng GDP (năm)')
    expect(annual.lines.map((l) => l.label)).toEqual(['Lạm phát CPI', 'Tăng trưởng GDP'])
  })
})

describe('periodLabel', () => {
  it('labels by frequency', () => {
    expect(periodLabel('2025-12-31', 'annual')).toBe('2025')
    expect(periodLabel('2025-09-30', 'monthly')).toBe('09/2025')
    expect(periodLabel('2026-11-08', 'daily')).toBe('08/11')
  })
})
