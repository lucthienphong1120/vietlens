import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPublicKey, verify } from 'node:crypto'
import pg from 'pg'

const mail = vi.hoisted(() => ({
  sent: [] as { to: string; subject: string; text: string }[],
}))
vi.mock('./mail.server', () => ({
  sendMail: vi.fn(async (m: { to: string; subject: string; text: string }) => {
    mail.sent.push(m)
  }),
}))

import { createAuth, getAuth } from './auth.server'
import { sendMail } from './mail.server'

const ORIGIN = 'http://localhost:3000'
const PASSWORD = 'correct-horse-9'
const pool = new pg.Pool({ connectionString: process.env.WEB_DATABASE_URL })
afterAll(() => pool.end())

let seq = 0
// Rate limiting is per IP, so every call gets its own address unless a test pins one.
const freshIp = () => `10.${(seq >> 16) & 255}.${(seq >> 8) & 255}.${seq++ & 255}`
const uniq = (p: string) => `${p}-${Date.now().toString(36)}-${seq++}`

class Jar {
  cookies = new Map<string, string>()
  absorb(res: Response) {
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';')
      const i = pair.indexOf('=')
      const [k, v] = [pair.slice(0, i), pair.slice(i + 1)]
      if (!v || /max-age=0/i.test(sc)) this.cookies.delete(k)
      else this.cookies.set(k, v)
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
  }
}

async function call(
  path: string,
  o: {
    method?: string
    body?: unknown
    jar?: Jar
    ip?: string
    auth?: { handler: (r: Request) => Promise<Response> }
  } = {},
) {
  const headers: Record<string, string> = {
    Origin: ORIGIN,
    'content-type': 'application/json',
    'x-forwarded-for': o.ip ?? freshIp(),
  }
  if (o.jar?.cookies.size) headers.cookie = o.jar.header()
  const res = await (o.auth ?? getAuth()).handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
      headers,
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      redirect: 'manual',
    }),
  )
  o.jar?.absorb(res)
  const text = await res.text()
  let json: any = null
  try {
    json = JSON.parse(text)
  } catch {}
  return { res, status: res.status, json, text }
}

const mailTo = (email: string) => mail.sent.filter((m) => m.to === email)
const linkIn = (m: { text: string }) => m.text.match(/https?:\/\/\S+/)![0]

async function signUp(email: string, name = 'Test User') {
  return call('/sign-up/email', {
    body: { name, email, password: PASSWORD, callbackURL: '/dashboard' },
  })
}

async function verifyEmail(email: string) {
  await vi.waitFor(() => expect(mailTo(email).length).toBeGreaterThan(0))
  const url = new URL(linkIn(mailTo(email).at(-1)!))
  return call(`${url.pathname.replace('/api/auth', '')}${url.search}`)
}

async function verifiedUser(prefix: string) {
  const email = `${uniq(prefix)}@test.local`
  expect((await signUp(email)).status).toBe(200)
  const v = await verifyEmail(email)
  expect(v.status).toBeLessThan(400)
  // The link was opened without a cookie jar, so autoSignInAfterVerification left a session
  // nobody holds; drop it so tests count only the sessions they open.
  await pool.query(
    'delete from app.sessions where user_id = (select id from app.users where email = $1)',
    [email],
  )
  return email
}

async function signIn(email: string, password = PASSWORD, jar = new Jar(), ip?: string) {
  const r = await call('/sign-in/email', { body: { email, password }, jar, ip })
  return { ...r, jar }
}

const b64 = (s: string) => Buffer.from(s, 'base64url')
const userRow = async (email: string) =>
  (await pool.query('select * from app.users where email = $1', [email])).rows[0]

beforeEach(() => {
  mail.sent.length = 0
})
afterEach(() => vi.unstubAllEnvs())

