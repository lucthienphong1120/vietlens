import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LIMITS } from './limits.server'

const yaml = readFileSync(
  new URL('../../../../packages/contracts/entitlements.yaml', import.meta.url),
  'utf8',
)

/** Reads `key: value` for one plan from the entitlements block (flat keys only). */
function entitlement(plan: string, key: string): string {
  const block = yaml.split('\nentitlements:\n')[1]
  const start = block.indexOf(`\n  ${plan}:\n`)
  const body = block.slice(start + plan.length + 5).split(/\n {2}\w+:\n/)[0]
  const line = body.split('\n').find((l) => l.trim().startsWith(`${key}:`))
  if (!line) throw new Error(`${plan}.${key} missing in entitlements.yaml`)
  return line.split(':').slice(1).join(':').split('#')[0].trim()
}
const num = (v: string) => (Number(v) === -1 ? Infinity : Number(v))
const list = (v: string) =>
  v
    .replace(/[[\]]/g, '')
    .split(',')
    .map((s) => s.trim())

// Limits the server enforces; the UI's TIERS only mirrors them for display.
describe('tier limits', () => {
  it('LIMITS mirrors packages/contracts/entitlements.yaml for free/pro/max', () => {
    for (const tier of ['free', 'pro', 'max'] as const) {
      expect(LIMITS[tier].watchlist).toBe(num(entitlement(tier, 'watchlist.max_symbols')))
      expect(LIMITS[tier].alerts).toBe(num(entitlement(tier, 'alerts.max')))
      expect(LIMITS[tier].alertChannels).toEqual(list(entitlement(tier, 'alerts.channels')))
      expect(LIMITS[tier].agents).toBe(num(entitlement(tier, 'agents.max')))
      expect(LIMITS[tier].aiPerDay).toBe(num(entitlement(tier, 'ai.questions_per_day')))
      expect(LIMITS[tier].backtest).toBe(entitlement(tier, 'backtest'))
    }
  })
  it('keeps the product numbers: Free 12 symbols, 3 alerts by email, 1 agent, 10 questions', () => {
    expect(LIMITS.free).toMatchObject({
      watchlist: 12,
      alerts: 3,
      alertChannels: ['email'],
      agents: 1,
      aiPerDay: 10,
    })
    expect(LIMITS.max.aiPerDay).toBe(Infinity)
  })
})
