import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pg from 'pg'

const state = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('@tanstack/react-start/server', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getRequestHeaders: () => state.headers,
}))
vi.mock('./mail.server', () => ({ sendMail: vi.fn(async () => undefined) }))

import { getAuth } from './auth.server'
import { adminUsers } from './admin.server'

const ORIGIN = 'http://localhost:3000'
const PASSWORD = 'correct-horse-9'
const pool = new pg.Pool({ connectionString: process.env.WEB_DATABASE_URL })
afterAll(() => pool.end())
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
beforeEach(() => {
  state.headers = new Headers()
})

let seq = 0
const tag = `adm${Date.now().toString(36)}`
const ip = () => `10.77.${(seq >> 8) & 255}.${seq++ & 255}`

/** Sign a verified user up through the real handler and return headers carrying its session cookie. */
async function signedInHeaders(email: string) {
  const post = (path: string, body: unknown) =>
    getAuth().handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': ip() },
        body: JSON.stringify(body),
      }),
    )
  expect(
    (await post('/sign-up/email', { name: 'Admin Test', email, password: PASSWORD })).status,
  ).toBe(200)
  await pool.query('update app.users set email_verified = true where email = $1', [email])
  const res = await post('/sign-in/email', { email, password: PASSWORD })
  expect(res.status).toBe(200)
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  return new Headers({ cookie })
}

async function seedUsers(n: number) {
  // user i is i seconds newer than user i-1, so the newest has the highest number
  for (let i = 1; i <= n; i++) {
    const nn = String(i).padStart(2, '0')
    await pool.query(
      `insert into app.users (id, name, email, email_verified, created_at, updated_at)
       values ($1, $2, $3, true, now() + ($4 || ' seconds')::interval, now())`,
      [`${tag}-u${nn}`, `Seed ${nn}`, `${tag}-u${nn}@test.local`, String(i)],
    )
  }
}

describe('adminUsers', () => {
  it('returns null for a guest and a non-admin', async () => {
    const plain = `${tag}-plain@test.local`
    const headers = await signedInHeaders(plain)
    vi.stubEnv('HM_ADMIN_EMAILS', `${tag}-someone-else@test.local`)

    state.headers = new Headers()
    expect(await adminUsers({ q: undefined, page: 1 })).toBeNull()
    state.headers = headers
    expect(await adminUsers({ q: undefined, page: 1 })).toBeNull()
  })

  it('for an admin returns 20 users per page newest first, filters by email substring, and reports total and pages', async () => {
    await seedUsers(25)
    const adminEmail = `${tag}-boss@test.local`
    vi.stubEnv('HM_ADMIN_EMAILS', adminEmail)
    state.headers = await signedInHeaders(adminEmail)

    const nn = (i: number) => String(i).padStart(2, '0')
    const p1 = await adminUsers({ q: `${tag}-u`, page: 1 })
    expect(p1).not.toBeNull()
    expect(p1!.total).toBe(25)
    expect(p1!.pages).toBe(2)
    expect(p1!.page).toBe(1)
    expect(p1!.users.map((u) => u.email)).toEqual(
      Array.from({ length: 20 }, (_, k) => `${tag}-u${nn(25 - k)}@test.local`),
    )
    expect(Object.keys(p1!.users[0]).sort()).toEqual([
      'banned',
      'createdAt',
      'email',
      'emailVerified',
      'id',
      'name',
      'protected',
      'role',
    ])
    expect(p1!.users[0]).toMatchObject({ name: 'Seed 25', emailVerified: true, banned: false })

    const p2 = await adminUsers({ q: `${tag}-u`, page: 2 })
    expect(p2!.page).toBe(2)
    expect(p2!.users.map((u) => u.email)).toEqual(
      Array.from({ length: 5 }, (_, k) => `${tag}-u${nn(5 - k)}@test.local`),
    )

    const one = await adminUsers({ q: `${tag}-u07`, page: 1 })
    expect(one!.total).toBe(1)
    expect(one!.pages).toBe(1)
    expect(one!.users.map((u) => u.email)).toEqual([`${tag}-u07@test.local`])

    const none = await adminUsers({ q: `${tag}-nobody-matches`, page: 1 })
    expect(none!.total).toBe(0)
    expect(none!.users).toEqual([])

    // without a search the admin themself is in the list
    const all = await adminUsers({ q: undefined, page: 1 })
    expect(all!.total).toBeGreaterThanOrEqual(26)
    expect(all!.pages).toBe(Math.ceil(all!.total / 20))
  })

  it('flags protected by live HM_ADMIN_EMAILS membership, not by the stored role', async () => {
    const me = `${tag}-prot-me@test.local`
    const listed = `${tag}-prot-listed@test.local`
    const demoted = `${tag}-prot-demoted@test.local`
    vi.stubEnv('HM_ADMIN_EMAILS', `${me},${listed}`)
    state.headers = await signedInHeaders(me)
    for (const [id, email, role] of [
      ['prot-listed', listed, 'user'],
      ['prot-demoted', demoted, 'admin'],
    ])
      await pool.query(
        `insert into app.users (id, name, email, email_verified, role, created_at, updated_at)
         values ($1, $1, $2, true, $3, now(), now())`,
        [`${tag}-${id}`, email, role],
      )
    const res = await adminUsers({ q: `${tag}-prot-`, page: 1 })
    const by = Object.fromEntries(res!.users.map((u) => [u.email, u.protected]))
    expect(by).toEqual({ [me]: true, [listed]: true, [demoted]: false })
  })

  it('a DB error becomes the generic message and is logged, and an empty list without a search is treated as an error', async () => {
    const adminEmail = `${tag}-err@test.local`
    vi.stubEnv('HM_ADMIN_EMAILS', adminEmail)
    state.headers = await signedInHeaders(adminEmail)
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const api = getAuth().api as unknown as { listUsers: (...a: unknown[]) => Promise<unknown> }
    const spy = vi.spyOn(api, 'listUsers')

    spy.mockRejectedValueOnce(new Error('connection to pg-host:5432 refused'))
    const failure = await adminUsers({ q: undefined, page: 1 }).catch((e: Error) => e)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe('Không thể tải danh sách người dùng.')
    expect(log).toHaveBeenCalled()

    // list-users swallows DB errors into an empty list; an admin always exists, so that must throw
    spy.mockResolvedValueOnce({ users: [], total: 0, limit: 20, offset: 0 })
    await expect(adminUsers({ q: undefined, page: 1 })).rejects.toThrow(
      'Không thể tải danh sách người dùng.',
    )
  })
})
