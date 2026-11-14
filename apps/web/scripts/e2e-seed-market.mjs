// Copies a small, consistent slice of real market data from the shared dev database into a
// per-run e2e database (created by `test-db.mjs up <name>`). Read-only on the source.
//
//   node scripts/e2e-seed-market.mjs <target-db-name>
//
// Source: HM_E2E_SOURCE_URL ?? DATABASE_URL (infra/.env) ?? the local dev superuser URL.
// Slice: VN30 members + a few liquid names + the symbols the e2e specs use, all indices, all
// sectors, ~300 trading days of daily data, the latest fundamentals and the recent news.
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const DEFAULT_URL = 'postgres://horsemoon:horsemoon@localhost:5432/horsemoon'
const EXTRA = ['HPG', 'FPT', 'SSI', 'MWG', 'VCB', 'TCB', 'ACB', 'VNM']
// Symbols the specs in tests/*.spec.ts name explicitly.
const SPEC = ['DCM', 'HSG', 'VCI']
const TRADING_DAYS = 300
const NEWS = 60
const WAVE_DAYS = 14 * 7
const BATCH = 4000

const sourceUrl = () => process.env.HM_E2E_SOURCE_URL ?? process.env.DATABASE_URL ?? DEFAULT_URL
const targetUrl = (name) => {
  const u = new URL(process.env.HM_TEST_ADMIN_URL ?? sourceUrl())
  u.pathname = `/${name}`
  return u.toString()
}

/**
 * [table, select over the source]. `$1` = slice symbols (text[]), `$2` = first daily date,
 * `$3` = slice symbols + index codes (for ohlcv_daily). Order respects foreign keys.
 */
const PLAN = [
  ['mkt.sectors', 'SELECT * FROM mkt.sectors ORDER BY level, code'],
  ['mkt.indices', 'SELECT * FROM mkt.indices ORDER BY code'],
  ['mkt.symbols', 'SELECT * FROM mkt.symbols WHERE symbol = ANY($1) ORDER BY symbol'],
  ['mkt.trading_calendar', 'SELECT * FROM mkt.trading_calendar ORDER BY d'],
  [
    'mkt.ohlcv_daily',
    'SELECT * FROM mkt.ohlcv_daily WHERE symbol = ANY($3) AND d >= $2 ORDER BY symbol, d',
  ],
  [
    'mkt.indicators_daily',
    'SELECT * FROM mkt.indicators_daily WHERE symbol = ANY($1) AND d >= $2 ORDER BY symbol, d',
  ],
  [
    'mkt.scores_daily',
    'SELECT * FROM mkt.scores_daily WHERE symbol = ANY($1) AND d >= $2 ORDER BY symbol, d',
  ],
  [
    'mkt.flows_daily',
    'SELECT * FROM mkt.flows_daily WHERE symbol = ANY($1) AND d >= $2 ORDER BY symbol, d',
  ],
  [
    'mkt.financial_statements',
    `SELECT * FROM mkt.financial_statements WHERE symbol = ANY($1) AND period >= '2023'
     ORDER BY symbol, period, statement, item_code`,
  ],
  [
    'mkt.ratios_quarterly',
    'SELECT * FROM mkt.ratios_quarterly WHERE symbol = ANY($1) ORDER BY symbol, period',
  ],
  [
    'mkt.company_profile',
    'SELECT * FROM mkt.company_profile WHERE symbol = ANY($1) ORDER BY symbol',
  ],
  [
    'mkt.shareholders',
    'SELECT * FROM mkt.shareholders WHERE symbol = ANY($1) ORDER BY symbol, name',
  ],
  [
    'mkt.corporate_actions',
    'SELECT * FROM mkt.corporate_actions WHERE symbol = ANY($1) ORDER BY id',
  ],
  [
    'mkt.quotes_snapshot',
    'SELECT * FROM mkt.quotes_snapshot WHERE symbol = ANY($1) ORDER BY symbol',
  ],
  ['mkt.index_snapshot', 'SELECT * FROM mkt.index_snapshot ORDER BY code'],
  ['mkt.news', `SELECT * FROM mkt.news ORDER BY published_at DESC, id DESC LIMIT ${NEWS}`],
  [
    'mkt.news_symbols',
    `SELECT ns.* FROM mkt.news_symbols ns
     WHERE ns.symbol = ANY($1)
       AND ns.news_id IN (SELECT id FROM mkt.news ORDER BY published_at DESC, id DESC LIMIT ${NEWS})
     ORDER BY ns.news_id, ns.symbol`,
  ],
  ['mkt.macro_meta', 'SELECT * FROM mkt.macro_meta ORDER BY series_code'],
  ['mkt.macro_series', 'SELECT * FROM mkt.macro_series ORDER BY series_code, d'],
  [
    'mkt.sector_waves',
    `SELECT * FROM mkt.sector_waves
     WHERE d > (SELECT max(d) FROM mkt.sector_waves) - ${WAVE_DAYS} ORDER BY sector_code, d`,
  ],
  ['mkt.market_regime', 'SELECT * FROM mkt.market_regime WHERE d >= $2 ORDER BY d'],
  ['mkt.market_breadth', 'SELECT * FROM mkt.market_breadth WHERE d >= $2 ORDER BY d, exchange'],
  ['mkt.market_brief', 'SELECT * FROM mkt.market_brief WHERE d >= $2 ORDER BY d'],
]

