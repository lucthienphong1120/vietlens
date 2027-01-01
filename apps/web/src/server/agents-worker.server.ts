/**
 * Agents worker inside the web server process (docs/13 D3): every minute, run the agents
 * whose next_run_at is due. Started once by the first signed-in workspace read; off when
 * HM_AGENTS_WORKER=off (tests, extra instances).
 */
let timer: ReturnType<typeof setInterval> | undefined
let running = false
/** Tổng tài sản: prices and this month's point, at start and then every 6 hours. */
const NET_WORTH_MS = 6 * 3600_000
let netWorthAt = 0

export function ensureAgentsWorker(intervalMs = 60_000) {
  if (timer || process.env.HM_AGENTS_WORKER === 'off' || process.env.VITEST) return
  const tick = async () => {
    if (running) return
    running = true
    try {
      const [{ runDue }, { marketReader }] = await Promise.all([
        import('./agents.server'),
        import('./market-reader.server'),
      ])
      const reader = await marketReader()
      await runDue(reader, new Date())
      if (Date.now() >= netWorthAt) {
        netWorthAt = Date.now() + NET_WORTH_MS
        const { netWorthTick } = await import('./net-worth.server')
        await netWorthTick(reader)
      }
    } catch (error) {
      console.error('agents worker tick failed', error)
    } finally {
      running = false
    }
  }
  timer = setInterval(() => void tick(), intervalMs)
  timer.unref?.()
  void tick()
}
