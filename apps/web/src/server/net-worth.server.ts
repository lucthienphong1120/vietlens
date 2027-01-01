/**
 * Tổng tài sản: app.assets + app.trades + the card app's total debt. Prices for funds and gold
 * are refreshed by the web worker into app.asset_prices; the page only reads that table.
 */
import { z } from 'zod'
import {
  amountVnd,
  assetInputSchema,
  buildNetWorth,
  vnMonth,
  type AssetInput,
  type AssetRow,
  type CardDebt,
  type NetWorth,
} from '../lib/net-worth'
import { calculatePortfolio, tradeSchema } from '../lib/workspace'
import type { MarketReader, ReadOpts } from './market-reader.server'
import { getPool, withOwnerLock } from './pg.server'
import { UserError } from './workspace'

export const MAX_ASSETS = 200
const PRICE_TTL_MS = 6 * 3600_000

/* ------------------------------------------------------------- price sources */
export interface PriceRow {
  kind: 'fund' | 'gold'
  code: string
  name: string
  price: number
  date: string
}
const positive = z.number().finite().positive()
const fundSchema = z.object({
  data: z.object({
    rows: z.array(
      z.object({
        shortName: z.string().min(1).max(40),
        name: z.string().default(''),
        nav: positive.nullish(),
        productNavChange: z.object({ updateAt: z.number().positive().nullish() }).nullish(),
      }),
    ),
  }),
})
const goldSchema = z.object({
  success: z.literal(true),
  date: z.iso.date(),
  prices: z.record(
    z.string(),
    z.object({ name: z.string(), buy: z.number(), currency: z.string() }),
  ),
})
const vnDay = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10)

/** Open-ended funds: NAV per unit. A fund without NAV or date is skipped, not guessed. */
export function parseFunds(raw: unknown): PriceRow[] {
  return fundSchema.parse(raw).data.rows.flatMap((r) => {
    const at = r.productNavChange?.updateAt
    return r.nav && at
      ? [
          {
            kind: 'fund' as const,
            code: r.shortName,
            name: r.name || r.shortName,
            price: Math.round(r.nav * 100) / 100,
            date: vnDay(at),
          },
        ]
      : []
  })
}
/**
 * Gold: what the shop pays (`buy`), quoted per lượng, stored per chỉ (÷ 10). Quotes outside
 * 20 to 2.000 triệu a lượng mean the source changed its unit, so they are dropped.
 */
export function parseGold(raw: unknown): PriceRow[] {
  const { date, prices } = goldSchema.parse(raw)
  return Object.entries(prices).flatMap(([code, p]) =>
    p.currency === 'VND' && p.buy >= 20e6 && p.buy <= 2e9
      ? [{ kind: 'gold' as const, code, name: p.name, price: Math.round(p.buy) / 10, date }]
      : [],
  )
}
async function getJson(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
  return (await res.json()) as unknown
}
const SOURCES = {
  fund: async () =>
    parseFunds(
      await getJson('https://api.fmarket.vn/res/products/filter', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          types: ['NEW_FUND', 'TRADING_FUND'],
          issuerIds: [],
          sortOrder: 'DESC',
          sortField: 'navTo6Months',
          page: 1,
          pageSize: 200,
          isIpo: false,
          fundAssetTypes: [],
          bondRemainPeriods: [],
          searchField: '',
          isBuyByReward: false,
          thirdAppIds: [],
        }),
      }),
    ),
  gold: async () => parseGold(await getJson('https://www.vang.today/api/prices')),
}

