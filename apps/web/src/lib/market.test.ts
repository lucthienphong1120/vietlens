import { describe, it, expect } from 'vitest'
import { stocks, news, sectors, filterStocks } from './market'
import { demoWorkspace } from './workspace'
describe('published market snapshot', () => {
  it('preserves all securities, articles and sector membership', () => {
    expect(stocks).toHaveLength(39)
    expect(news).toHaveLength(16)
    expect(sectors).toHaveLength(10)
    for (const s of stocks) {
      expect(s.analysts).toHaveLength(6)
      expect(s.name.length).toBeGreaterThan(3)
      expect(sectors.some((x) => x.name === s.sector)).toBe(true)
    }
    for (const n of news) {
      expect(n.title).not.toBe('')
      expect(n.paragraphs.length).toBeGreaterThan(1)
    }
  })
  it('combines verdict, sector, text and early score filters', () => {
    expect(filterStocks({ verdict: 'Mua sớm' })).toHaveLength(19)
    expect(filterStocks({ query: 'hoa phat' })[0].symbol).toBe('HPG')
    expect(
      filterStocks({ sector: 'Chứng khoán', verdict: 'Mua sớm' }).every(
        (s) => s.sector === 'Chứng khoán' && s.verdict === 'Mua sớm',
      ),
    ).toBe(true)
    expect(filterStocks({ minEarly: 90 }).every((s) => s.earlyScore >= 90)).toBe(true)
  })
  it('searches Vietnamese company names and keeps demo notes', () => {
    expect(filterStocks({ query: 'thế giới di động' })[0].symbol).toBe('MWG')
    expect(demoWorkspace().journal.every((n) => n.title && n.body)).toBe(true)
  })
})
