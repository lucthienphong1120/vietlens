import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

const subscription = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(200),
  }),
})

export const getPushConfig = createServerFn({ method: 'GET' }).handler(async () => ({
  publicKey: process.env.VAPID_PUBLIC_KEY ?? '',
}))

export const savePushSubscription = createServerFn({ method: 'POST' })
  .validator(subscription)
  .handler(async ({ data }) => {
    const [{ requireWho }, { getPool }] = await Promise.all([
      import('../../server/who.server'),
      import('../../server/pg.server'),
    ])
    const who = await requireWho()
    await getPool().query(
      `INSERT INTO app.push_subscriptions(owner_id, endpoint, p256dh, auth)
       VALUES($1,$2,$3,$4)
       ON CONFLICT (endpoint) DO UPDATE SET
         owner_id=EXCLUDED.owner_id, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth
       WHERE app.push_subscriptions.owner_id = EXCLUDED.owner_id`,
      [who.id, data.endpoint, data.keys.p256dh, data.keys.auth],
    )
    return { ok: true }
  })

export const deletePushSubscription = createServerFn({ method: 'POST' })
  .validator(z.object({ endpoint: z.string().url().max(2000) }))
  .handler(async ({ data }) => {
    const [{ requireWho }, { getPool }] = await Promise.all([
      import('../../server/who.server'),
      import('../../server/pg.server'),
    ])
    const who = await requireWho()
    await getPool().query('DELETE FROM app.push_subscriptions WHERE owner_id=$1 AND endpoint=$2', [
      who.id,
      data.endpoint,
    ])
    return { ok: true }
  })

export const sendTestPush = createServerFn({ method: 'POST' }).handler(async () => {
  const [{ requireWho }, { getPool }] = await Promise.all([
    import('../../server/who.server'),
    import('../../server/pg.server'),
  ])
  const who = await requireWho()
  await getPool().query(
    `INSERT INTO app.alert_deliveries(rule_id, owner_id, channel, status, title, body)
     VALUES(NULL,$1,'push','queued','VietLens','Thông báo thử từ VietLens.')`,
    [who.id],
  )
  return { ok: true }
})

export const getPushTestStatus = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ requireWho }, { getPool }] = await Promise.all([
    import('../../server/who.server'),
    import('../../server/pg.server'),
  ])
  const who = await requireWho()
  const r = await getPool().query<{ status: string; error: string | null }>(
    `SELECT status, error FROM app.alert_deliveries
      WHERE owner_id=$1 AND channel='push' ORDER BY id DESC LIMIT 1`,
    [who.id],
  )
  return r.rows[0] ?? { status: 'none', error: null }
})