export async function storePrices(rows: PriceRow[]) {
  for (const r of rows)
    await getPool().query(
      `INSERT INTO app.asset_prices(kind,code,name,price,price_date,fetched_at)
       VALUES($1,$2,$3,$4,$5,now())
       ON CONFLICT (kind,code) DO UPDATE SET name=EXCLUDED.name, price=EXCLUDED.price,
         price_date=EXCLUDED.price_date, fetched_at=EXCLUDED.fetched_at`,
      [r.kind, r.code, r.name, r.price, r.date],
    )
}
/** Refreshes each source older than 6 hours. A failing source keeps its old prices and dates. */
export async function refreshPrices(sources: typeof SOURCES = SOURCES) {
  for (const kind of ['fund', 'gold'] as const) {
    const { rows } = await getPool().query<{ at: Date | null }>(
      'SELECT max(fetched_at) AS at FROM app.asset_prices WHERE kind=$1',
      [kind],
    )
    if (rows[0].at && Date.now() - rows[0].at.getTime() < PRICE_TTL_MS) continue
    try {
      await storePrices(await sources[kind]())
    } catch (error) {
      console.error(`asset prices: ${kind} refresh failed`, error)
    }
  }
}

/* -------------------------------------------------------------------- assets */
type Row = {
  id: string
  kind: AssetInput['kind']
  name: string
  quantity: string
  price_code: string | null
  unit_price: string | null
  price: string | null
  price_date: string | null
}
export async function listAssets(owner: string): Promise<AssetRow[]> {
  const { rows } = await getPool().query<Row>(
    `SELECT a.id, a.kind, a.name, a.quantity, a.price_code, a.unit_price,
            COALESCE(a.unit_price, p.price) AS price,
            to_char(COALESCE(p.price_date, (a.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
                    'YYYY-MM-DD') AS price_date
       FROM app.assets a
       LEFT JOIN app.asset_prices p ON p.kind=a.kind AND p.code=a.price_code
      WHERE a.owner_id=$1 ORDER BY a.created_at, a.id`,
    [owner],
  )
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    quantity: Number(r.quantity),
    code: r.price_code,
    unitPrice: r.unit_price === null ? null : Number(r.unit_price),
    price: r.price === null ? null : Number(r.price),
    priceDate: r.price === null ? null : r.price_date,
  }))
}

export async function listPrices() {
  const { rows } = await getPool().query<{
    kind: 'fund' | 'gold'
    code: string
    name: string
    price: string
  }>('SELECT kind, code, name, price FROM app.asset_prices ORDER BY kind, code')
  return rows.map((r) => ({ ...r, price: Number(r.price) }))
}

export async function saveAsset(owner: string, raw: AssetInput) {
  const a = assetInputSchema.parse(raw)
  if (a.unitPrice !== null && amountVnd(a.quantity, a.unitPrice) > 1e13)
    throw new UserError('Số tiền quá lớn.')
  await withOwnerLock(owner, async (c) => {
    if (a.code !== null) {
      const known = await c.query('SELECT 1 FROM app.asset_prices WHERE kind=$1 AND code=$2', [
        a.kind,
        a.code,
      ])
      if (!known.rowCount) throw new UserError('Nguồn giá này không còn. Chọn lại hoặc nhập giá.')
    }
    const { rows } = await c.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM app.assets WHERE owner_id=$1 AND id<>$2',
      [owner, a.id],
    )
    if (rows[0].n >= MAX_ASSETS) throw new UserError('Đã đủ 200 tài sản. Xóa bớt trước khi thêm.')
    await c.query(
      `INSERT INTO app.assets(owner_id,id,kind,name,quantity,price_code,unit_price)
       VALUES($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (owner_id,id) DO UPDATE SET kind=EXCLUDED.kind, name=EXCLUDED.name,
         quantity=EXCLUDED.quantity, price_code=EXCLUDED.price_code,
         unit_price=EXCLUDED.unit_price, updated_at=now()`,
      [owner, a.id, a.kind, a.name, a.quantity, a.code, a.unitPrice],
    )
  })
}
export async function deleteAsset(owner: string, id: string) {
  await getPool().query('DELETE FROM app.assets WHERE owner_id=$1 AND id=$2', [owner, id])
}

/* ----------------------------------------------------------------- card debt */
const debtSchema = z.object({
  success: z.literal(true),
  data: z.object({ debt: z.number().int(), asOf: z.iso.datetime() }),
})
/**
 * Total debt from the card app on this host. It is one person's number, so only the verified
 * account named in CARDS_DEBT_OWNER_EMAIL gets it; everybody else sees no such line.
 */
