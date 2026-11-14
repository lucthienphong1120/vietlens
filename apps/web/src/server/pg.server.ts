import pg from 'pg'

let pool: pg.Pool | undefined

// Lazy singleton: importing this module never connects, and a missing URL fails with a clear message.
export function getPool() {
  if (!pool) {
    const connectionString = process.env.WEB_DATABASE_URL
    if (!connectionString) throw new Error('WEB_DATABASE_URL is not set (see infra/.env.example).')
    pool = new pg.Pool({ connectionString })
    // An idle client dying (Postgres restart) is emitted here; unhandled it would crash the process.
    pool.on('error', (error) => console.error('pg pool idle client error', error))
  }
  return pool
}

/**
 * Runs `fn` in a transaction holding a per-owner advisory lock, so count-then-insert limits
 * (alerts.max, agents.max) cannot be raced by parallel requests.
 */
export async function withOwnerLock<T>(owner: string, fn: (c: pg.PoolClient) => Promise<T>) {
  const client = await getPool().connect()
  let broken: Error | undefined
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [owner])
    const out = await fn(client)
    await client.query('COMMIT')
    return out
  } catch (error) {
    await client.query('ROLLBACK').catch((e: unknown) => {
      broken = e instanceof Error ? e : new Error(String(e))
    })
    throw error
  } finally {
    client.release(broken)
  }
}
