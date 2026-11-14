/**
 * App-wide UI state for the dashboard design system (09 §2):
 * tier, data freshness, trading session, theme, live quotes, watchlist toggle, palette.
 *
 * - Tier: the server applies Max to every session (free, open source); the Tier type and gates stay.
 *   FLAGS.demoTierSwitch (`HM_DEMO_TIER_SWITCH`) only gates the dev design-system page.
 * - Theme: dark (default) / light, persisted in localStorage['hm-theme'] and applied to
 *   <html data-theme> before first paint by THEME_BOOT. `VITE_HM_LIGHT_THEME=0` hides the
 *   switch and pins dark (D3 kill switch).
 * - Live quotes, freshness and session come from the gateway WS hub through the
 *   same-origin `/ws` proxy (lib/live, docs/13 D2). Free gets status only.
 */
import type React from 'react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  effectiveFreshness,
  sessionAt,
  SESSIONS,
  TIERS,
  type Freshness,
  type SessionKey,
  type Tier,
} from './domain'
import { useApp } from './AppProvider'
import { useT } from './i18n'
import { getLiveToken } from './live/api'
import { LiveClient } from './live/client'
import { LiveCtx } from './live/hooks'
import { toLive, vnDay, type StatusMsg } from './live/wire'
import type { ThemeName, ThemePref } from './theme'

const env = import.meta.env as Record<string, string | boolean | undefined>
const flag = (name: string, fallback: boolean) => {
  const v = env[`VITE_${name}`]
  return v === undefined ? fallback : v === true || v === 'true' || v === '1'
}
export const FLAGS = {
  demoTierSwitch: flag('HM_DEMO_TIER_SWITCH', !!import.meta.env.DEV),
  lightTheme: flag('HM_LIGHT_THEME', true),
}

/** Inline <head> script: applies the saved theme before hydration. Keep it tiny and safe. */
export const THEME_BOOT =
  "try{var t=localStorage.getItem('hm-theme');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';document.documentElement.dataset.theme=t}catch(e){}"

export interface LiveQuote {
  p: number
  c: number
}
interface HmState {
  tier: Tier
  /** Freshness reported by the source. */
  fresh: Freshness
  /** What the user actually sees after tier rules. */
  freshEff: Freshness
  session: SessionKey
  closedAt: string
  clock: string
  /** Resolved theme actually applied to <html>. */
  theme: ThemeName
  /** What the user picked: a fixed theme or `system` (follows prefers-color-scheme). */
  themePref: ThemePref
  setTheme: (t: ThemePref) => void
  toggleTheme: () => void
  live: Record<string, LiveQuote>
  tick: number
  watch: string[]
  toggleWatch: (symbol: string) => void
  paletteOpen: boolean
  setPaletteOpen: (open: boolean) => void
  /** Upgrade CTA: a no-op, every session is already Max. */
  upgrade: (to: Tier) => void
}
// Kept on globalThis so a dev hot-reload of this module reuses the same context object;
// otherwise the provider already mounted (old module) and consumers (new module) disagree
// and the page throws "… is required" until a full reload.
const ctxStore = globalThis as { __hm_ctx_hm?: React.Context<HmState | null> }
const Ctx = (ctxStore.__hm_ctx_hm ??= createContext<HmState | null>(null))

export function useHm() {
  const v = useContext(Ctx)
  if (!v) throw new Error('HmProvider is required')
  return v
}

const pad = (n: number) => String(n).padStart(2, '0')
const toVN = (d: Date) => new Date(d.getTime() + (d.getTimezoneOffset() + 420) * 60000)
function vnClock(d: Date) {
  const vn = toVN(d)
  return `${pad(vn.getHours())}:${pad(vn.getMinutes())}:${pad(vn.getSeconds())}`
}

