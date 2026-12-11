// Sends queued channel='push' alert deliveries with Web Push (VAPID).
// The Go alerter only queues them; this worker owns the VAPID keys and retries.
import pg from 'pg'
import webpush from 'web-push'

const { WEB_DATABASE_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env
const subject = process.env.VAPID_SUBJECT || 'mailto:admin@vietlens.local'
const pollMs = Number(process.env.PUSH_POLL_MS || 5000)

if (!WEB_DATABASE_URL || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error(
    'push-worker: WEB_DATABASE_URL, VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are required',
  )
  process.exit(1)
}
webpush.setVapidDetails(subject, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)

const pool = new pg.Pool({ connectionString: WEB_DATABASE_URL })
const hhmm = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date())

function inQuiet(from, to, now = hhmm()) {
  if (!from || !to) return false
  return from <= to ? now >= from && now < to : now >= from || now < to
}

async function tick() {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT d.id, d.owner_id, d.title, d.body, p.quiet_from, p.quiet_to
         FROM app.alert_deliveries d
         LEFT JOIN app.notify_prefs p ON p.owner_id = d.owner_id
        WHERE d.status = 'queued' AND d.channel = 'push'
        ORDER BY d.id
        LIMIT 20
        FOR UPDATE OF d SKIP LOCKED`,
    )
    for (const delivery of rows) {
      if (inQuiet(delivery.quiet_from, delivery.quiet_to)) continue
      const subs = await client.query(
        'SELECT endpoint, p256dh, auth FROM app.push_subscriptions WHERE owner_id = $1',
        [delivery.owner_id],
      )
      if (!subs.rowCount) {
        await client.query(
          "UPDATE app.alert_deliveries SET status='skipped', error='Chưa bật thông báo đẩy.' WHERE id=$1",
          [delivery.id],
        )
        continue
      }
      let sent = 0
      let lastError = ''
      for (const sub of subs.rows) {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify({
              title: delivery.title,
              body: delivery.body,
              url: '/dashboard/alerts',
            }),
          )
          sent++
        } catch (e) {
          lastError = String(e?.body || e?.message || 'push failed').slice(0, 500)
          if (e?.statusCode === 404 || e?.statusCode === 410) {
            await client.query('DELETE FROM app.push_subscriptions WHERE endpoint=$1', [
              sub.endpoint,
            ])
          }
        }
      }
      await client.query(
        "UPDATE app.alert_deliveries SET status=$2, error=NULLIF($3,'') WHERE id=$1",
        [delivery.id, sent ? 'sent' : 'failed', sent ? '' : lastError],
      )
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    console.error('push-worker tick failed', e)
  } finally {
    client.release()
  }
}

console.log('push-worker: started')
for (;;) {
  await tick()
  await new Promise((r) => setTimeout(r, pollMs))
}
