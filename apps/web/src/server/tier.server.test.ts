import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const state = vi.hoisted(() => ({
  user: null as {
    id: string
    email?: string
    emailVerified?: boolean
    role?: string | null
  } | null,
  token: 'jwt.user.token' as string | null,
}))
vi.mock('@tanstack/react-start/server', () => ({
  setCookie: () => undefined,
  deleteCookie: () => undefined,
  getRequestHeaders: () => new Headers({ cookie: 'better-auth.session_token=x' }),
}))
vi.mock('./session.server', () => ({ sessionUser: async () => state.user }))
const getToken = vi.hoisted(() => vi.fn())
vi.mock('./auth.server', () => ({ getAuth: () => ({ api: { getToken } }) }))
const query = vi.hoisted(() => vi.fn())
vi.mock('./pg.server', () => ({ getPool: () => ({ query }) }))

import { currentTier, mintGatewayToken, sessionTier } from './tier.server'

const golden = JSON.parse(
  readFileSync(
    new URL('../../../../packages/contracts/fixtures/auth/internal-token.json', import.meta.url),
    'utf8',
  ),
) as { secret: string; now: number; user: string; tier: 'pro'; ttlSeconds: number; token: string }

beforeEach(() => {
  state.user = null
  state.token = 'jwt.user.token'
  getToken.mockReset()
  getToken.mockImplementation(async () => ({ token: state.token }))
  query.mockReset()
  query.mockResolvedValue({ rows: [] })
  vi.stubEnv('HM_INTERNAL_SECRET', golden.secret)
  vi.stubEnv('WEB_DATABASE_URL', '')
  vi.stubEnv('HM_DEFAULT_TIER', '')
})
afterEach(() => vi.unstubAllEnvs())

describe('tier.server', () => {
  it('mints the shared golden token', () => {
    // `now` is in seconds in the fixture; mintGatewayToken takes Date.now()-style milliseconds.
    const token = mintGatewayToken(
      { user: golden.user, tier: golden.tier },
      golden.now * 1000,
      golden.ttlSeconds,
    )
    expect(token).toBe(golden.token)
  })

  it('rejects a short secret', () => {
    vi.stubEnv('HM_INTERNAL_SECRET', 'x'.repeat(31))
    expect(() => mintGatewayToken({ user: 'u', tier: 'free' })).toThrow()
    vi.stubEnv('HM_INTERNAL_SECRET', '')
    expect(() => mintGatewayToken({ user: 'u', tier: 'free' })).toThrow()
  })

  it('is max for a guest and a signed-in user', async () => {
    state.user = { id: 'u_7' }
    expect(await currentTier()).toMatchObject({ tier: 'max', user: 'u_7', admin: false })
    state.user = null
    expect(await currentTier()).toMatchObject({ tier: 'max', user: '', admin: false })
  })

  it('uses HM_DEFAULT_TIER when there is no active subscription', async () => {
    vi.stubEnv('HM_DEFAULT_TIER', 'free')
    expect(await currentTier()).toMatchObject({ tier: 'free', user: '' })
    expect(await sessionTier()).toBe('free')
  })

  it('an unknown HM_DEFAULT_TIER falls to free, not max', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubEnv('HM_DEFAULT_TIER', 'fre')
    expect(await sessionTier()).toBe('free')
    expect(error).toHaveBeenCalledWith(expect.stringContaining('HM_DEFAULT_TIER'))
    vi.stubEnv('HM_DEFAULT_TIER', ' Pro ')
    expect(await sessionTier()).toBe('pro')
    error.mockRestore()
  })

  it('reads the active subscription for a signed-in user', async () => {
    vi.stubEnv('WEB_DATABASE_URL', 'postgres://test')
    vi.stubEnv('HM_DEFAULT_TIER', 'free')
    state.user = { id: 'u_9' }
    query.mockResolvedValue({ rows: [{ plan_code: 'pro' }] })
    expect(await currentTier()).toMatchObject({ tier: 'pro', user: 'u_9' })
    expect(query).toHaveBeenCalledWith(expect.stringContaining('app.subscriptions'), ['u_9'])
  })

  it('maps a team subscription to max', async () => {
    vi.stubEnv('WEB_DATABASE_URL', 'postgres://test')
    state.user = { id: 'u_team' }
    query.mockResolvedValue({ rows: [{ plan_code: 'team' }] })
    expect(await currentTier()).toMatchObject({ tier: 'max', user: 'u_team' })
  })

  it('currentTier carries the Better Auth JWT for a signed-in user and none for a guest', async () => {
    state.user = { id: 'u_7' }
    expect(await currentTier()).toEqual({
      tier: 'max',
      user: 'u_7',
      admin: false,
      userJwt: 'jwt.user.token',
    })
    expect(getToken).toHaveBeenCalledTimes(1)
    state.user = null
    getToken.mockClear()
    const guest = await currentTier()
    expect(guest.userJwt).toBeUndefined()
    expect(getToken).not.toHaveBeenCalled()
  })

  it('fails with a generic error, not an anonymous fallback, when the JWT cannot be issued', async () => {
    state.user = { id: 'u_7' }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    getToken.mockRejectedValue(new Error('jwks table password=hunter2'))
    const err = await currentTier().then(
      () => null,
      (e: Error) => e,
    )
    expect(err).toBeInstanceOf(Error)
    expect(err!.message).not.toContain('hunter2')
  })

  it('an admin is max too', async () => {
    vi.stubEnv('HM_ADMIN_EMAILS', 'admin@test.local')
    state.user = { id: 'u_admin', email: 'admin@test.local', emailVerified: true, role: 'admin' }
    expect(await currentTier()).toMatchObject({ tier: 'max', user: 'u_admin', admin: true })
  })

  it('mints the adm claim only for an admin', () => {
    const payload = (p: { user: string; tier: 'max'; admin?: boolean }) => {
      const token = mintGatewayToken(p, golden.now * 1000, golden.ttlSeconds)
      return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    }
    expect(payload({ user: 'u_1', tier: 'max', admin: true }).adm).toBe(true)
    expect(payload({ user: 'u_1', tier: 'max' }).adm).toBeUndefined()
  })
})