export async function cardDebt(owner: string): Promise<CardDebt> {
  const url = process.env.CARDS_DEBT_URL?.trim()
  const key = process.env.CARDS_DEBT_KEY?.trim()
  const email = process.env.CARDS_DEBT_OWNER_EMAIL?.trim().toLowerCase()
  if (!url || !key || !email) return { status: 'off' }
  const { rowCount } = await getPool().query(
    'SELECT 1 FROM app.users WHERE id=$1 AND email_verified AND lower(email)=$2',
    [owner, email],
  )
  if (!rowCount) return { status: 'off' }
  try {
    const res = await fetch(url, {
      headers: { 'x-networth-key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) throw new Error(`card app answered ${res.status}`)
    const { data } = debtSchema.parse(await res.json())
    return { status: 'ok', debt: data.debt, asOf: data.asOf }
  } catch (error) {
    console.error('card debt read failed', error)
    return { status: 'error' }
  }
}

/* --------------------------------------------------------------------- view */
async function valuation(owner: string, reader: MarketReader, opts: ReadOpts) {
  const { rows } = await getPool().query(
    `SELECT id, symbol, side, quantity::float8 AS quantity, price::float8 AS price,
            fees::float8 AS fees, to_char(trade_date,'YYYY-MM-DD') AS date, note
       FROM app.trades WHERE owner_id=$1 ORDER BY ord`,
    [owner],
  )
  const trades = z.array(tradeSchema).parse(rows)
  const [quotes, assets, cards] = await Promise.all([
    reader.quotes([...new Set(trades.map((t) => t.symbol))], opts),
    listAssets(owner),
    cardDebt(owner),
  ])
  const p = calculatePortfolio(trades, new Map(quotes.data.map((q) => [q.symbol, q.price])))
  const net = buildNetWorth({
    stocks: { value: p.value, unpriced: p.unpriced, count: p.positions.length },
    assets,
    cards,
  })
  return { net, assets, cards }
}

/** One point per month, the latest full valuation of that month. Partial totals are not kept. */
export async function recordMonth(owner: string, net: NetWorth, now: Date) {
  if (!net.complete || !net.lines.length) return
  await getPool().query(
    `INSERT INTO app.net_worth_months(owner_id,month,total,lines,taken_at) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT (owner_id,month) DO UPDATE SET total=EXCLUDED.total, lines=EXCLUDED.lines,
       taken_at=EXCLUDED.taken_at`,
    [
      owner,
      vnMonth(now),
      net.total,
      JSON.stringify(net.lines.map(({ key, value }) => ({ key, value }))),
      now,
    ],
  )
}

export async function netWorthView(owner: string, reader: MarketReader, opts: ReadOpts = {}) {
  const { net, assets, cards } = await valuation(owner, reader, opts)
  await recordMonth(owner, net, new Date())
  const [prices, months] = await Promise.all([
    listPrices(),
    getPool().query<{ month: string; total: string }>(
      `SELECT to_char(month,'YYYY-MM') AS month, total FROM app.net_worth_months
        WHERE owner_id=$1 ORDER BY month DESC LIMIT 36`,
      [owner],
    ),
  ])
  return {
    net,
    assets,
    cards,
    prices,
    months: months.rows.reverse().map((m) => ({ month: m.month, total: Number(m.total) })),
  }
}
export type NetWorthView = Awaited<ReturnType<typeof netWorthView>>

/** Worker: refresh prices, then update this month's point of everyone who uses the page. */
export async function netWorthTick(reader: MarketReader) {
  await refreshPrices()
  const { rows } = await getPool().query<{ owner_id: string }>(
    'SELECT owner_id FROM app.assets UNION SELECT owner_id FROM app.net_worth_months',
  )
  for (const { owner_id } of rows)
    try {
      await recordMonth(owner_id, (await valuation(owner_id, reader, {})).net, new Date())
    } catch (error) {
      console.error('net worth month failed', error)
    }
}
