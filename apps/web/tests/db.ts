import pg from 'pg'

/**
 * Reads the per-run e2e database (seeded from the dev DB by scripts/e2e-seed-market.mjs), so
 * specs compare the UI with the real slice instead of hard-coded numbers.
 */
export async function query<T extends object>(text: string, params: unknown[] = []): Promise<T[]> {
  const url = process.env.HM_E2E_DB_URL
  if (!url) throw new Error('HM_E2E_DB_URL is not set (playwright.config.ts)')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return (await client.query(text, params)).rows as T[]
  } finally {
    await client.end()
  }
}

/** Symbols the desk lists: listed, with a bar and a score on the latest scored day. */
export const DESK_ROWS = `
  SELECT y.* FROM mkt.symbols y
  JOIN mkt.scores_daily s ON s.symbol = y.symbol
   AND s.d = (SELECT max(d) FROM mkt.scores_daily WHERE verdict IS NOT NULL AND stage IS NOT NULL)
   AND s.verdict IS NOT NULL AND s.stage IS NOT NULL
  WHERE y.status = 'listed' AND EXISTS (SELECT 1 FROM mkt.ohlcv_daily o WHERE o.symbol = y.symbol)`
