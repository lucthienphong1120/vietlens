/**
 * Daily quotas in app.usage_counters (docs/13 D6). One row per (owner, metric, VN date);
 * the increment is a single conditional upsert, so two tabs cannot both take the last unit.
 */
import { getPool } from './pg.server'

/** Today in Asia/Ho_Chi_Minh, yyyy-mm-dd. */
export const vnToday = (now = new Date()) =>
  new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10)

/** Takes one unit; `ok` false (n unchanged) when the limit is already used up. */
export async function take(ownerKey: string, metric: string, limit: number, now = new Date()) {
  const d = vnToday(now)
  const cap = Number.isFinite(limit) ? limit : 2_147_483_647
  const { rows } = await getPool().query<{ n: number }>(
    `INSERT INTO app.usage_counters(owner_key,metric,d,n) VALUES($1,$2,$3,1)
     ON CONFLICT (owner_key,metric,d) DO UPDATE SET n = app.usage_counters.n + 1
       WHERE app.usage_counters.n < $4
     RETURNING n`,
    [ownerKey, metric, d, cap],
  )
  if (rows[0]) return { ok: true, n: rows[0].n }
  return { ok: false, n: await used(ownerKey, metric, now) }
}

export async function used(ownerKey: string, metric: string, now = new Date()) {
  const { rows } = await getPool().query<{ n: number }>(
    'SELECT n FROM app.usage_counters WHERE owner_key=$1 AND metric=$2 AND d=$3',
    [ownerKey, metric, vnToday(now)],
  )
  return rows[0]?.n ?? 0
}