export function HmProvider({
  children,
  serverTier = 'max',
}: {
  children: ReactNode
  /** Tier the server applies to this session (root loader); re-synced when loaders rerun. */
  serverTier?: Tier
}) {
  const app = useApp()
  const t = useT()
  const [tier, setTier] = useState<Tier>(serverTier)
  useEffect(() => setTier(serverTier), [serverTier])
  // Freshness and session come from the hub status; until it answers we show `closed`.
  const [status, setStatus] = useState<StatusMsg | null>(null)
  const fresh: Freshness = status?.freshness ?? 'closed'
  const [themePref, setPrefState] = useState<ThemePref>('system')
  const [systemTheme, setSystemTheme] = useState<ThemeName>('dark')
  const [now, setNow] = useState<Date | null>(null)
  const [tick, setTick] = useState(0)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [live, setLive] = useState<Record<string, LiveQuote>>({})
  const [client, setClient] = useState<LiveClient | null>(null)

  // theme: preference persisted in localStorage['hm-theme'] ('light' | 'dark'; absent = system).
  // THEME_BOOT already resolved it on <html> before paint; adopt the stored pref on mount.
  useEffect(() => {
    if (!FLAGS.lightTheme) return
    try {
      const t = localStorage.getItem('hm-theme')
      if (t === 'light' || t === 'dark') setPrefState(t)
    } catch {
      /* storage unavailable */
    }
    const mq = window.matchMedia?.('(prefers-color-scheme: light)')
    if (!mq) return
    const sync = () => setSystemTheme(mq.matches ? 'light' : 'dark')
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])
  const theme: ThemeName = !FLAGS.lightTheme
    ? 'dark'
    : themePref === 'system'
      ? systemTheme
      : themePref
  const prefReady = useRef(false)
  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.style.colorScheme = theme
    const bg = getComputedStyle(root).getPropertyValue('--background').trim()
    document.querySelector("meta[name='theme-color']")?.setAttribute('content', bg || '#0a0a0a')
  }, [theme])
  useEffect(() => {
    if (!prefReady.current) {
      prefReady.current = true
      return
    }
    if (FLAGS.lightTheme)
      try {
        if (themePref === 'system') localStorage.removeItem('hm-theme')
        else localStorage.setItem('hm-theme', themePref)
      } catch {
        /* storage unavailable */
      }
  }, [themePref])
  const setTheme = useCallback((t: ThemePref) => setPrefState(FLAGS.lightTheme ? t : 'dark'), [])
  const toggleTheme = useCallback(() => setPrefState(theme === 'light' ? 'dark' : 'light'), [theme])

  // clock (client only: avoids SSR mismatch)
  useEffect(() => {
    setNow(new Date())
    const iv = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(iv)
  }, [])

  const freshEff = effectiveFreshness(fresh, tier)
  const session: SessionKey = status
    ? status.session
    : fresh === 'closed' || !now
      ? 'closed'
      : sessionAt(now)
  const closedAt = vnDay(status?.asOf)

  // One hub connection per tab (client only). A new tier (demo switch) reconnects so
  // the hub re-shapes for it; the token always comes from the server session.
  useEffect(() => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const c = new LiveClient({
      url: `${proto}://${window.location.host}/ws`,
      getToken: () => getLiveToken().then((r) => r.token),
    })
    const offs = [
      c.on('status', setStatus),
      c.on('quote', (q) => {
        const lv = toLive(q)
        if (lv) pending[q.s] = lv
      }),
    ]
    // Batch: one state update per 250 ms instead of one per quote frame (every
    // useHm() consumer re-renders on `live`).
    let pending: Record<string, LiveQuote> = {}
    const flush = setInterval(() => {
      const batch = pending
      if (!Object.keys(batch).length) return
      pending = {}
      setLive((prev) => ({ ...prev, ...batch }))
      setTick((t) => t + 1)
    }, 250)
    c.start()
    setClient(c)
    return () => {
      clearInterval(flush)
      offs.forEach((off) => off())
      c.stop()
      setClient(null)
    }
  }, [tier])

  const clock = useMemo(() => {
    if (!now || fresh === 'closed') {
      const at = status?.asOf ? new Date(status.asOf) : null
      return at && closedAt ? `${vnClock(at)} · ${closedAt}` : '—'
    }
    const lag = freshEff === 'delayed15' ? 900e3 : freshEff === 'delayed' ? 120e3 : 0
    return vnClock(new Date(now.getTime() - lag))
  }, [now, fresh, freshEff, status, closedAt])

  // watchlist lives in the persisted workspace (AppProvider)
  const watch = useMemo(() => app.data.watchlist.map((w) => w.symbol), [app.data.watchlist])
  // Watched and journaled symbols always stream (JournalPage reads `live`); pages add
  // theirs with useLiveQuotes (lib/live/hooks).
  const watchKey = [
    ...new Set([...watch, ...app.data.journal.map((n) => n.symbol).filter(Boolean)]),
  ].join(',')
  useEffect(() => {
    if (!client || !watchKey) return
    return client.subscribe(watchKey.split(','))
  }, [client, watchKey])
  const toggleWatch = useCallback(
    (symbol: string) => {
      void app
        .save((w) => {
          const has = w.watchlist.some((x) => x.symbol === symbol)
          if (!has && w.watchlist.length >= TIERS[tier].watchlistMax) {
            app.notify(
              t('Gói {p} theo dõi tối đa {n} mã.')
                .replace('{p}', TIERS[tier].name)
                .replace('{n}', String(TIERS[tier].watchlistMax)),
            )
            return w
          }
          return {
            ...w,
            watchlist: has
              ? w.watchlist.filter((x) => x.symbol !== symbol)
              : [...w.watchlist, { symbol, target: null, note: '' }],
          }
        })
        .catch(() => app.notify(t('Không lưu được watchlist. Vui lòng thử lại.')))
    },
    [app, tier, t],
  )

  // Every session is Max (free, open source): there is nothing to upgrade to.
  const upgrade = useCallback(() => {}, [])

  const value: HmState = {
    tier,
    fresh,
    freshEff,
    session,
    closedAt,
    clock,
    theme,
    themePref,
    setTheme,
    toggleTheme,
    live,
    tick,
    watch,
    toggleWatch,
    paletteOpen,
    setPaletteOpen,
    upgrade,
  }
  return (
    <Ctx.Provider value={value}>
      <LiveCtx.Provider value={client}>{children}</LiveCtx.Provider>
    </Ctx.Provider>
  )
}

export const sessionLabel = (s: SessionKey) => SESSIONS[s]
