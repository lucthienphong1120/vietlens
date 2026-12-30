import type { Server } from 'node:http'

/** Pipes same-origin `path` (default /ws) WebSocket upgrades to the gateway `target`. */
export function attachWsProxy(
  server: Server,
  opts: { target: string; path?: string; trustedProxies?: string[] },
): void
