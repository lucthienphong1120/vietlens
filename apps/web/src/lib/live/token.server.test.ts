import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { mintLiveToken } from './token.server'

const SECRET = 'a-test-secret-that-is-long-enough-0123'
const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())

describe('mintLiveToken', () => {
  it('signs a 60 s hm-ws token that carries only the tier', () => {
    const tok = mintLiveToken({ tier: 'max' }, 1_800_000_000_000, SECRET)
    const [h, p, s] = tok.split('.')
    expect(decode(h)).toEqual({ alg: 'HS256', typ: 'JWT' })
    const body = decode(p)
    expect(body).toMatchObject({
      iss: 'hm-web',
      aud: 'hm-ws',
      sub: '',
      tier: 'max',
      iat: 1_800_000_000,
      exp: 1_800_000_060,
    })
    expect(body.jti).toMatch(/^[0-9a-f-]{36}$/)
    expect(s).toBe(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url'))
  })

  it('refuses a short secret', () => {
    expect(() => mintLiveToken({ tier: 'pro' }, Date.now(), 'short')).toThrow(/HM_WS_SECRET/)
  })
})
