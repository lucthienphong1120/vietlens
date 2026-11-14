/**
 * Free quota "VN30 + 5 mã/ngày" (entitlements.yaml desk.extra_symbols_per_day),
 * counted server-side in app.usage_counters (db/migrations/0004). The Gateway has
 * no access to app.*, so web counts and tells the Gateway which symbols are open.
 */
import { randomBytes } from 'node:crypto'
import { getCookie, setCookie } from '@tanstack/react-start/server'
import { getPool } from '../../server/pg.server'
import { sessionUser } from '../../server/session.server'

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

export const DESK_VIEWS = 'desk_views'
export const FREE_EXTRA_PER_DAY = 5
const ANON_COOKIE = 'hm_anon'
const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/

/** Calendar day in Asia/Ho_Chi_Minh (UTC+7, no DST). */
export function vnDate(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
}

/**
 * Who the quota belongs to: the signed-in user, else a random guest id in an
 * httpOnly cookie (clearing cookies resets a guest's quota — accepted for MVP).
 */
export async function quotaOwner(): Promise<string> {
  const u = await sessionUser()
  if (u) return `u:${u.id}`
  let id = getCookie(ANON_COOKIE)
  if (!id || !TOKEN_RE.test(id)) {
    id = randomBytes(18).toString('base64url')
    setCookie(ANON_COOKIE, id, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 60 * 60 * 24 * 365,
    })
  }
  return `a:${id}`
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
