/**
 * ⌘K / Ctrl+K / "/" command palette (prototype `CommandPalette`).
 * Symbols come from the `searchSymbols` server fn (Gateway /internal/v1/search: symbol
 * prefix, then accent-insensitive name; debounced); pages from the nav config. Arrow
 * keys, Enter, Esc.
 */
import { TickerLogo } from '../TickerLogo'
import { useT } from '../../lib/i18n'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { CornerDownLeft, Search } from 'lucide-react'
import { cx, norm } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { searchSymbols } from '../../lib/market/api'
import type { SymbolHit } from '../../lib/market/types'
import { NAV_FLAT, type NavItem } from './nav'

type Result =
  { type: 'page'; id: string; item: NavItem } | { type: 'stock'; id: string; s: SymbolHit }

const DEBOUNCE_MS = 120

export function CommandPalette() {
  const t = useT()
  const { paletteOpen: open, setPaletteOpen } = useHm()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const [stocks, setStocks] = useState<SymbolHit[]>([])
  const [pending, setPending] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const onClose = () => setPaletteOpen(false)

  // reset + focus on open, restore focus on close
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    setQ('')
    setI(0)
    const t = setTimeout(() => inputRef.current?.focus(), 20)
    return () => {
      clearTimeout(t)
      opener?.focus?.()
    }
  }, [open])

  // debounced async symbol search; stale responses are dropped
  useEffect(() => {
    if (!open) return
    let alive = true
    const n = q.trim()
    setPending(true)
    const t = setTimeout(
      () => {
        searchSymbols({ data: { q: n, limit: n ? 8 : 5 } })
          .then((rows) => alive && setStocks(rows))
          .catch(() => alive && setStocks([]))
          .finally(() => alive && setPending(false))
      },
      n ? DEBOUNCE_MS : 0,
    )
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, open])

  const results = useMemo<Result[]>(() => {
    const n = norm(q.trim())
    const pages: Result[] = NAV_FLAT.filter(
      (p) => !n || norm(`${p.parent ?? ''} ${p.label}`).includes(n) || p.to.includes(n),
    ).map((p) => ({
      type: 'page',
      id: p.id,
      item: p,
    }))
    const st: Result[] = stocks.map((s) => ({ type: 'stock', id: s.symbol, s }))
    return n ? [...st, ...pages.slice(0, 5)] : [...pages.slice(0, 6), ...st]
  }, [q, stocks])

  useEffect(() => setI(0), [q])
  useEffect(() => {
    if (i >= results.length) setI(Math.max(0, results.length - 1))
  }, [results.length, i])
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [i])

  if (!open) return null
  const pick = (r?: Result) => {
    if (!r) return
    if (r.type === 'page') void navigate({ to: r.item.to })
    else
      void navigate({
        to: '/dashboard/stocks/$symbol',
        params: { symbol: r.s.symbol.toLowerCase() },
      })
    onClose()
  }
  const optId = (r: Result) => `cmd-${r.type}-${r.id}`
  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center px-3 pt-[10vh]"
      style={{ background: 'rgba(3,8,6,.7)', backdropFilter: 'blur(3px)' }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('Bảng lệnh')}
        className="bg-pop bd view-in w-full max-w-[600px]"
      >
        <div className="bd-b flex h-14 items-center gap-3 px-4">
          <Search size={16} className="c-subtle" aria-hidden />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setI((x) => Math.min(results.length - 1, x + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setI((x) => Math.max(0, x - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                pick(results[i])
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              } else if (e.key === 'Tab') e.preventDefault() // focus stays in the palette
            }}
            placeholder={t('Gõ mã (SSI), tên không dấu (hoa phat) hoặc trang…')}
            className="ph-subtle min-w-0 flex-1 bg-transparent text-[15px] outline-none"
            role="combobox"
            aria-label={t('Tìm kiếm')}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="cmd-list"
            aria-activedescendant={results[i] ? optId(results[i]) : undefined}
          />
          <span className="f-mono bd px-1.5 text-micro c-subtle" aria-hidden>
            ESC
          </span>
        </div>
        <ul
          ref={listRef}
          id="cmd-list"
          role="listbox"
          aria-label={t('Kết quả')}
          aria-busy={pending}
          className="scroll-thin max-h-[52vh] overflow-y-auto py-2"
        >
          {results.length === 0 && !pending && (
            <li role="presentation" className="px-4 py-8 text-center text-[13px] c-muted">
              {t('Không tìm thấy')} “{q}”. {t('Thử mã 3 ký tự hoặc tên không dấu.')}
            </li>
          )}
          {results.map((r, k) => {
            const first = k === 0 || results[k - 1].type !== r.type
            const sel = k === i
            return (
              <Fragment key={r.type + r.id}>
                {first && (
                  <li
                    role="presentation"
                    className="f-mono px-4 pb-1 pt-2 text-micro tracking-[0.12em] c-subtle"
                  >
                    {r.type === 'page' ? t('TRANG') : t('CỔ PHIẾU')}
                  </li>
                )}
                <li
                  id={optId(r)}
                  role="option"
                  aria-selected={sel}
                  onMouseEnter={() => setI(k)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(r)}
                  className={cx(
                    'mx-2 flex h-11 cursor-pointer items-center gap-3 px-3',
                    sel && 'bg-acc',
                  )}
                  style={sel ? { boxShadow: 'inset 2px 0 0 var(--lime)' } : undefined}
                >
                  {r.type === 'page' ? (
                    <r.item.icon size={15} className="c-subtle" aria-hidden />
                  ) : (
                    <span className="f-mono w-10 text-[13px] c-lime">{r.s.symbol}</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">
                      {r.type === 'page'
                        ? `${r.item.parent ? t(r.item.parent) + ' · ' : ''}${t(r.item.label)}`
                        : r.s.name}
                    </span>
                    <span className="f-mono block truncate text-micro c-subtle">
                      {r.type === 'page' ? r.item.to : `${r.s.exchange} · ${t(r.s.sector)}`}
                    </span>
                  </span>
                  {r.type === 'stock' && <TickerLogo symbol={r.s.symbol} />}
                  {r.type === 'stock' && r.s.vn30 && (
                    <span className="f-mono text-micro c-subtle">VN30</span>
                  )}
                  {sel && <CornerDownLeft size={13} className="c-subtle" aria-hidden />}
                </li>
              </Fragment>
            )
          })}
        </ul>
        <div
          className="f-mono bd-t flex h-9 items-center gap-4 px-4 text-micro c-subtle"
          aria-hidden
        >
          <span>↑↓ {t('di chuyển')}</span>
          <span>↵ {t('mở')}</span>
          <span className="ml-auto hidden sm:inline">{t('Tìm không dấu')}: “duc giang” → DGC</span>
        </div>
      </div>
    </div>
  )
}
