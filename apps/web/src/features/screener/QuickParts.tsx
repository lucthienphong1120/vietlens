/**
 * Parts shared by the three quick screens (prototype 5850–6162): intent strip, method,
 * checks, footnote, limit badge, price, ticker, "tạm" tag, locked note and the control card.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, SlidersHorizontal, X } from 'lucide-react'
import { TickerLogo } from '../../components/TickerLogo'
import {
  Flash,
  Freshness,
  Locked,
  Pill,
  Segmented,
  type SegOption,
  Select,
} from '../../components/ui'
import { useDismiss } from '../../components/shell/hooks'
import { cx, fmtInt, fmtP } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { pxColor } from '../board/board'
import type { View } from '../../lib/market/types'
import {
  DEFAULT_QF,
  MIN_VALUES,
  SCOPES,
  advCount,
  rankDelta,
  scrBadge,
  staleDay,
  type QuickFilter,
} from './quick'

/** Sticky first column of the wide tables. */
export const stickyCell: CSSProperties = {
  position: 'sticky',
  left: 0,
  zIndex: 1,
  background: 'var(--panel)',
}

/** What a screen is for, in one strip under the title: the question, how often it changes, what next. */
export function ScrIntent({ q, rhythm, action }: { q: string; rhythm: string; action: string }) {
  const t = useT()
  return (
    <div className="bd mb-4 grid gap-px sm:grid-cols-3" style={{ background: 'var(--line)' }}>
      {[
        ['Trả lời câu hỏi', q],
        ['Nhịp cập nhật', rhythm],
        ['Hành động tiếp theo', action],
      ].map(([k, v]) => (
        <div key={k} className="bg-panel px-4 py-3">
          <div className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">{t(k)}</div>
          <div className="mt-1 text-[13px]">{t(v)}</div>
        </div>
      ))}
    </div>
  )
}

/** Collapsible "Cách tính": [term, formula] rows and an optional note. */
export function ScrMethod({ items, note }: { items: [string, string][]; note?: string }) {
  const t = useT()
  return (
    <details className="bd-t group px-4 py-3 md:px-5">
      <summary className="f-mono hv-fg cursor-pointer select-none text-micro uppercase tracking-[0.12em] c-subtle">
        {t('Cách tính')}
      </summary>
      <dl className="mt-3 grid gap-x-6 gap-y-2 md:grid-cols-2">
        {items.map(([k, v]) => (
          <div key={k} className="text-[12px]">
            <dt className="c-muted">{t(k)}</dt>
            <dd className="f-mono mt-0.5 whitespace-normal text-micro c-fg">{t(v)}</dd>
          </div>
        ))}
      </dl>
      {note && <p className="mt-3 text-[12px] c-subtle">{t(note)}</p>}
    </details>
  )
}

