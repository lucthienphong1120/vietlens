import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Logo } from './Logo'
import { NavList, SettingsLink } from './Sidebar'
import { useT } from '../../lib/i18n'

/** Mobile drawer with the full nav (< 768px). Esc / backdrop close, focus trapped. */
export function Drawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const tr = useT()
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    const focusables = () =>
      Array.from(
        ref.current?.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      )
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key !== 'Tab') return
      const f = focusables()
      if (!f.length) return
      if (e.shiftKey && document.activeElement === f[0]) {
        e.preventDefault()
        f[f.length - 1].focus()
      } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
        e.preventDefault()
        f[0].focus()
      }
    }
    document.addEventListener('keydown', k)
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>('[data-close]')?.focus(), 20)
    return () => {
      document.removeEventListener('keydown', k)
      clearTimeout(t)
      opener?.focus?.()
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-[70] md:hidden"
      style={{ background: 'rgba(3,8,6,.7)' }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="bg-side bd-l view-in absolute inset-y-0 right-0 flex w-[86%] max-w-[320px] flex-col"
      >
        <div className="bd-b flex h-14 items-center justify-between px-4">
          <Logo small />
          <button
            type="button"
            data-close
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            onClick={onClose}
            aria-label={tr('Đóng menu')}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-2 py-4">
          <NavList label={tr('Điều hướng trong menu')} onNavigate={onClose} />
        </div>
        <div className="bd-t space-y-3 p-3">
          <SettingsLink onNavigate={onClose} />
        </div>
      </div>
    </div>
  )
}
