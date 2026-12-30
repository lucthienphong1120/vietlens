import { createHmac } from 'node:crypto'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from './auth.server'
import { isAdmin } from './admins'
import { getPool } from './pg.server'
import { sessionUser } from './session.server'
import type { Tier } from '../lib/domain'

const MIN_SECRET_LEN = 32
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url')

export function mintGatewayToken(
  p: { user: string; tier: Tier; admin?: boolean },
  nowMs = Date.now(),
  ttlSeconds = 60,
  secret = process.env.HM_INTERNAL_SECRET ?? '',
): string {
  if (Buffer.byteLength(secret) < MIN_SECRET_LEN)
    throw new Error(`HM_INTERNAL_SECRET must be at least ${MIN_SECRET_LEN} bytes`)
  const iat = Math.floor(nowMs / 1000)
  const header = b64('{"alg":"HS256","typ":"JWT"}')
  const payload = b64(
    JSON.stringify({
      iss: 'hm-web',
      aud: 'hm-gateway',
      sub: p.user,
      tier: p.tier,
      ...(p.admin ? { adm: true } : {}),
      iat,
      exp: iat + ttlSeconds,
    }),
  )
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest()
  return `${header}.${payload}.${b64(sig)}`
}

export async function currentTier(): Promise<{
  tier: Tier
  user: string
  userJwt?: string
  admin: boolean
}> {
  const u = await sessionUser()
  const user = String(u?.id ?? '')
  const admin = !!u && isAdmin({ email: u.email, emailVerified: u.emailVerified, role: u.role })
  const tier = await tierFor(user)
  let userJwt: string | undefined
  if (user) {
    try {
      userJwt = (await getAuth().api.getToken({ headers: getRequestHeaders() })).token
    } catch (e) {
      console.error('could not issue the gateway user token', e)
      throw new Error('could not issue the gateway user token')
    }
  }
  return { tier, user, admin, ...(userJwt && { userJwt }) }
}

const TIERS: readonly Tier[] = ['free', 'pro', 'max']

/**
 * Self-host default; VietLens ships `max` so the open-source install keeps every feature.
 * A value that is set but unknown (a typo) gives `free`, like the Gateway's entitlement.For.
 */
function defaultTier(): Tier {
  const raw = (process.env.HM_DEFAULT_TIER ?? '').trim().toLowerCase() || 'max'
  if ((TIERS as readonly string[]).includes(raw)) return raw as Tier
  console.error(`HM_DEFAULT_TIER must be free, pro or max; using free instead of "${raw}"`)
  return 'free'
}

/** The paid plan on record, or null when billing has not written one. */
async function planTier(user: string): Promise<Tier | null> {
  if (!user || !process.env.WEB_DATABASE_URL) return null
  try {
    const { rows } = await getPool().query<{ plan_code: string }>(
      `SELECT plan_code FROM app.subscriptions
        WHERE owner_id = $1 AND status = 'active'
          AND (period_end IS NULL OR period_end > now())
        ORDER BY period_end DESC NULLS FIRST
        LIMIT 1`,
      [user],
    )
    const plan = rows[0]?.plan_code
    if (plan === 'free' || plan === 'pro' || plan === 'max') return plan
    return plan === 'team' ? 'max' : null
  } catch (e) {
    console.error('could not resolve subscription tier', e)
    return null
  }
}

function tierFor(user: string): Promise<Tier> {
  return planTier(user).then((tier) => tier ?? defaultTier())
}

/** The session's tier for the UI (no Gateway token minted). Same as currentTier(). */
export async function sessionTier(): Promise<Tier> {
  return tierFor(String((await sessionUser())?.id ?? ''))
}