/** Measurement checklist with the measured values. */
export function ScrChecks({
  items,
  temp,
}: {
  items: { label: string; met: boolean; value: string }[]
  /** Values still come from the last close (intraday). */
  temp?: boolean
}) {
  const t = useT()
  return (
    <ul className="grid gap-y-1.5">
      {items.map((x) => (
        <li key={x.label} className="flex items-center gap-2 text-[12px]">
          {x.met ? (
            <Check size={12} className="shrink-0 c-lime" aria-label={t('đạt')} />
          ) : (
            <X size={12} className="shrink-0 c-coral" aria-label={t('chưa đạt')} />
          )}
          <span className={cx('flex-1', !x.met && 'c-muted')}>{t(x.label)}</span>
          <span className="f-mono text-micro c-muted">
            {x.value}
            {temp && <TempTag />}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function ScrFootnote({ thin, extra }: { thin: number; extra?: string }) {
  const t = useT()
  return (
    <p className="f-mono bd-t px-4 py-3 text-micro c-subtle md:px-5">
      {t(
        'Giá điều chỉnh theo sự kiện quyền · kỳ tính theo phiên · đã loại {n} mã thanh khoản thấp (GTGD TB20 dưới ngưỡng hoặc < 18/20 phiên có giao dịch).',
      ).replace('{n}', String(thin))}{' '}
      {extra ? t(extra) : ''}
    </p>
  )
}

/** "Trần ×n" / "Sàn ×n" for sessions at the limit among the last 5. */
export function ScrLimitBadge({ ceil5, floor5 }: { ceil5: number; floor5: number }) {
  const t = useT()
  if (!ceil5 && !floor5) return null
  const up = ceil5 >= floor5
  const n = up ? ceil5 : floor5
  return (
    <Pill
      size="sm"
      color={up ? 'var(--mint)' : 'var(--sky)'}
      title={`${n} ${t('phiên')} ${t(up ? 'trần' : 'sàn')} ${t('trong 5 phiên gần nhất')}`}
    >
      {t(up ? 'Trần' : 'Sàn')} ×{n}
    </Pill>
  )
}

/** Price coloured by the board convention (ceiling mint, floor sky, ref gold). */
export function ScrPrice({
  row,
}: {
  row: { price: number; ref: number; ceil: number; floor: number }
}) {
  return (
    <Flash value={row.price} className="num">
      <span style={{ color: pxColor(row.price, row) }}>{fmtP(row.price)}</span>
    </Flash>
  )
}

/** Symbol + "exchange · sector" (or `sub`), links to the stock page. */
export function ScrTicker({
  row,
  sub,
}: {
  row: { symbol: string; exchange: string; sector: string }
  sub?: string
}) {
  const t = useT()
  return (
    <Link
      to="/dashboard/stocks/$symbol"
      params={{ symbol: row.symbol.toLowerCase() }}
      className="block text-left"
      onClick={(e) => e.stopPropagation()}
      aria-label={`${t('Mở')} ${row.symbol}`}
    >
      <span className="f-mono hv-lime text-[13px] c-fg">{row.symbol}</span>{' '}
      <TickerLogo symbol={row.symbol} />
      <span className="block text-micro c-subtle">
        {sub ?? `${row.exchange} · ${t(row.sector)}`}
      </span>
    </Link>
  )
}

/** Marks a value that is still the last close's during the session. */
export function TempTag({
  title = 'Tạm: tính theo phiên đóng cửa gần nhất, cập nhật sau khi đóng cửa',
}: {
  title?: string
}) {
  const t = useT()
  return (
    <span className="f-mono ml-1 text-micro c-gold" title={t(title)}>
      {t('tạm')}
    </span>
  )
}

/** ▲n / ▼n: the rank change if the list were re-sorted now (only while streaming). */
export function RankDelta({
  i,
  keys,
  sym,
  show,
}: {
  i: number
  keys: string[]
  sym: string
  show: boolean
}) {
  const t = useT()
  const d = rankDelta(i, keys, sym)
  if (!show || d === 0) return null
  return (
    <span
      className="ml-1 text-micro"
      style={{ color: d > 0 ? 'var(--lime)' : 'var(--coral)' }}
      title={t('Thứ hạng nếu xếp lại ngay')}
    >
      {d > 0 ? '▲' : '▼'}
      {Math.abs(d)}
    </span>
  )
}

/** Free: how many names sit behind the upgrade (count from the server, never a guess). */
export function LockedNote({
  n,
  universe,
  action = 'quét',
}: {
  n: number
  universe: number
  action?: string
}) {
  const t = useT()
  if (!n) return null
  return (
    <div className="bd-t p-3">
      <Locked
        rows={1}
        cols={4}
        benefit={t('Còn {n} mã ngoài VN30. Gói Pro {action} toàn bộ {total} mã.')
          .replace('{n}', String(n))
          .replace('{action}', t(action))
          .replace('{total}', fmtInt(universe))}
      />
    </div>
  )
}

export interface ControlCardProps<G extends string> {
  /** Left label of the title row, e.g. "Tăng mạnh nhất". */
  title: ReactNode
  /** The title-row switch (periods, groups). */
  group: { label: string; value: G; options: SegOption<G>[]; onChange: (v: G) => void }
  /** Meta of the shown view: closing day for the freshness badge, stale-table notice. */
  meta: View<unknown>['meta']
  /** The view carries today's quotes (result.intraday): the badge is dated today. */
  intraday: boolean
  qf: QuickFilter
  onQf: (patch: Partial<QuickFilter>) => void
  free: boolean
  /** Name of the selected sector for its chip (falls back to the id). */
  sectorName?: string
  /** Extra removable chips, e.g. "Xếp theo: tăng ổn định". */
  chips?: { label: string; aria: string; onClear: () => void }[]
  /** Page options that differ from default (adds to the popover badge). */
  advN?: number
  onReset: () => void
  /** Next to the freshness label, e.g. the ↻ button. */
  slot?: ReactNode
  /** Page-specific popover controls, shown above the shared floor and hide-locked options. */
  children?: ReactNode
}

/** Two-row control card: title + switch + freshness, then scope, chips, reset and "Tuỳ chỉnh". */
export function ControlCard<G extends string>(p: ControlCardProps<G>) {
  const t = useT()
  const { qf, onQf, free } = p
  const [adv, setAdv] = useState(false)
  const advRef = useRef<HTMLSpanElement>(null)
  const closeAdv = useCallback(() => setAdv(false), [])
  useDismiss(advRef, adv, closeAdv)
  const advN =
    (p.advN ?? 0) +
    advCount(
      { minValue: qf.minValue, hideLocked: qf.hideLocked },
      { minValue: DEFAULT_QF.minValue, hideLocked: DEFAULT_QF.hideLocked },
    )
  const staleAt = staleDay(p.meta)
  const dirty = advN > 0 || !!qf.sector || (!free && qf.scope !== 'all')
  const scroll = { whiteSpace: 'nowrap' } as const
  return (
    <div className="bd bg-panel mb-3">
      <div className="bd-b flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <span className="text-[14px]">{typeof p.title === 'string' ? t(p.title) : p.title}</span>
        <div className="scroll-thin max-w-full overflow-x-auto" style={scroll}>
          <Segmented
            label={t(p.group.label)}
            value={p.group.value}
            onChange={p.group.onChange}
            options={p.group.options}
          />
        </div>
        <span className="ml-auto flex items-center gap-2">
          <Freshness small {...scrBadge(p.meta, p.intraday, new Date())} />
          {p.slot}
        </span>
      </div>
      {staleAt && (
        <p role="status" className="bd-b px-4 py-2 text-[12px] c-gold">
          {t('Số đo ngày {d}, chưa cập nhật phiên mới nhất.').replace('{d}', staleAt)}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
        <span className="f-mono mr-1 text-micro uppercase tracking-[0.12em] c-subtle">
          {t('Phạm vi')}
        </span>
        <div className="scroll-thin max-w-full overflow-x-auto" style={scroll}>
          <Segmented
            size="sm"
            label={t('Phạm vi')}
            value={free ? 'vn30' : qf.scope}
            onChange={(v) => onQf({ scope: v })}
            options={SCOPES.map((o) => ({
              ...o,
              l: t(o.l),
              locked: free && o.v !== 'vn30',
              lockNote: t('Gói Pro xếp hạng toàn thị trường'),
            }))}
          />
        </div>
        {qf.sector && (
          <button
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            onClick={() => onQf({ sector: '' })}
            aria-label={t('Bỏ lọc ngành')}
          >
            {t('Ngành')}: {t(p.sectorName ?? qf.sector)} <X size={11} />
          </button>
        )}
        {p.chips?.map((c) => (
          <button
            key={c.label}
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            onClick={c.onClear}
            aria-label={t(c.aria)}
          >
            {t(c.label)} <X size={11} />
          </button>
        ))}
        {dirty && (
          <button
            className="hv-lime text-[12px] underline underline-offset-2 c-subtle"
            onClick={p.onReset}
          >
            {t('Đặt lại')}
          </button>
        )}
        <span className="relative ml-auto" ref={advRef}>
          <button
            className={buttonVariants({ variant: advN ? 'default' : 'ghost', size: 'sm' })}
            aria-expanded={adv}
            aria-haspopup="dialog"
            onClick={() => setAdv((x) => !x)}
          >
            <SlidersHorizontal size={12} /> {t('Tuỳ chỉnh')}
            {advN ? ` · ${advN}` : ''}
          </button>
          {adv && (
            <div
              role="dialog"
              aria-label={t('Tuỳ chỉnh xếp hạng')}
              className="bd bg-panel absolute right-0 top-full z-20 mt-1.5 w-[290px] space-y-4 p-4"
              style={{ boxShadow: '0 12px 32px rgba(0,0,0,.18)' }}
            >
              {p.children}
              <div>
                <div className="mb-1.5 text-[13px]">{t('Thanh khoản tối thiểu')}</div>
                <Select
                  className="!h-8 !text-[13px]"
                  aria-label={t('GTGD tối thiểu')}
                  value={qf.minValue}
                  onChange={(e) => onQf({ minValue: +e.target.value })}
                >
                  {MIN_VALUES.map((v) => (
                    <option key={v} value={v}>
                      {t('GTGD TB 20 phiên ≥')} {v} {t('tỷ')}
                    </option>
                  ))}
                </Select>
              </div>
              <label className="flex cursor-pointer items-start gap-2 text-[13px]">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={qf.hideLocked}
                  onChange={(e) => onQf({ hideLocked: e.target.checked })}
                />
                <span>
                  {t('Ẩn mã đang khoá trần/sàn')}
                  <span className="block text-[12px] c-subtle">
                    {t('Giá khoá trần/sàn chưa phải giá cân bằng.')}
                  </span>
                </span>
              </label>
            </div>
          )}
        </span>
      </div>
    </div>
  )
}
