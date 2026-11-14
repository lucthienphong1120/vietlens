/**
 * Agents worker inside the web server process (docs/13 D3): every minute, run the agents
 * whose next_run_at is due. Started once by the first signed-in workspace read; off when
 * HM_AGENTS_WORKER=off (tests, extra instances).
 */
let timer: ReturnType<typeof setInterval> | undefined
let running = false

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
      await runDue(await marketReader(), new Date())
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
