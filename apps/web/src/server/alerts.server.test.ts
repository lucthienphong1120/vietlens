import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createRule,
  deleteRule,
  getNotify,
  inbox,
  listDeliveries,
  listRules,
  markRead,
  saveNotify,
  startTelegramLink,
  unlinkTelegram,
  updateRule,
} from './alerts.server'
import { WATCHLIST } from '../features/alerts/meta'
import { seedSector, seedSymbol, seedUser, testPool } from './fixtures/mkt'

// Users "al_*" and symbols "AL*" belong to this file only.
const pool = testPool()
const free = { id: 'al_free', tier: 'free' as const }
const pro = { id: 'al_pro', tier: 'pro' as const }
const quotaUser = { id: 'al_quota', tier: 'free' as const }
const raceUser = { id: 'al_race', tier: 'free' as const }
const rule = (target = 'ALA') => ({
  kind: 'above' as const,
  target,
  value: 28.5,
  note: '',
  channels: ['Email' as const],
  once: true,
})

beforeAll(async () => {
  await seedUser(pool, free.id)
  await seedUser(pool, pro.id)
  await seedUser(pool, quotaUser.id)
  await seedUser(pool, raceUser.id)
  await seedSector(pool, { code: 'AL01', slug: 'al-ngan-hang', name: 'Ngân hàng AL' })
  for (const s of ['ALA', 'ALB', 'ALC', 'ALD'])
    await seedSymbol(pool, { symbol: s, sector: 'AL01' })
})
afterAll(async () => {
  await pool.query('DELETE FROM app.users WHERE id = ANY($1)', [
    [free.id, pro.id, quotaUser.id, raceUser.id],
  ])
  await pool.end()
})

describe('alert rules in app.alert_rules', () => {
  it('creates a rule within the Free limit and rejects the 4th', async () => {
    for (const s of ['ALA', 'ALB', 'ALC']) await createRule(free, rule(s))
    await expect(createRule(free, rule('ALD'))).rejects.toThrow(/tối đa 3/)
    const rows = await listRules(free)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      kind: 'above',
      value: 28.5,
      channels: ['Email'],
      enabled: true,
      fired: false,
    })
    // Disabling and deleting work on the caller's rows only.
    await updateRule(free, rows[0].id, { enabled: false })
    expect((await listRules(free)).find((r) => r.id === rows[0].id)?.enabled).toBe(false)
    await expect(deleteRule(pro, rows[0].id)).rejects.toThrow()
    await deleteRule(free, rows[0].id)
    expect(await listRules(free)).toHaveLength(2)
  })

  it('rejects a channel the tier does not have', async () => {
    await expect(createRule(free, { ...rule(), channels: ['Email', 'Telegram'] })).rejects.toThrow(
      /Telegram/,
    )
    await expect(createRule(pro, { ...rule(), channels: ['Telegram'] })).resolves.toMatchObject({
      channels: ['Telegram'],
    })
  })

  it('counts enabled rules for quota and prevents re-enabling over the limit', async () => {
    const first = await createRule(quotaUser, rule('ALA'))
    await createRule(quotaUser, rule('ALB'))
    await createRule(quotaUser, rule('ALC'))
    await updateRule(quotaUser, first.id, { enabled: false })
    await expect(createRule(quotaUser, rule('ALD'))).resolves.toMatchObject({ enabled: true })
    await expect(updateRule(quotaUser, first.id, { enabled: true })).rejects.toThrow(/tối đa 3/)
  })

  it('serializes concurrent creates so they cannot exceed the enabled-rule quota', async () => {
    const results = await Promise.allSettled(
      ['ALA', 'ALB', 'ALC', 'ALD'].map((symbol) => createRule(raceUser, rule(symbol))),
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3)
    expect(await listRules(raceUser)).toHaveLength(3)
  })

  it('validates targets against mkt.symbols and sector slugs', async () => {
    await expect(createRule(pro, rule('NOPE9'))).rejects.toThrow(/NOPE9/)
    await expect(createRule(pro, { ...rule('ALA'), kind: 'phase', value: null })).rejects.toThrow()
    await expect(
      createRule(pro, { ...rule('al-ngan-hang'), kind: 'phase', value: null }),
    ).resolves.toMatchObject({ kind: 'phase', target: 'al-ngan-hang' })
  })

  it('stores a change-of-conclusion rule without a threshold', async () => {
    await expect(
      createRule(pro, { ...rule('ALA'), kind: 'verdict', value: 5, once: false }),
    ).resolves.toMatchObject({ kind: 'verdict', target: 'ALA', value: null, once: false })
    await expect(
      createRule(pro, { ...rule('al-ngan-hang'), kind: 'verdict', value: null }),
    ).rejects.toThrow()
  })

  it('takes the whole watchlist as a target, for changes of conclusion only', async () => {
    const all = { ...rule(WATCHLIST), value: null, once: false }
    await expect(createRule(pro, { ...all, kind: 'verdict' })).rejects.toThrow(/Watchlist đang/)
    await pool.query('INSERT INTO app.workspaces(owner_id,data) VALUES($1,$2)', [pro.id, '{}'])
    await pool.query("INSERT INTO app.watchlist_items(owner_id,symbol,ord) VALUES($1,'ALA',0)", [
      pro.id,
    ])
    await expect(createRule(pro, { ...all, kind: 'verdict' })).resolves.toMatchObject({
      kind: 'verdict',
      target: WATCHLIST,
    })
    await expect(createRule(pro, { ...all, kind: 'news' })).rejects.toThrow(/WATCHLIST/)
    await pool.query('DELETE FROM app.workspaces WHERE owner_id=$1', [pro.id])
  })
})

