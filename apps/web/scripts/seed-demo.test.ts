import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { verifyPassword } from 'better-auth/crypto'
import pg from 'pg'

const EMAIL = 'seed-demo@test.local'
const STRONG = 'k7Qw-z9Lx_t3Rb-v5Np'
const script = fileURLToPath(new URL('./seed-demo.mjs', import.meta.url))
const pool = new pg.Pool({ connectionString: process.env.WEB_DATABASE_URL })
const clear = () => pool.query('DELETE FROM app.users WHERE email = $1', [EMAIL])
beforeEach(clear)
afterAll(async () => {
  await clear()
  await pool.end()
})

/** Runs the script like the container does (production) with `env` on top. */
const seed = (env: Record<string, string> = {}) =>
  new Promise<{ code: number; out: string }>((resolve) => {
    execFile(
      process.execPath,
      [script],
      {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          DEMO_EMAIL: EMAIL,
          DEMO_PASSWORD: '',
          DEMO_ALLOW_PRODUCTION: '1',
          ...env,
        },
      },
      (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, out: stdout + stderr }),
    )
  })
const account = async () =>
  (
    await pool.query<{ id: string; password: string }>(
      `SELECT u.id, a.password FROM app.users u JOIN app.accounts a ON a.user_id = u.id WHERE u.email = $1`,
      [EMAIL],
    )
  ).rows[0]

describe('seed-demo', () => {
  it('creates nothing in production, or with NODE_ENV unset, without the opt-in', async () => {
    for (const NODE_ENV of ['production', '']) {
      const r = await seed({ NODE_ENV, DEMO_ALLOW_PRODUCTION: '', DEMO_PASSWORD: STRONG })
      expect(r.code).toBe(0)
      expect(r.out).toContain('DEMO_ALLOW_PRODUCTION=1')
    }
    expect(await account()).toBeUndefined()
  }, 30_000)

  it('refuses the documented example and other weak passwords without echoing them', async () => {
    for (const DEMO_PASSWORD of [
      'change-this-demo-password',
      'short-1A',
      'abababababababababab',
      'x7Qw-z9Lx_t3Rb'.padEnd(73, 'kLm29'),
    ]) {
      const r = await seed({ DEMO_PASSWORD })
      expect(r.code, DEMO_PASSWORD).toBe(1)
      expect(r.out).not.toContain(DEMO_PASSWORD)
    }
    expect(await account()).toBeUndefined()
  }, 30_000)

  it('generates a random password once and leaves the account alone on the next start', async () => {
    const first = await seed()
    const password = first.out.match(/shown once\): (\S+)/)![1]
    expect(password.length).toBeGreaterThanOrEqual(24)
    const created = await account()
    expect(await verifyPassword({ hash: created.password, password })).toBe(true)

    const second = await seed()
    expect(second.code).toBe(0)
    expect(second.out).not.toContain('shown once')
    expect(await account()).toEqual(created)
  }, 30_000)

  it('a new password replaces the old one and signs everyone out; the same one keeps sessions', async () => {
    await seed({ DEMO_PASSWORD: STRONG })
    const { id } = await account()
    await pool.query(
      `INSERT INTO app.sessions (id, user_id, token, expires_at, created_at, updated_at)
       VALUES ($1, $2, $1, now() + interval '1 day', now(), now())`,
      [`seed-demo-${id}`, id],
    )
    const sessions = async () =>
      (await pool.query('SELECT 1 FROM app.sessions WHERE user_id = $1', [id])).rowCount

    await seed({ DEMO_PASSWORD: STRONG })
    expect(await sessions()).toBe(1)
    const next = `${STRONG}-2`
    const r = await seed({ DEMO_PASSWORD: next })
    expect(r.out).not.toContain(next)
    expect(await sessions()).toBe(0)
    expect(await verifyPassword({ hash: (await account()).password, password: next })).toBe(true)
  }, 30_000)
})
