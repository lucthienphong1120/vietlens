// Creates the verified demo account, or sets its password again. Sign-up needs an email
// round-trip, and the preview has no public mail UI, so a deployment can ship one ready-to-use login.
//   DEMO_EMAIL             account to create; empty = do nothing
//   DEMO_PASSWORD          at least 16 characters; empty = random, printed once when the account is created
//   DEMO_ALLOW_PRODUCTION  must be 1 unless NODE_ENV is development or test
// Turning the account off again: docs/18-vps-linux-setup.md §4.
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { hashPassword, verifyPassword } from 'better-auth/crypto'

const url = process.env.WEB_DATABASE_URL
const email = process.env.DEMO_EMAIL?.trim().toLowerCase()
const given = process.env.DEMO_PASSWORD
if (!url || !email) process.exit(0)

if (
  !['development', 'test'].includes(process.env.NODE_ENV ?? '') &&
  process.env.DEMO_ALLOW_PRODUCTION !== '1'
) {
  console.log('demo account skipped: set DEMO_ALLOW_PRODUCTION=1 to allow it in production')
  process.exit(0)
}
// Refuses short, repetitive and placeholder passwords (docs once showed change-this-demo-password).
if (
  given &&
  (given.length < 16 ||
    given.length > 72 ||
    new Set(given).size < 8 ||
    /change|demo|passw|example|vietlens/i.test(given))
) {
  console.error(
    'DEMO_PASSWORD is weak or a placeholder: use 16-72 random characters (openssl rand -base64 24) or leave it empty',
  )
  process.exit(1)
}

const pool = new pg.Pool({ connectionString: url })
try {
  const { rows } = await pool.query(
    `SELECT u.id, a.password FROM app.users u
       LEFT JOIN app.accounts a ON a.user_id = u.id AND a.provider_id = 'credential'
      WHERE u.email = $1`,
    [email],
  )
  const user = rows[0]
  if (!user) {
    const password = given || randomBytes(18).toString('base64url')
    const hash = await hashPassword(password)
    const id = `demo-${crypto.randomUUID()}`
    await pool.query(
      `INSERT INTO app.users (id, name, email, email_verified, role, created_at, updated_at)
       VALUES ($1, 'VietLens Demo', $2, true, 'user', now(), now())`,
      [id, email],
    )
    await pool.query(
      `INSERT INTO app.accounts (id, user_id, account_id, provider_id, password, created_at, updated_at)
       VALUES ($1, $2, $2, 'credential', $3, now(), now())`,
      [`acc-${crypto.randomUUID()}`, id, hash],
    )
    if (!given) console.log(`demo password (shown once): ${password}`)
  } else {
    await pool.query('UPDATE app.users SET email_verified = true WHERE id = $1', [user.id])
    // Runs on every container start: an unchanged password keeps the open sessions.
    const same =
      given &&
      user.password &&
      (await verifyPassword({ hash: user.password, password: given }).catch(() => false))
    if (given && !same) {
      await pool.query(
        `UPDATE app.accounts SET password = $2 WHERE user_id = $1 AND provider_id = 'credential'`,
        [user.id, await hashPassword(given)],
      )
      await pool.query('DELETE FROM app.sessions WHERE user_id = $1', [user.id])
    }
  }
  console.log('demo account ready')
} finally {
  await pool.end()
}
