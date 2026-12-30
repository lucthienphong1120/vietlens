/**
 * Free quota "VN30 + 5 mã/ngày" (entitlements.yaml desk.extra_symbols_per_day),
 * counted server-side in app.usage_counters (db/migrations/0004). The Gateway has
 * no access to app.*, so web counts and tells the Gateway which symbols are open.
 */
import { getPool } from '../../server/pg.server'
import { guestOwner } from '../../server/anon.server'
import { sessionUser } from '../../server/session.server'
import { tierAtLeast, type Tier } from '../domain'

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

export const DESK_VIEWS = 'desk_views'
export const FREE_EXTRA_PER_DAY = 5

/** Calendar day in Asia/Ho_Chi_Minh (UTC+7, no DST). */
export function vnDate(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
}

/**
 * Who the quota belongs to: the signed-in user, else a stable key derived from
 * the client IP (rotating cookies no longer resets a guest's quota).
 */
export async function quotaOwner(): Promise<string> {
  const u = await sessionUser()
  if (u) return `u:${u.id}`
  return `a:${guestOwner('desk')}`
}

/** Non-VN30 symbols opened today, oldest first. */
export async function deskUnlocked(owner: string, now = new Date()): Promise<string[]> {
  const r = await getPool().query<{ items: string[] }>(
    'SELECT items FROM app.usage_counters WHERE owner_key = $1 AND metric = $2 AND d = $3',
    [owner, DESK_VIEWS, vnDate(now)],
  )
  return r.rows[0]?.items ?? []
}

/**
 * Spends one view on `symbol` unless it was opened today already or `limit` is
 * reached. One statement under the row lock, so concurrent opens cannot exceed it.
 */
export async function spendView(
  owner: string,
  symbol: string,
  limit: number,
  now = new Date(),
): Promise<{ granted: boolean; used: string[] }> {
  const d = vnDate(now)
  const up = await getPool().query<{ items: string[] }>(
    `INSERT INTO app.usage_counters AS u (owner_key, metric, d, n, items)
     VALUES ($1, $2, $3, 1, ARRAY[$4::text])
     ON CONFLICT (owner_key, metric, d) DO UPDATE
       SET items = u.items || $4::text, n = u.n + 1
       WHERE NOT ($4::text = ANY (u.items)) AND cardinality(u.items) < $5
     RETURNING items`,
    [owner, DESK_VIEWS, d, symbol, limit],
  )
  const used = up.rows[0]?.items ?? (await deskUnlocked(owner, now))
  return { granted: used.includes(symbol), used }
}

/**
 * Scored rows this tier may see in full (desk.full_symbols): everything for Pro and up; for Free
 * VN30 plus the symbols opened today. For readers that bypass the Gateway's desk shaping.
 */
export async function deskVisible<T extends { symbol: string; vn30?: boolean }>(
  rows: T[],
  tier: Tier,
): Promise<T[]> {
  if (tierAtLeast(tier, 'pro')) return rows
  const open = await deskUnlocked(await quotaOwner())
  return rows.filter((r) => r.vn30 || open.includes(r.symbol))
}
