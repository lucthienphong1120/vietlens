import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useT, LangToggle } from '../../lib/i18n'
import { Link, useLocation } from '@tanstack/react-router'
import {
  Bell,
  ChevronDown,
  Compass,
  LogOut,
  Monitor,
  Moon,
  Search,
  Settings,
  Server,
  Shield,
  Sun,
  UserPlus,
} from 'lucide-react'
import { Freshness, Segmented, SessionState } from '../ui'
import { FLAGS, useHm } from '../../lib/hm-state'
import { useApp, message } from '../../lib/AppProvider'
import { getInbox, markInboxRead } from '../../features/alerts/api'
import type { ThemePref } from '../../lib/theme'
import { Logo } from './Logo'
import { useDismiss, useScrollProgress } from './hooks'
import { routeMeta } from './nav'

/** Light / dark switch. Rendered only when FLAGS.lightTheme (D3). */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useHm()
  if (!FLAGS.lightTheme) return null
  const t = useT()
  const light = theme === 'light'
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2', className)}
      aria-label={t(light ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng')}
      title={t(light ? 'Giao diện tối' : 'Giao diện sáng')}
    >
      {light ? <Moon size={16} strokeWidth={1.6} /> : <Sun size={16} strokeWidth={1.6} />}
    </button>
  )
}

/** Hairline lime progress bar pinned to the bottom edge of the sticky header. */
function ScrollProgress({ value }: { value: number }) {
  const pct = Math.round(value * 100)
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute -bottom-px left-0 right-0 h-[2px]"
      style={{ opacity: value > 0.002 ? 1 : 0, transition: 'opacity .2s' }}
    >
      <div
        className="absolute inset-y-0 left-0 w-full origin-left bg-lime"
        style={{ transform: `scaleX(${value})`, boxShadow: '0 0 8px rgba(var(--lime-rgb),.55)' }}
      />
      <div
        className="absolute top-1/2 h-[6px] w-[6px] -translate-y-1/2 bg-lime"
        style={{
          left: `calc(${pct}% - 3px)`,
          boxShadow: '0 0 10px 1px rgba(var(--lime-rgb),.7)',
          opacity: value < 0.995 ? 1 : 0,
        }}
      />
    </div>
  )
}

type Inbox = Awaited<ReturnType<typeof getInbox>>

const fmtAt = (iso: string) =>
  new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso))

/** Bell inbox: in-app deliveries from app.alert_deliveries, polled every 60 s while visible. */
function useInbox() {
  const [inbox, setInbox] = useState<Inbox | null>(null)
  const refresh = useCallback(() => {
    getInbox()
      .then(setInbox)
      .catch((e) => console.error('inbox failed', e))
  }, [])
  useEffect(() => {
    refresh()
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, 60_000)
    return () => clearInterval(id)
  }, [refresh])
  return { inbox, refresh, setInbox }
}

