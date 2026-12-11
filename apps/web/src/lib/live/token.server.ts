import { createHmac, randomUUID } from 'node:crypto'
import type { Tier } from '../domain'

const MIN_SECRET_LEN = 32
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url')

/**
 * Short-lived token for the gateway WS hub: same HS256 scheme as the internal
 * token (server/tier.server.ts) but `aud: hm-ws`, its own secret, a one-time
 * `jti`, 60 s, and no user — the hub needs only the tier.
 */
export function mintLiveToken(
  p: { tier: Tier },
  nowMs = Date.now(),
  secret = process.env.HM_WS_SECRET ?? '',
  ttlSeconds = 60,
): string {
  if (Buffer.byteLength(secret) < MIN_SECRET_LEN)
    throw new Error(`HM_WS_SECRET must be at least ${MIN_SECRET_LEN} bytes`)
  const iat = Math.floor(nowMs / 1000)
  const jti = randomUUID()
  const header = b64('{"alg":"HS256","typ":"JWT"}')
  const payload = b64(
    JSON.stringify({
      iss: 'hm-web',
      aud: 'hm-ws',
      sub: '',
      jti,
      tier: p.tier,
      iat,
      exp: iat + ttlSeconds,
    }),
  )
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest()
  return `${header}.${payload}.${b64(sig)}`
}
