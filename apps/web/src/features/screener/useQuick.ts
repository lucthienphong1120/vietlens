/** Data hooks of the quick screens: server refetch + polling, frozen row order, daily bars. */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { getBars } from '../../lib/market/api'
import type { Freshness } from '../../lib/domain'
import type { Bar, View } from '../../lib/market/types'
import {
  barsOutcome,
  initQuick,
  liveFresh,
  mergeOrder,
  quickReducer,
  sessionEndFetches,
} from './quick'

/**
 * Re-runs `load` 200 ms after `query` settles, every `pollMs` (null = no polling) and once
 * more when the session turns off (twice for delayed tiers). `initial` stands for the first
 * query until something is fetched (a router reload of it is applied); later key changes
 * always fetch. Only the latest request may land
 * (quickReducer); a failed refetch keeps the last data and marks `screeners` missing.
 * `key` is the query key of the applied data: reset the frozen order with it, not with the
 * query's own key.
 */
export function useQuick<Q, R>(
  initial: View<R>,
  query: Q,
  load: (q: Q) => Promise<View<R>>,
  pollMs: number | null,
  session: { live: boolean; freshEff: Freshness },
) {
  const queryKey = JSON.stringify(query)
  const [state, dispatch] = useReducer(quickReducer<R>, undefined, () =>
    initQuick(queryKey, initial),
  )
  const firstKey = useRef(queryKey)
  const fetched = useRef(false)
  const nextId = useRef(0)
  const latest = useRef({ queryKey, load })
  latest.current = { queryKey, load }

  const fetchNow = useCallback(async () => {
    const { queryKey: k, load: run } = latest.current
    const id = ++nextId.current
    fetched.current = true
    dispatch({ type: 'start', id })
    try {
      dispatch({ type: 'land', id, key: k, view: await run(JSON.parse(k) as Q) })
    } catch {
      dispatch({ type: 'fail', id })
    }
  }, [])

  // A router reload of the loader data (same first query, nothing fetched yet) replaces the view.
  useEffect(() => {
    if (!fetched.current && queryKey === firstKey.current) {
      dispatch({ type: 'init', key: queryKey, view: initial })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new `initial` should apply
  }, [initial])

  useEffect(() => {
    if (queryKey === firstKey.current && !fetched.current) return
    const h = setTimeout(() => void fetchNow(), 200)
    return () => {
      clearTimeout(h)
      dispatch({ type: 'abandon' })
    }
  }, [queryKey, fetchNow])

  useEffect(() => {
    if (!pollMs) return
    const iv = setInterval(() => {
      if (!document.hidden) void fetchNow()
    }, pollMs)
    return () => clearInterval(iv)
  }, [pollMs, queryKey, fetchNow])

  const wasLive = useRef(session.live)
  const freshEff = useRef(session.freshEff)
  freshEff.current = liveFresh(freshEff.current, session.live, session.freshEff)
  useEffect(() => {
    const delays = sessionEndFetches(wasLive.current, session.live, freshEff.current)
    wasLive.current = session.live
    const hs = delays.map((d) => setTimeout(() => void fetchNow(), d))
    return () => hs.forEach(clearTimeout)
  }, [session.live, fetchNow])

  return { view: state.view, pending: state.pending, key: state.key, refetch: fetchNow }
}

/** Keeps the shown order still between re-sorts (every 10 s, on ↻, or when `resetKey` changes: the applied query key of useQuick). */
export function useFrozenOrder(keys: string[], resetKey: string) {
  const keysRef = useRef(keys)
  keysRef.current = keys
  const [order, setOrder] = useState(keys)
  const [left, setLeft] = useState(10)
  // Reset during render (not in an effect) so the new data never paints in the old order.
  const [seen, setSeen] = useState(resetKey)
  if (seen !== resetKey) {
    setSeen(resetKey)
    setOrder(keys)
    setLeft(10)
  }
  useEffect(() => {
    const iv = setInterval(() => setLeft((x) => Math.max(0, x - 1)), 1000)
    return () => clearInterval(iv)
  }, [])
  useEffect(() => {
    if (left) return
    setOrder(keysRef.current)
    setLeft(10)
  }, [left])
  const resort = () => {
    setOrder(keysRef.current)
    setLeft(10)
  }
  return { shown: mergeOrder(order, keys), resort, left }
}

const barsCache = new Map<string, Bar[]>()
/** One request per symbol while it is in flight, shared by every useDailyBars caller. */
const barsInflight = new Map<string, ReturnType<typeof getBars>>()
const loadBars = (symbol: string) => {
  let p = barsInflight.get(symbol)
  if (!p) {
    p = getBars({ data: { symbol, tf: '1D' } })
    barsInflight.set(symbol, p)
    const done = () => barsInflight.delete(symbol)
    p.then(done, done)
  }
  return p
}

/** Daily bars of one symbol for the detail candles; `bars` is null when none could be loaded (`failed`: the load errored). */
export function useDailyBars(symbol: string | null) {
  const [got, setGot] = useState<{ sym: string; bars: Bar[] | null; failed: boolean } | null>(null)
  const hit = symbol ? barsCache.get(symbol) : undefined
  useEffect(() => {
    if (!symbol || barsCache.has(symbol)) return
    let live = true
    loadBars(symbol)
      .then((v) => {
        const out = barsOutcome(v)
        if (out.failed) console.warn(`daily bars of ${symbol} unavailable`, v.meta.missing)
        else if (out.bars) barsCache.set(symbol, out.bars)
        if (live) setGot({ sym: symbol, ...out })
      })
      .catch((e) => {
        console.warn(`daily bars of ${symbol} failed`, e)
        if (live) setGot({ sym: symbol, bars: null, failed: true })
      })
    return () => {
      live = false
    }
  }, [symbol])
  // A cache hit is read during render, so switching to a cached symbol has no loading flash.
  if (hit) return { bars: hit, loading: false, failed: false }
  const ready = got?.sym === symbol
  return {
    bars: ready ? got.bars : null,
    loading: symbol != null && !ready,
    failed: ready && got.failed,
  }
}