function Notifications() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(ref, open, close)
  const { inbox, setInbox } = useInbox()
  const t = useT()
  const unread = inbox?.unread ?? 0
  const toggle = () => {
    const next = !open
    setOpen(next)
    // Only the items on screen are marked read; anything newer stays unread.
    const shown = (inbox?.items ?? []).filter((d) => !d.read).map((d) => d.id)
    if (next && shown.length)
      markInboxRead({ data: { ids: shown } })
        .then(() =>
          setInbox((x) =>
            x
              ? {
                  ...x,
                  unread: Math.max(0, x.unread - shown.length),
                  items: x.items.map((d) => (shown.includes(d.id) ? { ...d, read: true } : d)),
                }
              : x,
          ),
        )
        .catch((e) => console.error('markInboxRead failed', e))
  }
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={toggle}
        className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'relative !px-2')}
        aria-label={`${t('Thông báo')}, ${unread} ${t('mới')}`}
        aria-expanded={open}
        aria-controls="hm-notifs"
      >
        <Bell size={16} strokeWidth={1.6} aria-hidden />
        {unread > 0 && (
          <span
            aria-hidden
            className="num bg-limefill c-ink absolute -right-0.5 -top-0.5 px-[4px] text-micro leading-[13px]"
          >
            {unread}
          </span>
        )}
      </button>
      {open && (
        <div
          id="hm-notifs"
          className="bg-pop bd view-in absolute right-0 z-40 mt-2 w-[min(320px,calc(100vw-24px))]"
        >
          <div className="bd-b flex items-center justify-between px-4 py-3">
            <span className="eyebrow">{t('Thông báo')}</span>
            <Link
              to="/dashboard/alerts"
              className="f-mono text-micro c-muted hv-lime"
              onClick={close}
            >
              {t('Xem tất cả')}
            </Link>
          </div>
          {inbox && !inbox.signedIn && (
            <p className="px-4 py-6 text-center text-[13px] c-muted">
              {t('Đăng nhập để nhận cảnh báo')}
            </p>
          )}
          {inbox?.signedIn && inbox.items.length === 0 && (
            <p className="px-4 py-6 text-center text-[13px] c-muted">
              {t('Chưa có thông báo mới.')}
            </p>
          )}
          <ul>
            {inbox?.items.map((n) => (
              <li key={n.id} className="bd-b row-h flex gap-3 px-4 py-3 last:border-0">
                <span
                  className="w-[3px] self-stretch"
                  style={{ background: n.read ? 'var(--subtle)' : 'var(--lime)' }}
                  aria-hidden
                />
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[13px]">{n.title}</span>
                    <span className="num text-micro c-subtle">{fmtAt(n.ts)}</span>
                  </div>
                  <p className="mt-0.5 text-[12px] c-muted">{n.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

const initials = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean)
  if (!w.length) return 'KH'
  return ((w[0][0] ?? '') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase()
}

const THEME_OPTIONS: [ThemePref, typeof Sun, string][] = [
  ['dark', Moon, 'Tối'],
  ['light', Sun, 'Sáng'],
  ['system', Monitor, 'Hệ thống'],
]

const MENU_ITEM = 'flex h-10 w-full items-center gap-3 px-4 text-left text-[13px] hv-limebg hv-lime'

function UserMenu({ onError }: { onError: (msg: string) => void }) {
  const app = useApp()
  const hm = useHm()
  const t = useT()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(ref, open, close)
  const name = t(app.profile?.name || 'Khách trải nghiệm')
  const sub = app.profile?.email || t('Dữ liệu demo riêng trên máy')
  async function logout() {
    close()
    try {
      await app.logout()
    } catch (e) {
      onError(message(e))
    }
  }
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((m) => !m)}
        className="hv-wash flex h-9 items-center gap-2 pl-1 pr-1.5"
        aria-label={t('Tài khoản')}
        aria-expanded={open}
        aria-controls="hm-user-menu"
      >
        <span aria-hidden className="flex items-stretch">
          <span
            className="bg-acc bd f-mono flex h-7 w-7 items-center justify-center text-micro c-lime"
            style={{ borderColor: 'var(--lime)' }}
          >
            {initials(app.profile?.name ?? '')}
          </span>
        </span>
        <ChevronDown size={12} className="hidden c-subtle sm:block" aria-hidden />
      </button>
      {open && (
        <div
          id="hm-user-menu"
          className="bg-pop bd view-in absolute right-0 z-40 mt-2 w-[min(280px,calc(100vw-24px))]"
        >
          <div className="bd-b px-4 py-3">
            <div className="truncate text-[14px]">{name}</div>
            <div className="f-mono min-w-0 truncate text-micro c-subtle">{sub}</div>
          </div>
          <div className="bd-b space-y-2.5 px-4 py-3">
            {FLAGS.lightTheme && (
              <div className="flex items-center justify-between gap-3">
                <span className="f-mono text-micro tracking-[0.12em] c-subtle">
                  {t('GIAO DIỆN')}
                </span>
                <Segmented<ThemePref>
                  size="sm"
                  label={t('Giao diện')}
                  value={hm.themePref}
                  onChange={hm.setTheme}
                  options={THEME_OPTIONS.map(([v, Icon, name]) => ({
                    v,
                    l: (
                      <span title={t(name)} className="inline-flex">
                        <Icon size={14} strokeWidth={1.6} aria-hidden />
                        <span className="sr-only">{t(name)}</span>
                      </span>
                    ),
                  }))}
                />
              </div>
            )}
          </div>
          {!app.profile && (
            <Link to="/sign-up" className={MENU_ITEM} onClick={close}>
              <UserPlus size={14} aria-hidden /> {t('Tạo tài khoản riêng')}
            </Link>
          )}
          <Link to="/" className={MENU_ITEM} onClick={close}>
            <Compass size={14} aria-hidden /> {t('Trang giới thiệu')}
          </Link>
          {app.profile?.isAdmin && (
            <>
              <Link to="/dashboard/admin" className={MENU_ITEM} onClick={close}>
                <Shield size={14} aria-hidden /> {t('Quản trị')}
              </Link>
              <Link to="/dashboard/admin/infra" className={MENU_ITEM} onClick={close}>
                <Server size={14} aria-hidden /> {t('Hạ tầng')}
              </Link>
            </>
          )}
          <Link to="/dashboard/settings" className={MENU_ITEM} onClick={close}>
            <Settings size={14} aria-hidden /> {t('Cài đặt')}
          </Link>
          {app.profile && (
            <button
              type="button"
              className="bd-t flex h-10 w-full items-center gap-3 px-4 text-left text-[13px] c-muted hv-coral"
              onClick={() => void logout()}
            >
              <LogOut size={14} aria-hidden /> {t('Đăng xuất')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function Topbar({ onError }: { onError: (msg: string) => void }) {
  const { setPaletteOpen } = useHm()
  const { pathname } = useLocation()
  const scrollP = useScrollProgress()
  const cur = routeMeta(pathname)
  const t = useT()
  return (
    <header
      className="bd-b sticky top-0 z-20"
      style={{ background: 'rgba(var(--side-rgb),.88)', backdropFilter: 'blur(10px)' }}
    >
      <div className="flex h-14 items-center gap-3 px-4 md:px-6">
        <Link to="/dashboard" className="md:hidden" aria-label={t('Horsemoon, về Tổng quan')}>
          <Logo small />
        </Link>
        <div className="hidden min-w-0 md:block">
          <div className="f-mono truncate text-micro uppercase tracking-[0.12em] c-subtle">
            {cur.section && (
              <>
                {cur.stock ? (
                  <Link to="/dashboard/analysis" className="hv-lime">
                    {t('Bàn phân tích')}
                  </Link>
                ) : (
                  t(cur.section)
                )}
                <span className="mx-1.5" aria-hidden>
                  /
                </span>
              </>
            )}
            <span className="c-muted">{cur.path}</span>
          </div>
          <div className="truncate text-[14px]">{t(cur.label)}</div>
        </div>
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="hv-border bd bg-background ml-auto flex h-9 min-w-0 items-center gap-2 px-2.5 transition-colors md:ml-6 md:w-[280px] md:px-3 lg:ml-10 lg:w-[340px]"
          aria-label={t('Tìm mã hoặc trang (Ctrl K)')}
          aria-keyshortcuts="Control+K Meta+K /"
        >
          <Search size={14} className="c-subtle" aria-hidden />
          <span className="hidden min-w-0 truncate whitespace-nowrap text-[13px] c-subtle md:inline">
            {t('Tìm mã, tên doanh nghiệp…')}
          </span>
          <span className="f-mono bd ml-auto hidden px-1.5 py-[1px] text-micro c-subtle md:inline">
            ⌘K
          </span>
        </button>
        <div className="ml-auto hidden lg:block">
          <Freshness />
        </div>
        <LangToggle />
        <Notifications />
        <UserMenu onError={onError} />
      </div>
      <div className="bd-t flex h-8 items-center justify-between gap-3 px-4 lg:hidden">
        <Freshness small />
        <SessionState />
      </div>
      <ScrollProgress value={scrollP} />
    </header>
  )
}
