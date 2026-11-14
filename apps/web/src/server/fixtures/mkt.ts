/**
 * Test-only helpers that put real-shaped rows into the per-run test database (mkt.* and app.users).
 * Every test file uses its own symbol prefix so files running in parallel never collide.
 */
import pg from 'pg'

export function testPool() {
  return new pg.Pool({ connectionString: process.env.WEB_DATABASE_URL })
}

export async function seedUser(pool: pg.Pool, id: string, email = `${id}@test.local`) {
  await pool.query('DELETE FROM app.users WHERE id=$1', [id])
  await pool.query(
    'INSERT INTO app.users(id,name,email,email_verified,created_at,updated_at) VALUES($1,$2,$3,true,now(),now())',
    [id, id.toUpperCase(), email],
  )
}

export async function seedSector(
  pool: pg.Pool,
  s: { code: string; slug: string; name: string; short?: string },
) {
  await pool.query(
    `INSERT INTO mkt.sectors(code,level,name_vi,slug,short) VALUES($1,2,$2,$3,$4)
     ON CONFLICT (code) DO UPDATE SET name_vi=EXCLUDED.name_vi, slug=EXCLUDED.slug, short=EXCLUDED.short`,
    [s.code, s.name, s.slug, s.short ?? s.name],
  )
}

export async function seedSymbol(
  pool: pg.Pool,
  s: { symbol: string; name?: string; exchange?: string; sector?: string; vn30?: boolean },
) {
  await pool.query(
    `INSERT INTO mkt.symbols(symbol,name,exchange,sector_code,is_vn30) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT (symbol) DO UPDATE SET name=EXCLUDED.name, exchange=EXCLUDED.exchange, sector_code=EXCLUDED.sector_code`,
    [s.symbol, s.name ?? `${s.symbol} Corp`, s.exchange ?? 'HOSE', s.sector ?? null, !!s.vn30],
  )
}

/** Daily closes in đồng, oldest first, on consecutive weekdays ending at `end`. */
export async function seedDaily(
  pool: pg.Pool,
  symbol: string,
  closes: number[],
  end = '2026-11-06',
) {
  const days = weekdaysBack(end, closes.length)
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i]
    await pool.query(
      `INSERT INTO mkt.ohlcv_daily(symbol,d,o,h,l,c,v,source) VALUES($1,$2,$3,$3,$3,$3,$4,'test')
       ON CONFLICT DO NOTHING`,
      [symbol, days[i], c, 1_000_000],
    )
  }
  return days
}

export function weekdaysBack(end: string, n: number) {
  const out: string[] = []
  const d = new Date(`${end}T00:00:00Z`)
  while (out.length < n) {
    const wd = d.getUTCDay()
    if (wd !== 0 && wd !== 6) out.unshift(d.toISOString().slice(0, 10))
    d.setUTCDate(d.getUTCDate() - 1)
  }
  return out
}

export async function seedSnapshot(
  pool: pg.Pool,
  q: { symbol: string; last: number; ref: number; ts: string },
) {
  await pool.query(
    `INSERT INTO mkt.quotes_snapshot(symbol,ts,last,ref,ceil,floor) VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT (symbol) DO UPDATE SET ts=EXCLUDED.ts,last=EXCLUDED.last,ref=EXCLUDED.ref`,
    [q.symbol, q.ts, q.last, q.ref, Math.round(q.ref * 1.07), Math.round(q.ref * 0.93)],
  )
}

export async function seedScore(
  pool: pg.Pool,
  s: {
    symbol: string
    d?: string
    convergence: number
    verdict?: string
    stage?: string
    volX?: number
  },
) {
  await pool.query(
    `INSERT INTO mkt.scores_daily(symbol,d,tech,fund,flow,macro,news,risk,convergence,early_score,verdict,stage,model_version,rs_ratio,rs_momentum,vol_x,pivot_dist)
     VALUES($1,$2,60,55,50,45,40,35,$3,$3,$4,$5,'test',101,99,$6,-2)
     ON CONFLICT DO NOTHING`,
    [
      s.symbol,
      s.d ?? '2026-11-06',
      s.convergence,
      s.verdict ?? 'watch',
      s.stage ?? 'base_early',
      s.volX ?? 1.1,
    ],
  )
}

export async function seedWave(
  pool: pg.Pool,
  w: { code: string; d?: string; phase: 'improving' | 'leading' | 'weakening' | 'lagging' },
) {
  await pool.query(
    `INSERT INTO mkt.sector_waves(sector_code,d,rs_ratio,rs_momentum,phase,score) VALUES($1,$2,100,100,$3,50)
     ON CONFLICT DO NOTHING`,
    [w.code, w.d ?? '2026-11-06', w.phase],
  )
}
