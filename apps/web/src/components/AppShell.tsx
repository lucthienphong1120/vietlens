/**
 * Dashboard shell (prototype `AppShell`, dashboard branch): skip link, grain, fixed
 * sidebar (md+), sticky top bar, "down" banner, main container + footer, mobile tab
 * bar + drawer, command palette and global shortcuts (⌘K / Ctrl+K, "/").
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from '@tanstack/react-router'
import { AlertTriangle } from 'lucide-react'
import { Button, ErrorMessage } from './ui'
import { mix } from '../lib/format'
import { useApp } from '../lib/AppProvider'
import { useHm } from '../lib/hm-state'
import { useI18n } from '../lib/i18n'
import { Sidebar } from './shell/Sidebar'
import { Topbar } from './shell/Topbar'
import { CommandPalette } from './shell/CommandPalette'
import { MobileTabBar } from './shell/MobileTabBar'
import { Drawer } from './shell/Drawer'
import { Footer, PageSkeleton } from './shell/Footer'

const isTyping = (el: Element | null) =>
  !!el && ((el as HTMLElement).isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))

export function AppShell() {
  const app = useApp()
  const hm = useHm()
  const { t, lang } = useI18n()
  const { setPaletteOpen } = hm
  const { pathname } = useLocation()
  const [drawer, setDrawer] = useState(false)
  const [error, setError] = useState('')
  const mainRef = useRef<HTMLElement>(null)
  const first = useRef(true)
  const closeDrawer = useCallback(() => setDrawer(false), [])

  // route change: close overlays, move focus to the content (prototype `go`)
  useEffect(() => {
    setDrawer(false)
    setPaletteOpen(false)
    if (first.current) {
      first.current = false
      return
    }
    mainRef.current?.focus({ preventScroll: true })
  }, [pathname, setPaletteOpen])

  // global shortcuts: ⌘K / Ctrl+K toggles, "/" opens (outside text fields)
  useEffect(() => {
    let open = hm.paletteOpen
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open = !open
        setPaletteOpen(open)
      } else if (
        e.key === '/' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isTyping(document.activeElement)
      ) {
        e.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [hm.paletteOpen, setPaletteOpen])

  // time of the last good price when the source goes down
  const [downAt, setDownAt] = useState<string | null>(null)
  const isDown = hm.freshEff === 'down'
  useEffect(() => {
    setDownAt(isDown ? hm.clock.slice(0, 5) : null)
    // only re-capture when the state flips, not on every clock tick
  }, [isDown])

  return (
    <>
      <div className="hm-grain" aria-hidden />
      <a
        href="#noi-dung"
        className={cn(
          buttonVariants(),
          'sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[100]',
        )}
      >
        {t('Bỏ qua tới nội dung')}
      </a>
      <Sidebar />
      <div className="relative z-[2] md:pl-[232px]">
        <Topbar onError={setError} />
        {isDown && (
          <div
            role="alert"
            className="bd-b flex items-center gap-2 px-4 py-2 text-[13px] md:px-6"
            style={{ background: mix('var(--coral)', 8) }}
          >
            <AlertTriangle size={13} className="shrink-0 c-coral" aria-hidden />
            <span>
              {lang === 'en'
                ? `Price feed under maintenance. Showing the last known prices${downAt ? ` as of ${downAt}` : ''}. Analysis and plans still work.`
                : `Nguồn giá đang bảo trì. Số liệu hiển thị là giá gần nhất${downAt ? ` lúc ${downAt}` : ''}. Phân tích và kế hoạch vẫn dùng được.`}
            </span>
          </div>
        )}
        <main
          id="noi-dung"
          ref={mainRef}
          tabIndex={-1}
          className="mx-auto max-w-[1520px] px-4 pb-[88px] pt-6 outline-none md:px-6 md:pb-8 md:pt-9 xl:px-8"
        >
          <ErrorMessage message={app.error || error} />
          {app.ready ? (
            <div key={pathname} className="view-in">
              <Outlet />
            </div>
          ) : app.error ? (
            <Button onClick={() => void app.reload()}>{t('Thử lại')}</Button>
          ) : (
            <PageSkeleton />
          )}
          <Footer />
        </main>
      </div>
      <MobileTabBar onMore={() => setDrawer(true)} moreOpen={drawer} />
      <Drawer open={drawer} onClose={closeDrawer} />
      <CommandPalette />
    </>
  )
}
