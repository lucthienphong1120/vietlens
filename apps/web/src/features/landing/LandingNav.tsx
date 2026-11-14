/** Sticky landing header (prototype LandingNav): section anchors, auth links, scroll progress. */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { LangToggle, useI18n, useT } from '../../lib/i18n'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Menu, Moon, Sun, X } from 'lucide-react'
import { cx } from '../../lib/format'
import { FLAGS, useHm } from '../../lib/hm-state'
import { useApp } from '../../lib/AppProvider'
import { navLinks } from './content'
import { prefersReducedMotion } from '../../lib/theme'
import { Logo, ScrollProgress, scrollToId, useHeaderScroll } from './primitives'

function ThemeToggle() {
  const { theme, toggleTheme } = useHm()
  const light = theme === 'light'
  const t = useT()
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
      aria-label={t(light ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng')}
      title={t(light ? 'Giao diện tối' : 'Giao diện sáng')}
    >
      {light ? (
        <Moon size={16} strokeWidth={1.6} aria-hidden />
      ) : (
        <Sun size={16} strokeWidth={1.6} aria-hidden />
      )}
    </button>
  )
}

/** `sections` = the method and features sections are on the page (not on the no-data page). */
export function LandingNav({ sections }: { sections: boolean }) {
  const { profile } = useApp()
  const { t } = useI18n()
  const links = navLinks(sections)
  const [open, setOpen] = useState(false)
  const header = useRef<HTMLElement>(null)
  const { scrolled, deep } = useHeaderScroll(header)
  const [active, setActive] = useState<string | null>(null)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const els = navLinks(sections)
      .map(([id]) => document.getElementById(id))
      .filter((e): e is HTMLElement => !!e)
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (vis.length) setActive(vis[0].target.id)
      },
      { rootMargin: '-35% 0px -55% 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [sections])
  const activeId = deep ? active : null
  const nav = (e: MouseEvent, id: string) => {
    e.preventDefault()
    setOpen(false)
    scrollToId(id)
    history.replaceState(null, '', `#${id}`)
  }
  return (
    <header
      ref={header}
      className="sticky top-0 z-40"
      data-scrolled={scrolled ? 'true' : 'false'}
      style={{
        background: scrolled ? 'rgba(var(--bg-rgb),.86)' : 'rgba(var(--bg-rgb),0)',
        backdropFilter: scrolled ? 'blur(10px)' : 'none',
        borderBottom: `1px solid ${scrolled ? 'var(--line)' : 'transparent'}`,
        transition: 'background-color .3s ease, border-bottom-color .3s ease',
      }}
    >
      {/* a constant height: a sticky bar that resizes shifts the whole page under the reader */}
      <div className="mx-auto flex h-[60px] max-w-[1320px] items-center gap-3 px-5 md:gap-6 md:px-8">
        <a
          href="#dau-trang"
          className="min-w-0"
          onClick={(e) => {
            e.preventDefault()
            window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
          }}
          aria-label={t('Horsemoon, về đầu trang')}
        >
          <Logo />
        </a>
        <nav aria-label={t('Mục trang')} className="ml-6 hidden items-center gap-1 lg:flex">
          {links.map(([id, l]) => (
            <a
              key={id}
              href={`#${id}`}
              onClick={(e) => nav(e, id)}
              aria-current={activeId === id ? 'location' : undefined}
              className={cx(
                'hv-lime inline-flex h-9 items-center px-3 text-[13px] transition-colors',
                activeId === id ? 'c-lime' : 'c-muted',
              )}
            >
              {t(l)}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {/* Below sm there is no room beside the logo and CTA, so the switch lives in the menu. */}
          <LangToggle className="max-sm:hidden" />
          {/* like the language switch, the theme toggle moves into the menu on a phone */}
          {FLAGS.lightTheme && (
            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
          )}
          {profile ? (
            <Link to="/dashboard" className={cn(buttonVariants(), 'shrink-0 max-lg:!h-11')}>
              {t('Vào ứng dụng')} <ArrowRight size={13} aria-hidden />
            </Link>
          ) : (
            <>
              <Link
                to="/sign-in"
                className={cn(buttonVariants({ variant: 'ghost' }), 'hidden sm:inline-flex')}
              >
                {t('Đăng nhập')}
              </Link>
              <Link to="/sign-up" className={cn(buttonVariants(), 'shrink-0 max-lg:!h-11')}>
                <span className="sm:hidden">{t('Bắt đầu')}</span>
                <span className="hidden sm:inline">{t('Bắt đầu miễn phí')}</span>{' '}
                <ArrowRight size={13} aria-hidden />
              </Link>
            </>
          )}
          <button
            type="button"
            className={cn(
              buttonVariants({ variant: 'outline' }),
              '!h-11 !w-11 shrink-0 !px-0 lg:hidden',
            )}
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="landing-menu"
            aria-label="Menu"
          >
            {open ? <X size={16} aria-hidden /> : <Menu size={16} aria-hidden />}
          </button>
        </div>
      </div>
      {open && (
        <nav
          id="landing-menu"
          className="bd-t bg-side view-in px-5 py-3 lg:hidden"
          aria-label={t('Mục trang (di động)')}
        >
          {links.map(([id, l]) => (
            <a
              key={id}
              href={`#${id}`}
              onClick={(e) => nav(e, id)}
              aria-current={activeId === id ? 'location' : undefined}
              className={cx(
                'bd-b flex h-11 w-full items-center text-left text-[14px] last:border-0',
                activeId === id && 'c-lime',
              )}
            >
              {t(l)}
            </a>
          ))}
          {!profile && (
            <Link
              to="/sign-in"
              className="bd-b flex h-11 w-full items-center text-[14px] sm:hidden"
              onClick={() => setOpen(false)}
            >
              {t('Đăng nhập')}
            </Link>
          )}
          <div className="mt-3 flex items-center justify-between sm:hidden">
            <LangToggle />
            {FLAGS.lightTheme && <ThemeToggle />}
          </div>
        </nav>
      )}
      <ScrollProgress />
    </header>
  )
}