describe('email sign-up and verification', () => {
  it('sign-up writes app.users and mails a verification link; sign-in is refused like a wrong password until the link is opened, then succeeds', async () => {
    const email = `${uniq('signup')}@test.local`
    const up = await signUp(email, 'Nguyễn Văn A')
    expect(up.status).toBe(200)

    const row = await userRow(email)
    expect(row.name).toBe('Nguyễn Văn A')
    expect(row.email_verified).toBe(false)
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(1))
    expect(linkIn(mailTo(email)[0])).toContain('/api/auth/verify-email?token=')

    const refused = await signIn(email)
    expect(refused.status).toBe(401)
    expect(refused.json.code).toBe('INVALID_EMAIL_OR_PASSWORD')
    expect(refused.jar.cookies.size).toBe(0)
    // the refusal re-sends a fresh link
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(2))

    const verified = await verifyEmail(email)
    expect(verified.status).toBeLessThan(400)
    expect((await userRow(email)).email_verified).toBe(true)

    const ok = await signIn(email)
    expect(ok.status).toBe(200)
    expect(ok.json.user.email).toBe(email)
    const session = await call('/get-session', { jar: ok.jar })
    expect(session.json.user.email).toBe(email)
  })

  it('rejects a duplicate email and a too-short password', async () => {
    const email = await verifiedUser('dup')
    const mailsBefore = mailTo(email).length
    // requireEmailVerification makes better-auth answer a duplicate sign-up like a new one
    // (no enumeration): 200, no second row, no mail to the existing owner.
    const again = await signUp(email)
    expect(again.status).toBe(200)
    expect(again.json?.code).toBeUndefined()
    const rows = await pool.query('select 1 from app.users where email = $1', [email])
    expect(rows.rowCount).toBe(1)
    expect(mailTo(email)).toHaveLength(mailsBefore)
    expect((await signIn(email)).status).toBe(200)

    const short = await call('/sign-up/email', {
      body: { name: 'X', email: `${uniq('short')}@test.local`, password: 'short' },
    })
    expect(short.status).toBe(400)
    expect(short.json.code).toBe('PASSWORD_TOO_SHORT')
  })

  it('answers sign-up, sign-in, reset and resend the same for a verified, an unverified and an unknown email', async () => {
    const verified = await verifiedUser('enum')
    const unverified = `${uniq('enum')}@test.local`
    await signUp(unverified)
    const wrong = 'not-the-password'
    // Raw body with only the per-request values masked, so key order and nulls count too.
    const shape = ({ res, text }: Awaited<ReturnType<typeof call>>, email: string) => ({
      status: res.status,
      headers: [...res.headers].filter(([k]) => k !== 'date'),
      body: text
        .replaceAll(email, '<email>')
        .replace(/"id":"\w{32}"/, '"id":"<id>"')
        .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<ts>'),
    })
    const requests: [string, (email: string) => ReturnType<typeof call>][] = [
      ['sign-up', (email) => signUp(email)],
      ...['name', 'image'].map((field): [string, (email: string) => ReturnType<typeof call>] => [
        `sign-up, NUL in ${field}`,
        (email) =>
          call('/sign-up/email', {
            body: { email, password: PASSWORD, name: 'T', [field]: 'a\0b' },
          }),
      ]),
      ['sign-in', (email) => call('/sign-in/email', { body: { email, password: wrong } })],
      ['reset', (email) => call('/request-password-reset', { body: { email } })],
      ['resend', (email) => call('/send-verification-email', { body: { email } })],
      ['change-email', (newEmail) => call('/change-email', { body: { newEmail } })],
    ]
    for (const [name, send] of requests) {
      const unknown = `${uniq('enum-new')}@test.local`
      const expected = shape(await send(unknown), unknown)
      expect(expected.body, name).not.toBe('')
      for (const email of [verified, unverified])
        expect(shape(await send(email), email), `${name} ${email}`).toEqual(expected)
    }
  })

  it('signing up and then signing in with that password answers the same for a registered and a new email', async () => {
    const registered = await verifiedUser('probe')
    const fresh = `${uniq('probe-new')}@test.local`
    const guess = 'the-probers-own-password'
    const probe = async (email: string) => {
      await call('/sign-up/email', { body: { name: 'P', email, password: guess } })
      const { res, text, jar } = await signIn(email, guess)
      return {
        status: res.status,
        statusText: res.statusText,
        headers: [...res.headers].filter(([k]) => k !== 'date'),
        text,
        cookies: jar.cookies.size,
      }
    }
    const got = await probe(fresh)
    expect(got.status).toBe(401)
    expect(got).toEqual(await probe(registered))
  })

  it('change-email is off, so a signed-in user cannot probe addresses with it', async () => {
    const taken = await verifiedUser('taken')
    const { jar } = await signIn(await verifiedUser('prober'))
    for (const newEmail of [taken, `${uniq('free')}@test.local`]) {
      const r = await call('/change-email', { jar, body: { newEmail } })
      expect(r.status).toBe(400)
      expect(r.json.code).toBe('CHANGE_EMAIL_DISABLED')
    }
  })

  it('rejects a wrong password with a generic error and an invalid verification token', async () => {
    const email = await verifiedUser('wrongpw')
    const bad = await signIn(email, 'not-the-password')
    expect(bad.status).toBe(401)
    expect(bad.json.code).toBe('INVALID_EMAIL_OR_PASSWORD')
    const token = await call('/verify-email?token=garbage')
    expect(token.status === 302 ? token.res.headers.get('location') : token.json.code).toMatch(
      /INVALID_TOKEN|error=/i,
    )
  })
})

