// Per-run Postgres databases for vitest and e2e: create, apply db/migrations (goose Up part), drop.
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const migrations = new URL('../../../db/migrations/', import.meta.url)
const adminUrl = () =>
  process.env.HM_TEST_ADMIN_URL ??
  process.env.DATABASE_URL ??
  'postgres://horsemoon:horsemoon@localhost:5432/horsemoon'

const urlFor = (name) => {
  const u = new URL(adminUrl())
  u.pathname = `/${name}`
  return u.toString()
}

async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

// Creates `name` (or hm_<prefix>_<pid>_<rand>) and applies every migration; returns { name, url }.
export async function createTestDb(
  prefix,
  name = `hm_${prefix}_${process.pid}_${randomBytes(3).toString('hex')}`,
  dir = migrations,
) {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  if (files.length === 0) throw new Error('test-db: no db/migrations/*.sql files found')
  const url = urlFor(name)
  await withClient(urlFor('postgres'), async (admin) => {
    // Roles are cluster-wide, so concurrent migrations (several vitest workers) are serialised.
    await admin.query('select pg_advisory_lock(8675309)')
    try {
      await admin.query(`CREATE DATABASE "${name}"`)
      try {
        await withClient(url, async (db) => {
          for (const f of files) {
            const sql = readFileSync(new URL(f, dir), 'utf8')
            await db.query(sql.split('-- +goose Down')[0])
          }
          const r = await db.query("select to_regclass('app.users') as t")
          if (!r.rows[0].t) throw new Error('test-db: app.users missing after migrations')
        })
      } catch (error) {
        // Don't leave a half-migrated database behind.
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
        throw error
      }
    } finally {
      await admin.query('select pg_advisory_unlock(8675309)')
    }
  })
  console.log(`test-db: ${name} ← ${files.length} migrations`)
  return { name, url }
}

export async function dropTestDb(name) {
  await withClient(urlFor('postgres'), (admin) =>
    admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, name] = process.argv.slice(2)
  if (!name || (cmd !== 'up' && cmd !== 'down')) {
    console.error('usage: node scripts/test-db.mjs up|down <name>')
    process.exit(2)
  }
  await (cmd === 'up' ? createTestDb('cli', name) : dropTestDb(name))
}
