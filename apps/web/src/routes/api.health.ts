import { createFileRoute } from '@tanstack/react-router'

/** Liveness/readiness for the deployment platform: the server is up and Postgres answers. */
const handle = async () => {
  try {
    const { getPool } = await import('../server/pg.server')
    await getPool().query('SELECT 1')
    return Response.json({ status: 'ok' })
  } catch {
    return Response.json({ status: 'unavailable' }, { status: 503 })
  }
}

export const Route = createFileRoute('/api/health')({
  server: { handlers: { GET: handle } },
})