describe('gateway JWT', () => {
  it('issues an EdDSA JWT (kid present) whose payload has only sub, iss, aud=hm-gateway, iat, exp ≤ 60 s, verifiable with /api/auth/jwks', async () => {
    const email = await verifiedUser('jwt')
    const { jar } = await signIn(email)
    const t = await call('/token', { jar })
    expect(t.status).toBe(200)
    const [h, p, s] = (t.json.token as string).split('.')
    const header = JSON.parse(b64(h).toString())
    const payload = JSON.parse(b64(p).toString())
    expect(header.alg).toBe('EdDSA')
    expect(header.kid).toBeTruthy()

    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'sub'])
    expect(payload.aud).toBe('hm-gateway')
    expect(payload.iss).toBe(ORIGIN)
    expect(payload.sub).toBe((await userRow(email)).id)
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(60)
    expect(payload.exp * 1000).toBeGreaterThan(Date.now())

    const jwks = await call('/jwks')
    const jwk = jwks.json.keys.find((k: { kid: string }) => k.kid === header.kid)
    expect(jwk).toMatchObject({ kty: 'OKP', crv: 'Ed25519' })
    const key = createPublicKey({ key: jwk, format: 'jwk' })
    expect(verify(null, Buffer.from(`${h}.${p}`), key, b64(s))).toBe(true)
    const forged = Buffer.from(JSON.stringify({ ...payload, sub: 'someone-else' })).toString(
      'base64url',
    )
    expect(verify(null, Buffer.from(`${h}.${forged}`), key, b64(s))).toBe(false)
  })

  it('refuses a token to a caller without a session', async () => {
    const t = await call('/token')
    expect(t.status).toBeGreaterThanOrEqual(400)
    expect(t.json?.token).toBeUndefined()
  })
})

describe('rate limit', () => {
  it('a fourth email sign-in from one X-Forwarded-For within 10 s gets 429; another IP is unaffected', async () => {
    const ip = freshIp()
    const attempt = (addr: string) =>
      call('/sign-in/email', {
        body: { email: 'nobody@test.local', password: PASSWORD },
        ip: addr,
      })
    for (let i = 0; i < 3; i++) expect((await attempt(ip)).status).toBe(401)
    expect((await attempt(ip)).status).toBe(429)
    expect((await attempt(freshIp())).status).toBe(401)
  })
})

