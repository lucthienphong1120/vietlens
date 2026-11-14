/**
 * Tier limits the web server enforces (workspace, alerts, agents, Hỏi AI). Mirrors
 * packages/contracts/entitlements.yaml by hand; limits.server.test.ts fails when they drift.
 * -1 in the YAML is Infinity here.
 */
import type { Tier } from '../lib/domain'

export type AlertChannelKey = 'email' | 'telegram' | 'push' | 'zalo' | 'webhook'
export interface Limits {
  watchlist: number
  alerts: number
  alertChannels: AlertChannelKey[]
  agents: number
  aiPerDay: number
  backtest: 'none' | 'stats' | 'custom'
}

export const LIMITS: Record<Tier, Limits> = {
  free: {
    watchlist: 12,
    alerts: 3,
    alertChannels: ['email'],
    agents: 1,
    aiPerDay: 10,
    backtest: 'none',
  },
  pro: {
    watchlist: Infinity,
    alerts: 30,
    alertChannels: ['email', 'telegram', 'push'],
    agents: 5,
    aiPerDay: Infinity,
    backtest: 'stats',
  },
  max: {
    watchlist: Infinity,
    alerts: 200,
    alertChannels: ['email', 'telegram', 'push', 'zalo', 'webhook'],
    agents: 20,
    aiPerDay: Infinity,
    backtest: 'custom',
  },
}
