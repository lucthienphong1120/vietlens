/**
 * Tổng tài sản: pure maths, shared by the page and the server. Rules (net-worth.test.ts):
 * the total is exactly the sum of the lines shown, debts are negative lines, and a holding
 * without a price is reported in `missing`, never counted as 0 in silence.
 */
import { z } from 'zod'

export const ASSET_KINDS = ['fund', 'gold', 'silver', 'cash', 'saving', 'other', 'debt'] as const
export type AssetKind = (typeof ASSET_KINDS)[number]
export const KIND_LABEL: Record<AssetKind, string> = {
  fund: 'Quỹ mở',
  gold: 'Vàng',
  silver: 'Bạc',
  cash: 'Tiền mặt',
  saving: 'Tiết kiệm',
  other: 'Tài sản khác',
  debt: 'Nợ khác',
}
/** Kinds entered as one amount of money: quantity is always 1. */
export const AMOUNT_KINDS: ReadonlySet<AssetKind> = new Set(['cash', 'saving', 'other', 'debt'])
export const PRICED_KINDS: ReadonlySet<AssetKind> = new Set(['fund', 'gold'])

const decimals = (n: number, d: number) => Number(n.toFixed(d)) === n
export const assetInputSchema = z
  .object({
    id: z.string().min(1).max(100),
    kind: z.enum(ASSET_KINDS),
    name: z.string().trim().min(1, 'Nhập tên tài sản.').max(80),
    quantity: z
      .number('Số lượng không hợp lệ.')
      .positive('Số lượng phải lớn hơn 0.')
      .max(1e9, 'Số lượng quá lớn.')
      .refine((n) => decimals(n, 4), 'Số lượng có tối đa 4 chữ số thập phân.'),
    code: z.string().min(1).max(40).nullable(),
    unitPrice: z
      .number('Số tiền không hợp lệ.')
      .positive('Số tiền phải lớn hơn 0.')
      .max(1e12, 'Số tiền quá lớn.')
      .refine((n) => decimals(n, 2), 'Số tiền có tối đa 2 chữ số thập phân.')
      .nullable(),
  })
  .superRefine((a, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message })
    if ((a.code === null) === (a.unitPrice === null)) bad('Chọn nguồn giá hoặc nhập giá.')
    if (a.code !== null && !PRICED_KINDS.has(a.kind)) bad('Loại này không có nguồn giá tự động.')
    if (AMOUNT_KINDS.has(a.kind) && a.quantity !== 1) bad('Số lượng không hợp lệ.')
  })
export type AssetInput = z.infer<typeof assetInputSchema>

/** quantity (≤ 4 decimals) × unit price (≤ 2 decimals) in whole đồng, half up, without float error. */
export function amountVnd(quantity: number, unitPrice: number): number {
  const q = BigInt(Math.round(quantity * 1e4))
  const p = BigInt(Math.round(unitPrice * 100))
  return Number((q * p + 500_000n) / 1_000_000n)
}

export interface AssetRow extends AssetInput {
  /** Price used (per unit, per chỉ) and its date; null when the source has no price for `code`. */
  price: number | null
  priceDate: string | null
}
export type CardDebt =
  { status: 'off' } | { status: 'error' } | { status: 'ok'; debt: number; asOf: string }

export type LineKey = 'stock' | 'cards' | AssetKind
export interface NetWorthLine {
  key: LineKey
  label: string
  value: number
  /** Holdings in this line that have no price yet and are therefore not in `value`. */
  missing: string[]
  /** Stocks carried at cost because they have no quote. */
  atCost: string[]
}
export interface NetWorth {
  lines: NetWorthLine[]
  total: number
  /** False when something the owner holds or owes could not be valued. */
  complete: boolean
}

export const assetValue = (a: AssetRow) =>
  a.price === null ? null : amountVnd(a.quantity, a.price) * (a.kind === 'debt' ? -1 : 1)

export function buildNetWorth(input: {
  stocks: { value: number; unpriced: string[]; count: number }
  assets: AssetRow[]
  cards: CardDebt
}): NetWorth {
  const { stocks, assets, cards } = input
  const lines: NetWorthLine[] = []
  if (stocks.count)
    lines.push({
      key: 'stock',
      label: 'Cổ phiếu',
      value: stocks.value,
      missing: [],
      atCost: stocks.unpriced,
    })
  const line = (kind: AssetKind) => {
    const own = assets.filter((a) => a.kind === kind)
    if (!own.length) return
    lines.push({
      key: kind,
      label: KIND_LABEL[kind],
      value: own.reduce((sum, a) => sum + (assetValue(a) ?? 0), 0),
      missing: own.filter((a) => a.price === null).map((a) => a.name),
      atCost: [],
    })
  }
  for (const kind of ASSET_KINDS) if (kind !== 'debt') line(kind)
  if (cards.status !== 'off')
    lines.push({
      key: 'cards',
      label: 'Dư nợ thẻ tín dụng',
      // `0 -` keeps a zero debt from becoming -0.
      value: cards.status === 'ok' ? 0 - cards.debt : 0,
      missing: cards.status === 'error' ? ['Dư nợ thẻ tín dụng'] : [],
      atCost: [],
    })
  line('debt')
  return {
    lines,
    total: lines.reduce((sum, l) => sum + l.value, 0),
    complete: lines.every((l) => l.missing.length === 0),
  }
}

/** First day of the month in Vietnam time, as YYYY-MM-DD. */
export const vnMonth = (now: Date) =>
  new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 7) + '-01'