describe('mail configuration and content', () => {
  it('createAuth refuses the placeholder secret from infra/.env.example', () => {
    const placeholder = 'change-me-change-me-change-me-change-me'
    expect(() => createAuth({ ...process.env, BETTER_AUTH_SECRET: placeholder })).toThrow(
      /BETTER_AUTH_SECRET/,
    )
  })

  it('createAuth fails at startup when SMTP_URL is missing', () => {
    expect(() => createAuth({ ...process.env, SMTP_URL: '' })).toThrow(/SMTP_URL/)
    expect(() => createAuth({ ...process.env, SMTP_URL: undefined })).toThrow(/SMTP_URL/)
  })

  it('a failed background mail is logged with its kind and recipient', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(sendMail).mockRejectedValueOnce(new Error('smtp down'))
    const email = `${uniq('mailfail')}@test.local`
    expect((await signUp(email)).status).toBe(200)
    await vi.waitFor(() => expect(log).toHaveBeenCalled())
    const args = log.mock.calls[0].map((a) => (a instanceof Error ? a.message : String(a)))
    expect(args.join(' ')).toContain('verification')
    expect(args.join(' ')).toContain(email)
    log.mockRestore()
  })

  it('verification and reset mails never include the user-chosen name', async () => {
    const email = `${uniq('nameless')}@test.local`
    const evil = 'Evil Brand Win A Prize'
    expect((await signUp(email, evil)).status).toBe(200)
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(1))
    expect(mailTo(email)[0].text).not.toContain(evil)
    expect(mailTo(email)[0].text.startsWith('Chào bạn,')).toBe(true)
    await verifyEmail(email)
    mail.sent.length = 0
    await call('/request-password-reset', { body: { email, redirectTo: '/reset-password' } })
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(1))
    expect(mailTo(email)[0].text).not.toContain(evil)
    expect(mailTo(email)[0].text.startsWith('Chào bạn,')).toBe(true)
  })
})

describe('password reset', () => {
  it('mails a link, the new password signs in, the old one fails, and other sessions are revoked', async () => {
    const email = await verifiedUser('reset')
    const other = (await signIn(email)).jar
    expect((await call('/get-session', { jar: other })).json?.user?.email).toBe(email)
    mail.sent.length = 0

    const req = await call('/request-password-reset', {
      body: { email, redirectTo: '/reset-password' },
    })
    expect(req.status).toBe(200)
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(1))
    const url = new URL(linkIn(mailTo(email)[0]))
    const token = url.pathname.split('/').pop()!

    const next = 'brand-new-pass-1'
    const done = await call('/reset-password', { body: { newPassword: next, token } })
    expect(done.status).toBe(200)

    expect((await signIn(email, PASSWORD)).status).toBe(401)
    expect((await signIn(email, next)).status).toBe(200)
    expect((await call('/get-session', { jar: other })).json).toBeNull()

    const reused = await call('/reset-password', {
      body: { newPassword: 'another-pass-22', token },
    })
    expect(reused.status).toBe(400)
    expect(reused.json.code).toBe('INVALID_TOKEN')
  })

  it('reset for an unknown email returns the same response and sends no mail', async () => {
    const known = await verifiedUser('known')
    const unknown = `${uniq('ghost')}@test.local`
    mail.sent.length = 0

    const a = await call('/request-password-reset', { body: { email: unknown } })
    const b = await call('/request-password-reset', { body: { email: known } })
    expect(a.status).toBe(b.status)
    expect(a.json).toEqual(b.json)
    // mail is sent in the background: once the known user's mail has landed, the unknown one would have too
    await vi.waitFor(() => expect(mailTo(known)).toHaveLength(1))
    expect(mailTo(unknown)).toHaveLength(0)
  })

  it('rejects a reset with a bogus token', async () => {
    const r = await call('/reset-password', {
      body: { newPassword: 'whatever-pass-3', token: 'nope' },
    })
    expect(r.status).toBe(400)
    expect(r.json.code).toBe('INVALID_TOKEN')
  })
})

