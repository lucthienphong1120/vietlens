import { Link, useLocation } from '@tanstack/react-router'
import { useT } from '../../lib/i18n'
import { LayoutDashboard, Menu, Radar, Star, Waves } from 'lucide-react'
import { cx } from '../../lib/format'
import { activeNavId, type NavId, type NavPath } from './nav'

const ITEMS: { id: NavId; label: string; icon: typeof Menu; to: NavPath }[] = [
  { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard, to: '/dashboard' },
  { id: 'sectors', label: 'Sóng ngành', icon: Waves, to: '/dashboard/sectors' },
  { id: 'radar', label: 'Radar', icon: Radar, to: '/dashboard/radar' },
  { id: 'watchlist', label: 'Watchlist', icon: Star, to: '/dashboard/watchlist' },
]

/** Bottom tab bar below 768px (09 §4): 4 shortcuts + "Thêm" opening the drawer. */
export function MobileTabBar({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const { pathname } = useLocation()
  const activeId = activeNavId(pathname)
  const t = useT()
  return (
    <nav
      className="bg-side bd-t fixed inset-x-0 bottom-0 z-30 grid h-[60px] grid-cols-5 md:hidden"
      aria-label={t('Điều hướng nhanh')}
      style={{ paddingBottom: 'env(safe-area-inset-bottom)', boxSizing: 'content-box' }}
    >
      {ITEMS.map((it) => {
        const active = activeId === it.id
        const Icon = it.icon
        return (
          <Link
            key={it.id}
            to={it.to}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'flex flex-col items-center justify-center gap-1',
              active ? 'c-lime' : 'c-muted',
            )}
            style={active ? { boxShadow: 'inset 0 2px 0 var(--lime)' } : undefined}
          >
            <Icon size={18} strokeWidth={1.6} aria-hidden />
            <span className="text-micro">{t(it.label)}</span>
          </Link>
        )
      })}
      <button
        type="button"
        onClick={onMore}
        className="flex flex-col items-center justify-center gap-1 c-muted"
        aria-label={t('Thêm trang')}
        aria-expanded={moreOpen}
        aria-haspopup="dialog"
      >
        <Menu size={18} strokeWidth={1.6} aria-hidden />
        <span className="text-micro" aria-hidden>
          {t('Thêm trang') === 'Thêm trang' ? 'Thêm' : 'More'}
        </span>
      </button>
    </nav>
  )
}
