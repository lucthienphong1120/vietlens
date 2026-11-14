import { Link, useLocation } from '@tanstack/react-router'
import { useT } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cx } from '../../lib/format'
import { Logo } from './Logo'
import { NAV, SETTINGS_ITEM, activeNavId, parentOf, type NavItem } from './nav'

const ACTIVE_STYLE = { background: 'var(--sidebar-accent)', boxShadow: 'inset 2px 0 0 var(--lime)' }

function NavLink({
  item,
  active,
  onNavigate,
  sub,
}: {
  item: NavItem
  active: boolean
  onNavigate?: () => void
  sub?: boolean
}) {
  const Icon = item.icon
  const t = useT()
  return (
    <Link
      to={item.to}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex w-full items-center gap-3 text-[13px] transition-colors',
        sub ? 'h-8 pl-[38px] pr-3 text-[13px]' : 'h-9 px-3',
        active ? 'c-lime' : 'c-muted hv-fg hv-wash',
      )}
      style={active ? ACTIVE_STYLE : undefined}
    >
      <Icon size={sub ? 13 : 15} strokeWidth={1.6} aria-hidden />
      {t(item.label)}
    </Link>
  )
}

function NavGroupItem({
  item,
  activeId,
  onNavigate,
}: {
  item: NavItem
  activeId: ReturnType<typeof activeNavId>
  onNavigate?: () => void
}) {
  const t = useT()
  const inside = parentOf(activeId) === item.id
  const [open, setOpen] = useState(inside)
  useEffect(() => {
    if (inside) setOpen(true)
  }, [inside, activeId])
  const Icon = item.icon
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={`nav-${item.id}`}
        className={cx(
          'flex h-9 w-full items-center gap-3 px-3 text-[13px] transition-colors',
          inside ? 'c-fg' : 'c-muted hv-fg hv-wash',
        )}
      >
        <Icon size={15} strokeWidth={1.6} aria-hidden />
        <span className="flex-1 text-left">{t(item.label)}</span>
        <ChevronDown
          size={13}
          className="c-subtle transition-transform"
          style={{ transform: open ? 'rotate(180deg)' : undefined }}
          aria-hidden
        />
      </button>
      {open && (
        <ul id={`nav-${item.id}`} className="relative">
          <span
            aria-hidden
            className="absolute bottom-1 left-[19px] top-1 w-px"
            style={{ background: 'var(--line)' }}
          />
          {item.children!.map((c) => (
            <li key={c.id}>
              <NavLink item={c} active={activeId === c.id} onNavigate={onNavigate} sub />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function NavList({ label, onNavigate }: { label: string; onNavigate?: () => void }) {
  const { pathname } = useLocation()
  const activeId = activeNavId(pathname)
  const t = useT()
  return (
    <nav aria-label={label} className="space-y-5">
      {NAV.map((g) => (
        <div key={g.group}>
          <div className="f-mono mb-1.5 px-3 text-micro tracking-[0.12em] c-subtle" aria-hidden>
            {t(g.group)}
          </div>
          <ul aria-label={t(g.group)}>
            {g.items.map((it) => (
              <li key={it.id}>
                {it.children ? (
                  <NavGroupItem item={it} activeId={activeId} onNavigate={onNavigate} />
                ) : (
                  <NavLink item={it} active={activeId === it.id} onNavigate={onNavigate} />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}

export function SettingsLink({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation()
  const active = activeNavId(pathname) === 'settings'
  const Icon = SETTINGS_ITEM.icon
  const t = useT()
  return (
    <Link
      to={SETTINGS_ITEM.to}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex h-9 w-full items-center gap-3 px-3 text-[13px] transition-colors',
        active ? 'c-lime' : 'c-muted hv-fg',
      )}
    >
      <Icon size={15} strokeWidth={1.6} aria-hidden /> {t(SETTINGS_ITEM.label)}
    </Link>
  )
}

export function Sidebar() {
  const t = useT()
  return (
    <aside className="bg-side bd-r fixed inset-y-0 left-0 z-30 hidden w-[232px] flex-col md:flex">
      <div className="bd-b flex h-14 items-center px-4">
        <Link to="/dashboard" aria-label={t('Horsemoon, về Tổng quan')}>
          <Logo />
        </Link>
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto px-2 py-5">
        <NavList label={t('Điều hướng terminal')} />
      </div>
      <div className="bd-t space-y-3 p-3">
        <SettingsLink />
      </div>
    </aside>
  )
}