describe('account management', () => {
  it('change-password with revokeOtherSessions leaves only the current session', async () => {
    const email = await verifiedUser('chpw')
    const a = (await signIn(email)).jar
    const b = (await signIn(email)).jar
    expect((await call('/list-sessions', { jar: a })).json).toHaveLength(2)

    const next = 'changed-pass-77'
    const r = await call('/change-password', {
      jar: a,
      body: { currentPassword: PASSWORD, newPassword: next, revokeOtherSessions: true },
    })
    expect(r.status).toBe(200)

    expect((await call('/get-session', { jar: b })).json).toBeNull()
    const left = await call('/list-sessions', { jar: a })
    expect(left.status).toBe(200)
    expect(left.json).toHaveLength(1)
    expect((await signIn(email, PASSWORD)).status).toBe(401)
    expect((await signIn(email, next)).status).toBe(200)
  })

  it('change-password rejects a wrong current password and keeps sessions', async () => {
    const email = await verifiedUser('chpwbad')
    const a = (await signIn(email)).jar
    const b = (await signIn(email)).jar
    const r = await call('/change-password', {
      jar: a,
      body: {
        currentPassword: 'wrong-pass-123',
        newPassword: 'changed-pass-77',
        revokeOtherSessions: true,
      },
    })
    expect(r.status).toBe(400)
    expect(r.json.code).toBe('INVALID_PASSWORD')
    expect((await call('/get-session', { jar: b })).json?.user?.email).toBe(email)
  })

  it('revoke-other-sessions keeps the caller signed in', async () => {
    const email = await verifiedUser('revoke')
    const a = (await signIn(email)).jar
    const b = (await signIn(email)).jar
    expect((await call('/revoke-other-sessions', { jar: a, body: {} })).status).toBe(200)
    expect((await call('/get-session', { jar: a })).json?.user?.email).toBe(email)
    expect((await call('/get-session', { jar: b })).json).toBeNull()
  })

  it('delete-user with the right password removes the user and its workspace but not other accounts; a wrong password keeps everything', async () => {
    const email = await verifiedUser('del')
    const bystander = await verifiedUser('bystander')
    const me = await userRow(email)
    const them = await userRow(bystander)
    for (const id of [me.id, them.id])
      await pool.query(
        `insert into app.workspaces (owner_id, revision, data) values ($1, 0, '{}'::jsonb)`,
        [id],
      )
    const { jar } = await signIn(email)

    const wrong = await call('/delete-user', { jar, body: { password: 'wrong-pass-123' } })
    expect(wrong.status).toBe(400)
    expect(await userRow(email)).toBeTruthy()
    const ws = (id: string) =>
      pool.query('select 1 from app.workspaces where owner_id = $1', [id]).then((r) => r.rowCount)
    expect(await ws(me.id)).toBe(1)

    const ok = await call('/delete-user', { jar, body: { password: PASSWORD } })
    expect(ok.status).toBe(200)
    expect(await userRow(email)).toBeUndefined()
    expect(await ws(me.id)).toBe(0)
    const sessions = await pool.query('select 1 from app.sessions where user_id = $1', [me.id])
    expect(sessions.rowCount).toBe(0)
    expect(await userRow(bystander)).toBeTruthy()
    expect(await ws(them.id)).toBe(1)
    expect((await signIn(email)).status).toBe(401)
  })
})

// ---- Amendment 1: admin plugin, HM_ADMIN_EMAILS gate, ban ----

type AuthLike = { handler: (r: Request) => Promise<Response> }

/** Sign up, open the verification link keeping the cookies (auto sign-in), return jar + email. */
async function signUpVerified(prefix: string, auth?: AuthLike) {
  const email = `${uniq(prefix)}@test.local`
  expect(
    (
      await call('/sign-up/email', {
        auth,
        body: { name: 'Test', email, password: PASSWORD, callbackURL: '/dashboard' },
      })
    ).status,
  ).toBe(200)
  await vi.waitFor(() => expect(mailTo(email).length).toBeGreaterThan(0))
  const url = new URL(linkIn(mailTo(email).at(-1)!))
  const jar = new Jar()
  const v = await call(`${url.pathname.replace('/api/auth', '')}${url.search}`, { jar, auth })
  expect(v.status).toBeLessThan(400)
  return { email, jar }
}

