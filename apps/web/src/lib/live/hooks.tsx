/**
 * React access to the tab's LiveClient (provided by HmProvider in lib/hm-state.tsx).
 *   const quotes = useLiveQuotes(['HPG', 'FPT'])  // { HPG: QuoteUpdate, … } as they arrive
 *   const indices = useLiveIndices()              // { VNINDEX: IndexWire, … }
 * Tiers without realtime quotes get nothing pushed: callers keep their loader data.
 */
import type React from 'react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { LiveClient } from './client'
import type { IndexWire, QuoteUpdate } from './wire'

// On globalThis so a dev hot-reload reuses the same context object (see hm-state.tsx).
const store = globalThis as { __hm_ctx_live?: React.Context<LiveClient | null> }
export const LiveCtx = (store.__hm_ctx_live ??= createContext<LiveClient | null>(null))

export function useLiveClient() {
  return useContext(LiveCtx)
}

export function useLiveQuotes(symbols: string[]): Record<string, QuoteUpdate> {
  const client = useLiveClient()
  const key = [...new Set(symbols.map((s) => s.toUpperCase()))].sort().join(',')
  const [quotes, setQuotes] = useState<Record<string, QuoteUpdate>>({})
  useEffect(() => {
    if (!client || !key) return
    const want = new Set(key.split(','))
    const initial: Record<string, QuoteUpdate> = {}
    for (const s of want) {
      const q = client.quotes.get(s)
      if (q) initial[s] = q
    }
    setQuotes(initial)
    const off = client.on('quote', (q) => {
      if (want.has(q.s)) setQuotes((prev) => ({ ...prev, [q.s]: q }))
    })
    const release = client.subscribe([...want])
    return () => {
      off()
      release()
    }
  }, [client, key])
  return quotes
}

export function useLiveIndices(): Record<string, IndexWire> {
  const client = useLiveClient()
  const [indices, setIndices] = useState<Record<string, IndexWire>>({})
  useEffect(() => {
    if (!client) return
    setIndices(Object.fromEntries(client.indices))
    const off = client.on('index', (ix) => setIndices((prev) => ({ ...prev, [ix.c]: ix })))
    const release = client.subscribeIndices()
    return () => {
      off()
      release()
    }
  }, [client])
  return indices
}
