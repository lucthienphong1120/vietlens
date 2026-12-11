import { createHmac } from 'node:crypto'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from './auth.server'
import { isAdmin } from './admins'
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
  let userJwt: string | undefined
  if (user) {
    try {
      userJwt = (await getAuth().api.getToken({ headers: getRequestHeaders() })).token
    } catch (e) {
      console.error('could not issue the gateway user token', e)
      throw new Error('could not issue the gateway user token')
    }
  }
  return { tier: TIER, user, admin, ...(userJwt && { userJwt }) }
}

// VietLens is free and open source: every session, guest included, is Max.
const TIER: Tier = 'max'

/** The session's tier for the UI (no Gateway token minted). Same as currentTier(). */
export async function sessionTier(): Promise<Tier> {
  return TIER
}