const roleOf = async (email: string) => (await userRow(email)).role
const idOf = async (email: string) => (await userRow(email)).id

/** A verified user signed in while `listed` is in HM_ADMIN_EMAILS. */
async function signedIn(prefix: string, listed: string[] = []) {
  const email = await verifiedUser(prefix)
  vi.stubEnv('HM_ADMIN_EMAILS', [email, ...listed].join(','))
  const { jar } = await signIn(email)
  return { email, jar, id: await idOf(email) }
}

describe('banned users (admin plugin)', () => {
  it("a banned user's sign-in is refused with 403 BANNED_USER, and a ban whose ban_expires has passed is lifted on the next sign-in", async () => {
    const email = await verifiedUser('ban')
    await pool.query('update app.users set banned = true where email = $1', [email])
    const refused = await signIn(email)
    expect(refused.status).toBe(403)
    expect(refused.json.code).toBe('BANNED_USER')
    expect(refused.jar.cookies.size).toBe(0)

    await pool.query(
      `update app.users set banned = true, ban_reason = 'spam', ban_expires = now() + interval '1 hour' where email = $1`,
      [email],
    )
    expect((await signIn(email)).json.code).toBe('BANNED_USER')

    await pool.query(
      `update app.users set ban_expires = now() - interval '1 hour' where email = $1`,
      [email],
    )
    const ok = await signIn(email)
    expect(ok.status).toBe(200)
    expect((await userRow(email)).banned).toBe(false)
  })
})

