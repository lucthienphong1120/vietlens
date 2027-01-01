/**
 * Conditions (TAISAN-3112):
 * 1. The total is exactly the sum of the lines; every line is a whole number of đồng.
 * 2. Debts only ever lower the total; card debt and other debts are separate lines.
 * 3. A holding without a price, or an unreadable card debt, makes the result incomplete.
 * 4. quantity × price is exact (half up), also at the limits; 0, negative and too precise input is refused.
 */
import { describe, expect, it } from 'vitest'
import { rng } from './format'
import {
  amountVnd,
  AMOUNT_KINDS,
  ASSET_KINDS,
  assetInputSchema,
  buildNetWorth,
  vnMonth,
  type AssetRow,
  type CardDebt,
} from './net-worth'

const asset = (over: Partial<AssetRow> = {}): AssetRow => ({
  id: 'a',
  kind: 'cash',
  name: 'Tiền mặt',
  quantity: 1,
  code: null,
  unitPrice: 1000,
  price: 1000,
  priceDate: '2027-01-01',
  ...over,
})
const none = { value: 0, unpriced: [], count: 0 }

describe('amountVnd', () => {
  it('rounds half up without float error', () => {
    expect(amountVnd(1.005, 100)).toBe(101) // 100.5; the float product is 100.49999…
    expect(amountVnd(0.0001, 4999)).toBe(0)
    expect(amountVnd(0.0001, 5000)).toBe(1)
  })
  it('matches exact integer maths on random input', () => {
    const rnd = rng(3112)
    for (let i = 0; i < 2000; i++) {
      const q4 = 1 + Math.floor(rnd() * 1e8)
      const p2 = 1 + Math.floor(rnd() * 1e9)
      const exact = BigInt(q4) * BigInt(p2)
      const whole = exact / 1_000_000n + (exact % 1_000_000n >= 500_000n ? 1n : 0n)
      expect(amountVnd(q4 / 1e4, p2 / 100)).toBe(Number(whole))
    }
  })
})

describe('buildNetWorth', () => {
  it('total = sum of lines, debts are negative, missing values are reported', () => {
    const rnd = rng(2027)
    const seen = { complete: 0, partial: 0, negative: 0 }
    for (let i = 0; i < 1000; i++) {
      const assets = Array.from({ length: Math.floor(rnd() * 7) }, (_, n) => {
        const kind = ASSET_KINDS[Math.floor(rnd() * ASSET_KINDS.length)]
        const price = rnd() < 0.1 ? null : 1 + Math.floor(rnd() * 5e9) / 100
        return asset({
          id: `a${n}`,
          kind,
          name: `a${n}`,
          price,
          quantity: AMOUNT_KINDS.has(kind) ? 1 : (1 + Math.floor(rnd() * 1e6)) / 1e4,
        })
      })
      const r = rnd()
      const cards: CardDebt =
        r < 0.2
          ? { status: 'off' }
          : r < 0.3
            ? { status: 'error' }
            : { status: 'ok', debt: Math.floor(rnd() * 5e7), asOf: '2027-01-01T00:00:00Z' }
      const stocks =
        rnd() < 0.3
          ? none
          : { value: Math.floor(rnd() * 1e8), unpriced: rnd() < 0.2 ? ['AAA'] : [], count: 1 }
      const net = buildNetWorth({ stocks, assets, cards })

      const sum = (debt: boolean, start: number) =>
        assets
          .filter((a) => (a.kind === 'debt') === debt && a.price !== null)
          .reduce((s, a) => s + amountVnd(a.quantity, a.price!), start)
      const owned = sum(false, stocks.value)
      const owed = sum(true, cards.status === 'ok' ? cards.debt : 0)
      expect(net.total).toBe(owned - owed)
      expect(net.lines.reduce((s, l) => s + l.value, 0)).toBe(net.total)
      for (const l of net.lines) {
        expect(Number.isSafeInteger(l.value) && !Object.is(l.value, -0)).toBe(true)
        if (l.key === 'cards' || l.key === 'debt') expect(l.value).toBeLessThanOrEqual(0)
        else expect(l.value).toBeGreaterThanOrEqual(0)
      }
      const gaps = assets.filter((a) => a.price === null).map((a) => a.name)
      expect(net.complete).toBe(!gaps.length && cards.status !== 'error')
      expect(net.lines.flatMap((l) => l.missing)).toEqual(expect.arrayContaining(gaps))
      seen[net.complete ? 'complete' : 'partial']++
      if (net.total < 0) seen.negative++
    }
    expect(Math.min(seen.complete, seen.partial, seen.negative)).toBeGreaterThan(20)
  })
  it('a card credit (negative debt) adds to the total', () => {
    const cards: CardDebt = { status: 'ok', debt: -500, asOf: '' }
    expect(buildNetWorth({ stocks: none, assets: [], cards }).total).toBe(500)
  })
  it('has no card line for accounts that are not connected', () => {
    const net = buildNetWorth({ stocks: none, assets: [asset()], cards: { status: 'off' } })
    expect(net.lines.map((l) => l.key)).toEqual(['cash'])
  })
})

describe('assetInputSchema', () => {
  const ok = {
    id: 'a',
    kind: 'fund',
    name: 'DCDS',
    quantity: 1.2345,
    code: 'DCDS',
    unitPrice: null,
  }
  it('accepts the limits and refuses what lies outside them', () => {
    const good = [ok, { ...ok, quantity: 0.0001 }, { ...ok, quantity: 1e9 }]
    for (const v of good) expect(assetInputSchema.safeParse(v).success).toBe(true)
    const bad = [
      { ...ok, quantity: 0 },
      { ...ok, quantity: -1 },
      { ...ok, quantity: 1.00001 },
      { ...ok, quantity: 1e9 + 1 },
      { ...ok, quantity: NaN },
      { ...ok, unitPrice: 5 },
      { ...ok, code: null },
      { ...ok, code: null, unitPrice: 0 },
      { ...ok, code: null, unitPrice: 1.001 },
      { ...ok, kind: 'silver' },
      { ...ok, kind: 'cash', code: null, unitPrice: 5, quantity: 2 },
      { ...ok, name: '  ' },
    ]
    for (const v of bad)
      expect(assetInputSchema.safeParse(v).success, JSON.stringify(v)).toBe(false)
  })
})

it('vnMonth changes at midnight in Vietnam, not UTC', () => {
  expect(vnMonth(new Date('2027-01-31T16:59:59Z'))).toBe('2027-01-01')
  expect(vnMonth(new Date('2027-01-31T17:00:00Z'))).toBe('2027-02-01')
})
