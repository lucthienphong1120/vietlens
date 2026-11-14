import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ask } from './ai.server'
import { dbReader } from './market-reader.server'
import { seedDaily, seedScore, seedSector, seedSymbol, seedWave, testPool } from './fixtures/mkt'

// Owner keys "ai_*" and symbols "AI*" belong to this file only.
const pool = testPool()
const reader = dbReader(pool)

beforeAll(async () => {
  await seedSector(pool, { code: 'AI01', slug: 'ai-cong-nghe', name: 'Công nghệ AI' })
  await seedSymbol(pool, { symbol: 'AIA', name: 'AI Alpha', sector: 'AI01' })
  await seedDaily(pool, 'AIA', [50000, 51500])
  await seedScore(pool, { symbol: 'AIA', convergence: 83, verdict: 'early' })
  await seedWave(pool, { code: 'AI01', phase: 'improving' })
})
afterAll(() => pool.end())

describe('Hỏi AI on the server', () => {
  it('counts questions per day and refuses the 11th on Free', async () => {
    const who = { ownerKey: 'ai_free', tier: 'free' as const }
    for (let i = 1; i <= 10; i++) {
      const r = await ask(who, { q: 'Phân tích AIA', mode: 'fast', lang: 'vi' }, reader)
      expect(r.used).toBe(i)
      expect(r.limit).toBe(10)
    }
    await expect(
      ask(who, { q: 'Phân tích AIA', mode: 'fast', lang: 'vi' }, reader),
    ).rejects.toThrow(/10/)
    const row = (
      await pool.query(
        "SELECT n FROM app.usage_counters WHERE owner_key='ai_free' AND metric='ai.questions'",
      )
    ).rows[0]
    expect(row.n).toBe(10)
    // Pro is unlimited and does not stop at 10.
    const pro = { ownerKey: 'ai_pro', tier: 'pro' as const }
    for (let i = 0; i < 11; i++)
      await ask(pro, { q: 'Thị trường hôm nay?', mode: 'fast', lang: 'vi' }, reader)
  })

  it('answers from DB rows and never includes synthetic fundamentals', async () => {
    const who = { ownerKey: 'ai_rows', tier: 'max' as const }
    const { resp } = await ask(who, { q: 'Phân tích AIA', mode: 'deep', lang: 'vi' }, reader)
    expect(resp.intent).toBe('stock')
    expect(resp.tickers).toEqual(['AIA'])
    // The rows the blocks render travel with the answer, priced from mkt.ohlcv_daily.
    expect(resp.data.rows.find((r) => r.symbol === 'AIA')).toMatchObject({
      price: 51.5,
      convergence: 83,
    })

    const fin = (await ask(who, { q: 'BCTC quý 3 của AIA', mode: 'fast', lang: 'vi' }, reader)).resp
    expect(fin.intent).toBe('fin')
    const text = JSON.stringify(fin.parts)
    expect(text).toMatch(/chưa có dữ liệu BCTC/i)
    expect(text).not.toMatch(/tỷ ₫/)
    expect(fin.data.fund.AIA ?? null).toBeNull()
  })

  it('says a known symbol without analysis has no data instead of guessing', async () => {
    await seedSymbol(pool, { symbol: 'AIZ' })
    const { resp } = await ask(
      { ownerKey: 'ai_z', tier: 'max' },
      { q: 'Phân tích AIZ', mode: 'fast', lang: 'vi' },
      reader,
    )
    expect(JSON.stringify(resp.parts)).toMatch(/AIZ/)
    expect(JSON.stringify(resp.parts)).toMatch(/chưa có dữ liệu/i)
  })
})