describe('admin role from HM_ADMIN_EMAILS', () => {
  it('an HM_ADMIN_EMAILS address gets role admin only after verification, keeps /admin/list-users only while listed, and is demoted at the next sign-in once removed', async () => {
    const email = `${uniq('admin')}@test.local`
    vi.stubEnv('HM_ADMIN_EMAILS', email)
    expect((await signUp(email)).status).toBe(200)
    expect(await roleOf(email)).toBe('user')
    // listed but unverified: no session can exist yet
    expect((await signIn(email)).status).toBe(401)
    expect(await roleOf(email)).toBe('user')

    await vi.waitFor(() => expect(mailTo(email).length).toBeGreaterThan(0))
    const url = new URL(linkIn(mailTo(email).at(-1)!))
    const jar = new Jar()
    const v = await call(`${url.pathname.replace('/api/auth', '')}${url.search}`, { jar })
    expect(v.status).toBeLessThan(400)
    expect(await roleOf(email)).toBe('admin')

    const list = await call('/admin/list-users?limit=1', { jar })
    expect(list.status).toBe(200)

    vi.stubEnv('HM_ADMIN_EMAILS', '')
    const cut = await call('/admin/list-users?limit=1', { jar })
    expect(cut.status).toBe(403)
    expect(cut.json.code).toBe('NOT_ADMIN')

    expect((await signIn(email)).status).toBe(200)
    expect(await roleOf(email)).toBe('user')
  })

  it('matches HM_ADMIN_EMAILS case-insensitively and ignores blanks around entries', async () => {
    const email = await verifiedUser('adminci')
    vi.stubEnv('HM_ADMIN_EMAILS', ` , ${email.toUpperCase()} ,, `)
    const { jar } = await signIn(email)
    expect(await roleOf(email)).toBe('admin')
    expect((await call('/admin/list-users?limit=1', { jar })).status).toBe(200)
  })

  it('a signed-in non-admin and a guest get 403 NOT_ADMIN from every allowed /admin/* path', async () => {
    const other = `${uniq('other')}@test.local`
    const user = await signedIn('plain', [other])
    vi.stubEnv('HM_ADMIN_EMAILS', other) // user is not listed
    const target = await idOf(await verifiedUser('target'))
    const calls: [string, unknown?][] = [
      [`/admin/list-users?limit=1`],
      [`/admin/list-user-sessions`, { userId: target }],
      [`/admin/ban-user`, { userId: target }],
      [`/admin/unban-user`, { userId: target }],
      [`/admin/remove-user`, { userId: target }],
    ]
    for (const jar of [user.jar, new Jar()]) {
      for (const [path, body] of calls) {
        const r = await call(path, { jar, body })
        expect(r.status, path).toBe(403)
        expect(r.json.code, path).toBe('NOT_ADMIN')
      }
    }
    const row = await pool.query('select banned from app.users where id = $1', [target])
    expect(row.rows[0]).toEqual({ banned: false })
  })

  it("ban-user revokes the target's sessions and its sign-in returns 403 BANNED_USER; unban-user restores sign-in", async () => {
    const admin = await signedIn('banadmin')
    const victim = await verifiedUser('victim')
    const vid = await idOf(victim)
    const session = (await signIn(victim)).jar

    const sessions = await call('/admin/list-user-sessions', {
      jar: admin.jar,
      body: { userId: vid },
    })
    expect(sessions.status).toBe(200)
    expect(sessions.json.sessions.length).toBeGreaterThan(0)

    const ban = await call('/admin/ban-user', { jar: admin.jar, body: { userId: vid } })
    expect(ban.status).toBe(200)
    expect((await call('/get-session', { jar: session })).json).toBeNull()
    const refused = await signIn(victim)
    expect(refused.status).toBe(403)
    expect(refused.json.code).toBe('BANNED_USER')
    expect((await userRow(victim)).banned).toBe(true)

    const unban = await call('/admin/unban-user', { jar: admin.jar, body: { userId: vid } })
    expect(unban.status).toBe(200)
    expect((await signIn(victim)).status).toBe(200)
  })

  it('remove-user by an admin deletes the target; an admin cannot remove or ban themselves', async () => {
    const admin = await signedIn('rmadmin')
    const victim = await verifiedUser('rmvictim')
    const gone = await call('/admin/remove-user', {
      jar: admin.jar,
      body: { userId: await idOf(victim) },
    })
    expect(gone.status).toBe(200)
    expect(await userRow(victim)).toBeUndefined()

    expect(
      (await call('/admin/remove-user', { jar: admin.jar, body: { userId: admin.id } })).status,
    ).toBeGreaterThanOrEqual(400)
    expect(
      (await call('/admin/ban-user', { jar: admin.jar, body: { userId: admin.id } })).status,
    ).toBeGreaterThanOrEqual(400)
    expect(await userRow(admin.email)).toBeTruthy()
  })

  it('even an admin gets 403 for set-role, impersonate-user, create-user, set-user-password and update-user, and cannot ban or remove another listed admin (PROTECTED_ADMIN)', async () => {
    const second = await verifiedUser('admin2')
    const admin = await signedIn('admin1', [second])
    const secondSession = (await signIn(second)).jar
    expect(await roleOf(second)).toBe('admin')
    const victim = await verifiedUser('plainvictim')
    const vid = await idOf(victim)

    const blocked: [string, unknown][] = [
      ['/admin/set-role', { userId: vid, role: 'admin' }],
      ['/admin/impersonate-user', { userId: vid }],
      [
        '/admin/create-user',
        { email: `${uniq('made')}@test.local`, password: PASSWORD, name: 'Made', role: 'admin' },
      ],
      ['/admin/set-user-password', { userId: vid, newPassword: 'hijacked-pass-1' }],
      ['/admin/update-user', { userId: vid, data: { name: 'Renamed' } }],
    ]
    for (const [path, body] of blocked) {
      const r = await call(path, { jar: admin.jar, body })
      expect(r.status, path).toBe(403)
    }
    const after = await userRow(victim)
    expect(after.role).toBe('user')
    expect(after.name).not.toBe('Renamed')
    expect((await signIn(victim, 'hijacked-pass-1')).status).toBe(401)

    for (const path of ['/admin/ban-user', '/admin/remove-user']) {
      const r = await call(path, { jar: admin.jar, body: { userId: await idOf(second) } })
      expect(r.status, path).toBe(403)
      expect(r.json.code, path).toBe('PROTECTED_ADMIN')
    }
    const kept = await userRow(second)
    expect(kept.banned).toBe(false)
    expect((await call('/get-session', { jar: secondSession })).json?.user?.email).toBe(second)
  })
})