describe('deliveries, bell inbox and notify prefs', () => {
  it("lists only the caller's deliveries and marks them read", async () => {
    const ins = (owner: string, channel: string, title: string) =>
      pool.query(
        `INSERT INTO app.alert_deliveries(owner_id,channel,status,title,body) VALUES($1,$2,'sent',$3,'b')`,
        [owner, channel, title],
      )
    await ins(free.id, 'inapp', 'ALA vượt 28.50')
    await ins(free.id, 'email', 'ALA vượt 28.50')
    await ins(pro.id, 'inapp', 'Không phải của bạn')
    const all = await listDeliveries(free, { limit: 50 })
    expect(all.map((d) => d.title)).not.toContain('Không phải của bạn')
    expect(all.map((d) => d.channel).sort()).toEqual(['email', 'inapp'])
    const box = await inbox(free)
    expect(box.unread).toBe(1)
    expect(box.items).toHaveLength(1)
    await markRead(free)
    expect((await inbox(free)).unread).toBe(0)
    expect((await inbox(pro)).unread).toBe(1)
  })

  it('saves quiet hours and event routes, defaulting to email when nothing is stored', async () => {
    expect(await getNotify(pro)).toMatchObject({ quietFrom: null, quietTo: null, routes: {} })
    await saveNotify(pro, {
      quietFrom: '22:00',
      quietTo: '07:00',
      routes: { alert: ['Email', 'Telegram'] },
    })
    expect(await getNotify(pro)).toMatchObject({
      quietFrom: '22:00',
      quietTo: '07:00',
      routes: { alert: ['Email', 'Telegram'] },
    })
    await expect(
      saveNotify(free, { quietFrom: '25:00', quietTo: '07:00', routes: {} }),
    ).rejects.toThrow()
    await expect(
      saveNotify(free, { quietFrom: null, quietTo: null, routes: { alert: ['Zalo'] } }),
    ).rejects.toThrow(/Zalo/)
  })

  it('links Telegram with a one-time code the alerter can verify', async () => {
    const prev = process.env.TELEGRAM_BOT_USERNAME
    try {
      delete process.env.TELEGRAM_BOT_USERNAME
      expect((await getNotify(pro)).telegramBot).toBeNull()
      await expect(startTelegramLink(pro)).rejects.toThrow(/cấu hình/)

      process.env.TELEGRAM_BOT_USERNAME = '@vietlens_test_bot'
      await expect(startTelegramLink(free)).rejects.toThrow(/Telegram/)
      const { url } = await startTelegramLink(pro)
      const code = new URL(url).searchParams.get('start')!
      expect(url.startsWith('https://t.me/vietlens_test_bot?start=')).toBe(true)
      expect(code).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
      expect((await getNotify(pro)).linked).toContainEqual({ channel: 'Telegram', verified: false })

      // what cmd/alerter does on "/start <code>" (store.go LinkTelegram)
      const linked = await pool.query(
        `UPDATE app.notify_channels SET target='42', secret=NULL, verified=TRUE
         WHERE channel='telegram' AND secret=$1 AND NOT verified AND created_at > now() - interval '30 minutes'`,
        [code],
      )
      expect(linked.rowCount).toBe(1)
      expect((await getNotify(pro)).linked).toContainEqual({ channel: 'Telegram', verified: true })

      // a new link request issues a fresh code and resets verification
      const again = new URL((await startTelegramLink(pro)).url).searchParams.get('start')
      expect(again).not.toBe(code)
      expect((await getNotify(pro)).linked).toContainEqual({ channel: 'Telegram', verified: false })

      await unlinkTelegram(pro)
      expect((await getNotify(pro)).linked.some((l) => l.channel === 'Telegram')).toBe(false)
    } finally {
      if (prev === undefined) delete process.env.TELEGRAM_BOT_USERNAME
      else process.env.TELEGRAM_BOT_USERNAME = prev
    }
  })
})
