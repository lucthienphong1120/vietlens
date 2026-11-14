import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { createTestDb, dropTestDb } from './test-db.mjs'

const migrations = new URL('../../../db/migrations/', import.meta.url)
const files = readdirSync(migrations).filter((f) => f.endsWith('.sql'))
const made: string[] = []

async function fresh(prefix: string) {
  const db = await createTestDb(prefix)
  made.push(db.name)
  return db
}

afterAll(async () => {
  for (const name of made) await dropTestDb(name).catch(() => undefined)
})

describe('per-run test database', () => {
  it('applies every db/migrations file to a fresh database', async () => {
    const log = vi.spyOn(console, 'log')
    const db = await fresh('t1')
    const lines = log.mock.calls.map((c) => c.join(' '))
    log.mockRestore()
    expect(files.length).toBeGreaterThan(0)
    expect(lines).toContain(`test-db: ${db.name} ← ${files.length} migrations`)
    expect(db.name).toMatch(/^hm_t1_/)

    const client = new pg.Client({ connectionString: db.url })
    await client.connect()
    try {
      const r = await client.query("select to_regclass('mkt.symbols') as t")
      expect(r.rows[0].t).toBe('mkt.symbols')
    } finally {
      await client.end()
    }
  })

  it('drops the database again and rethrows when a migration fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hm-bad-migrations-'))
    writeFileSync(join(dir, '0001_bad.sql'), 'select definitely_not_a_column from nowhere;')
    const name = `hm_bad_${process.pid}_${Date.now().toString(36)}`
    made.push(name)
    await expect(createTestDb('bad', name, pathToFileURL(`${dir}/`))).rejects.toThrow(/nowhere/)
    const admin = new pg.Client({
      connectionString: (await fresh('t1badcheck')).url.replace(/\/[^/?]+(\?|$)/, '/postgres$1'),
    })
    await admin.connect()
    try {
      const r = await admin.query('select 1 from pg_database where datname = $1', [name])
      expect(r.rowCount).toBe(0)
    } finally {
      await admin.end()
    }
  })

  it('drops the database on dropTestDb', async () => {
    const db = await createTestDb('t1drop')
    await dropTestDb(db.name)
    const admin = new pg.Client({
      connectionString: db.url.replace(/\/[^/?]+(\?|$)/, '/postgres$1'),
    })
    await admin.connect()
    try {
      const r = await admin.query('select 1 from pg_database where datname = $1', [db.name])
      expect(r.rowCount).toBe(0)
    } finally {
      await admin.end()
    }
  })

  it('hm_web can write app auth tables, reads but cannot write mkt (0004), and deleting a user removes its sessions and workspace', async () => {
    const db = await fresh('t2')
    const client = new pg.Client({ connectionString: db.url })
    await client.connect()
    const q = (sql: string, args: unknown[] = []) => client.query(sql, args)
    try {
      await q('SET ROLE hm_web')
      for (const id of ['u1', 'u2']) {
        await q(
          `insert into app.users (id, name, email, email_verified, created_at, updated_at)
           values ($1, $1, $1 || '@test.local', true, now(), now())`,
          [id],
        )
        await q(
          `insert into app.sessions (id, user_id, token, expires_at, created_at, updated_at)
           values ('s_' || $1, $1, 'tok_' || $1, now() + interval '1 day', now(), now())`,
          [id],
        )
        await q(
          `insert into app.accounts (id, user_id, account_id, provider_id, password, created_at, updated_at)
           values ('a_' || $1, $1, $1, 'credential', 'x', now(), now())`,
          [id],
        )
        await q(
          `insert into app.workspaces (owner_id, revision, data) values ($1, 0, '{}'::jsonb)`,
          [id],
        )
      }
      await q(
        `insert into app.verifications (id, identifier, value, expires_at, created_at, updated_at)
         values ('v1', 'u1@test.local', 'tok', now() + interval '1 hour', now(), now())`,
      )
      await q(
        `insert into app.jwks (id, public_key, private_key, created_at) values ('k1', 'pub', 'priv', now())`,
      )
      await expect(q('select count(*) from app.subscriptions')).resolves.toBeDefined()
      await expect(q('select 1 from mkt.symbols limit 1')).resolves.toBeTruthy()
      await expect(q("delete from mkt.symbols where symbol = 'ZZZ'")).rejects.toThrow(
        /permission denied/,
      )

      await q(`delete from app.users where id = 'u1'`)
      const count = async (t: string, col: string, id: string) =>
        Number((await q(`select count(*) as n from app.${t} where ${col} = $1`, [id])).rows[0].n)
      expect(await count('sessions', 'user_id', 'u1')).toBe(0)
      expect(await count('accounts', 'user_id', 'u1')).toBe(0)
      expect(await count('workspaces', 'owner_id', 'u1')).toBe(0)
      expect(await count('sessions', 'user_id', 'u2')).toBe(1)
      expect(await count('workspaces', 'owner_id', 'u2')).toBe(1)
    } finally {
      await client.end()
    }
  })
  it('app.users has role, banned (default false), ban_reason and ban_expires, and app.sessions has impersonated_by', async () => {
    const db = await fresh('t2admin')
    const client = new pg.Client({ connectionString: db.url })
    await client.connect()
    try {
      // a row written the way the pre-admin schema allowed: none of the admin columns given
      await client.query(
        `insert into app.users (id, name, email, email_verified, created_at, updated_at)
         values ('adm1', 'adm1', 'adm1@test.local', true, now(), now())`,
      )
      const row = (await client.query(`select * from app.users where id = 'adm1'`)).rows[0]
      expect(row.banned).toBe(false)
      expect(row.role).toBeNull()
      expect(row.ban_reason).toBeNull()
      expect(row.ban_expires).toBeNull()

      const cols = async (table: string) =>
        Object.fromEntries(
          (
            await client.query(
              `select column_name, data_type from information_schema.columns
               where table_schema = 'app' and table_name = $1`,
              [table],
            )
          ).rows.map((r) => [r.column_name, r.data_type]),
        )
      const users = await cols('users')
      expect(users.role).toBe('text')
      expect(users.banned).toBe('boolean')
      expect(users.ban_reason).toBe('text')
      expect(users.ban_expires).toBe('timestamp with time zone')
      expect((await cols('sessions')).impersonated_by).toBe('text')
    } finally {
      await client.end()
    }
  })
})