describe('Better Auth infra dashboard plugin (BETTER_AUTH_API_KEY)', () => {
  const ids = (a: { options: { plugins?: { id: string }[] } }) =>
    (a.options.plugins ?? []).map((p) => p.id)
  const host = (input: unknown) =>
    new URL(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : (input as Request).url,
    ).hostname

  it('without BETTER_AUTH_API_KEY the dash plugin is not registered: /dash/config is 404, and sign-up makes no fetch to *.better-auth.com', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    try {
      const auth = createAuth({ ...process.env, BETTER_AUTH_API_KEY: '' })
      expect(ids(auth)).toEqual(['jwt', 'admin', 'tanstack-start-cookies'])
      expect(getAuth().options.plugins?.map((p: { id: string }) => p.id)).not.toContain('dash')

      expect((await call('/dash/config', { auth })).status).toBe(404)
      const email = `${uniq('nodash')}@test.local`
      const up = await call('/sign-up/email', {
        auth,
        body: { name: 'N', email, password: PASSWORD },
      })
      expect(up.status).toBe(200)
      await vi.waitFor(() => expect(mailTo(email).length).toBeGreaterThan(0))
      const hosts = spy.mock.calls.map((c) => host(c[0]))
      expect(hosts.filter((h) => h.endsWith('better-auth.com'))).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('with BETTER_AUTH_API_KEY set the dash plugin is registered next to admin and jwt, /dash/list-users without a dashboard JWT is 401, /dash/execute-adapter and /dash/impersonate-user are 403 DISABLED, and the existing sign-up, JWT and admin flows still pass', async () => {
    const real = globalThis.fetch
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (host(input).endsWith('better-auth.com')) {
        throw new Error('blocked in test: no traffic to better-auth.com')
      }
      return real(input as RequestInfo, init)
    })
    try {
      const auth = createAuth({ ...process.env, BETTER_AUTH_API_KEY: 'test-key-not-real' })
      expect(ids(auth)).toEqual(['jwt', 'admin', 'dash', 'tanstack-start-cookies'])

      expect((await call('/dash/list-users', { auth })).status).toBe(401)
      // execute-adapter is a POST endpoint; impersonate-user is a GET with a query token.
      for (const [path, method, body] of [
        ['/dash/execute-adapter', 'POST', { model: 'user', method: 'findMany' }],
        ['/dash/impersonate-user?impersonation_token=x', 'GET', undefined],
      ] as const) {
        const r = await call(path, { auth, method, body })
        expect(r.status, path).toBe(403)
        expect(r.json.code, path).toBe('DISABLED')
      }

      // sign-up, gateway JWT and the admin gate keep working through this instance
      const { email, jar } = await signUpVerified('dashflow', auth)
      const token = await call('/token', { auth, jar })
      expect(token.status).toBe(200)
      expect(token.json.token).toBeTruthy()

      vi.stubEnv('HM_ADMIN_EMAILS', email)
      const again = new Jar()
      expect(
        (await call('/sign-in/email', { auth, jar: again, body: { email, password: PASSWORD } }))
          .status,
      ).toBe(200)
      expect(await roleOf(email)).toBe('admin')
      expect((await call('/admin/list-users?limit=1', { auth, jar: again })).status).toBe(200)
      expect(
        (
          await call('/admin/set-role', {
            auth,
            jar: again,
            body: { userId: await idOf(email), role: 'user' },
          })
        ).status,
      ).toBe(403)
    } finally {
      spy.mockRestore()
    }
  })
})
