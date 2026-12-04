// Creates (or resets) the verified demo account. Sign-up needs an email round-trip, and the
// preview has no public mail UI, so the deployment ships one ready-to-use login.
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const url = process.env.WEB_DATABASE_URL
const email = process.env.DEMO_EMAIL
const password = process.env.DEMO_PASSWORD
if (!url || !email || !password) process.exit(0)

const pool = new pg.Pool({ connectionString: url })
try {
  const { rows } = await pool.query('SELECT id FROM app.users WHERE email = $1', [email])
  const hash = await hashPassword(password)
  let id = rows[0]?.id
  if (!id) {
    id = `demo-${crypto.randomUUID()}`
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
  } else {
    await pool.query('UPDATE app.users SET email_verified = true WHERE id = $1', [id])
    await pool.query(
      `UPDATE app.accounts SET password = $2 WHERE user_id = $1 AND provider_id = 'credential'`,
      [id, hash],
    )
  }
  console.log('demo account ready')
} finally {
  await pool.end()
}