async function connect(url) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  return client
}

/** Fills `name` with the market slice; returns { symbols, rows }. */
export async function seedMarket(name) {
  if (!/^hm_[a-z0-9_]+$/.test(name)) throw new Error(`e2e-seed: refusing target "${name}"`)
  const started = Date.now()
  const src = await connect(sourceUrl())
  const dst = await connect(targetUrl(name))
  try {
    const vn30 = await src.query('SELECT symbol FROM mkt.symbols WHERE is_vn30 ORDER BY symbol')
    const symbols = [...new Set([...vn30.rows.map((r) => r.symbol), ...EXTRA, ...SPEC])].sort()
    const indices = (await src.query('SELECT code FROM mkt.indices ORDER BY code')).rows.map(
      (r) => r.code,
    )
    const from = await src.query(
      `SELECT min(d)::text AS d FROM (SELECT d FROM mkt.ohlcv_daily WHERE symbol = 'VNINDEX'
       ORDER BY d DESC LIMIT ${TRADING_DAYS}) x`,
    )
    const since = from.rows[0].d
    if (!since) throw new Error('e2e-seed: the source has no VNINDEX bars')
    const params = [symbols, since, [...symbols, ...indices]]
    const counts = {}
    await dst.query('BEGIN')
    for (const [table, select] of PLAN) {
      // Rows travel as JSON so every column type (arrays, jsonb, numeric) round-trips as is.
      // The unused CTE types all three parameters, whichever of them `select` references.
      const { rows } = await src.query(
        `WITH p AS (SELECT $1::text[], $2::date, $3::text[])
         SELECT to_json(t)::text AS j FROM (${select}) t`,
        params,
      )
      for (let i = 0; i < rows.length; i += BATCH) {
        const chunk = `[${rows
          .slice(i, i + BATCH)
          .map((r) => r.j)
          .join(',')}]`
        await dst.query(
          `INSERT INTO ${table} OVERRIDING SYSTEM VALUE
           SELECT * FROM json_populate_recordset(NULL::${table}, $1::json) ON CONFLICT DO NOTHING`,
          [chunk],
        )
      }
      counts[table] = rows.length
    }
    for (const table of ['mkt.news', 'mkt.corporate_actions']) {
      await dst.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT max(id) FROM ${table}))
         WHERE pg_get_serial_sequence('${table}', 'id') IS NOT NULL
           AND EXISTS (SELECT 1 FROM ${table})`,
      )
    }
    await dst.query('COMMIT')
    await dst.query('ANALYZE')
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    console.log(
      `e2e-seed: ${name} ← ${symbols.length} symbols, ${total} rows since ${since} in ${Date.now() - started} ms`,
    )
    return { symbols, rows: counts }
  } catch (error) {
    await dst.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    await src.end()
    await dst.end()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name] = process.argv.slice(2)
  if (!name) {
    console.error('usage: node scripts/e2e-seed-market.mjs <target-db-name>')
    process.exit(2)
  }
  await seedMarket(name)
}
