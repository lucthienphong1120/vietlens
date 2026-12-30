/**
 * Watchlist (prototype `Watchlist`) merged with the persisted-workspace features of
 * the pre-port page: target price + note per symbol, edit, remove, search.
 * Membership toggles through useHm().toggleWatch (stars in every StockTable) and
 * respects TIERS[tier].watchlistMax. Quotes come from getQuotes(watch) because
 * the list lives in the client workspace (the route loader cannot know it).
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Pencil, Search, Trash2 } from 'lucide-react'
import { useApp, message } from '../../lib/AppProvider'
import { TIERS } from '../../lib/domain'
import { cx, fmtP, norm } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import type { QuoteRow } from '../../server/market-reader.server'
import type { WatchItem } from '../../lib/workspace'
import { TickerLogo } from '../../components/TickerLogo'
import {
  Button,
  Dialog,
  EmptyState,
  ErrorMessage,
  ErrorState,
  Field,
  Flash,
  Freshness,
  PageTitle,
  Panel,
  Pct,
  SkeletonBlock,
  Input,
} from '../../components/ui'
import { useT } from '../../lib/i18n'
import { getQuotes, searchSymbols } from './api'
import { useSymbolSearch } from './TradeForm'

interface FormState {
  symbol: string
  target: string
  note: string
}
const blank: FormState = { symbol: '', target: '', note: '' }

export function WatchlistPage() {
  const app = useApp()
  const t = useT()
  const { watch, tier } = useHm()
  const max = TIERS[tier].watchlistMax
  const items = app.data.watchlist

  /* quotes for the watched symbols */
  const [rows, setRows] = useState<QuoteRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const key = watch.join(',')
  const load = useCallback(() => {
    let alive = true
    setFailed(false)
    const symbols = key ? key.split(',') : []
    if (!symbols.length) {
      setRows([])
      return () => {}
    }
    getQuotes({ data: { symbols } })
      .then((v) => {
        if (!alive) return
        setRows(v.data)
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [key])
  useEffect(() => load(), [load])
  const rowBy = useMemo(() => new Map((rows ?? []).map((r) => [r.symbol, r])), [rows])

  /* add / edit form */
  const [form, setForm] = useState<FormState>(blank)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState('')
  const hits = useSymbolSearch(form.symbol, !editing)
  const options = hits.filter((x) => !watch.includes(x.symbol))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const symbol = form.symbol.trim().toUpperCase()
    const target = form.target.trim() ? Number(form.target.replace(',', '.')) : null
    if (target != null && !(target > 0)) return setError(t('Giá mục tiêu phải lớn hơn 0.'))
    if (!editing) {
      const found = (await searchSymbols({ data: { q: symbol, limit: 8 } })).find(
        (r) => r.symbol === symbol,
      )
      if (!found)
        return setError(
          symbol ? t('Không tìm thấy mã {s}.').replace('{s}', symbol) : t('Không tìm thấy mã này.'),
        )
      if (watch.includes(symbol))
        return setError(t('{s} đã có trong watchlist.').replace('{s}', symbol))
      if (items.length >= max)
        return setError(
          t('Gói {p} theo dõi tối đa {n} mã. Nâng cấp Pro để theo dõi không giới hạn.')
            .replace('{p}', TIERS[tier].name)
            .replace('{n}', String(max)),
        )
    }
    const item: WatchItem = { symbol: editing ?? symbol, target, note: form.note.trim() }
    try {
      await app.save((w) => ({
        ...w,
        watchlist: editing
          ? w.watchlist.map((x) => (x.symbol === editing ? item : x))
          : [...w.watchlist, item],
      }))
      setForm(blank)
      setEditing(null)
      app.notify(
        (editing ? t('Đã cập nhật {s}.') : t('Đã thêm {s} vào watchlist.')).replace(
          '{s}',
          item.symbol,
        ),
      )
    } catch (err) {
      setError(message(err))
    }
  }
  const startEdit = (item: WatchItem) => {
    setEditing(item.symbol)
    setError('')
    setForm({
      symbol: item.symbol,
      target: item.target == null ? '' : String(item.target),
      note: item.note,
    })
  }
  const cancelEdit = () => {
    setEditing(null)
    setForm(blank)
    setError('')
  }

  /* remove (confirm dialog) */
  const [removing, setRemoving] = useState<string | null>(null)
  async function remove(symbol: string) {
    try {
      await app.save((w) => ({ ...w, watchlist: w.watchlist.filter((x) => x.symbol !== symbol) }))
      if (editing === symbol) cancelEdit()
      app.notify(t('Đã bỏ {s} khỏi watchlist.').replace('{s}', symbol))
    } catch (err) {
      setError(message(err))
    }
    setRemoving(null)
  }

  /* notes table search */
  const [query, setQuery] = useState('')
  const shown = items.filter((w) =>
    norm(`${w.symbol} ${rowBy.get(w.symbol)?.name ?? ''} ${w.note}`).includes(norm(query.trim())),
  )
  const wide = items.length === 0

  return (
    <>
      <PageTitle
        eyebrow="Watchlist"
        title={t('Ít mã, theo sát.')}
        desc={t(
          'Danh sách theo dõi đồng bộ với cảnh báo. Bấm ngôi sao ở bất kỳ bảng nào để thêm hoặc bỏ mã.',
        )}
        right={<Freshness />}
      />
      <div className="grid grid-cols-12 gap-3">
        <Panel
          className="col-span-12"
          eyebrow={t('01 / ĐANG THEO DÕI')}
          title={`${items.length} ${t('mã')}`}
          noPad
          right={
            Number.isFinite(max) ? (
              <span className="f-mono text-micro c-subtle">
                {items.length} / {max} {t('mã')}
              </span>
            ) : undefined
          }
        >
          {failed ? (
            <div className="p-4 md:p-5">
              <ErrorState text={t('Chưa tải được giá các mã đang theo dõi')} onRetry={load} />
            </div>
          ) : rows == null ? (
            <div className="p-4 md:p-5">
              <SkeletonBlock lines={5} />
            </div>
          ) : (
            <>
              {watch.length ? (
                <div className="scroll-thin overflow-x-auto">
                  <table className="tbl">
                    <caption className="sr-only">{t('Mã đang theo dõi')}</caption>
                    <thead>
                      <tr>
                        <th>{t('Mã')}</th>
                        <th>{t('Ngành')}</th>
                        <th className="r">{t('Giá')}</th>
                        <th className="r">{t('Thay đổi')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {watch.map((symbol) => {
                        const r = rowBy.get(symbol)
                        const p = r?.price
                        return (
                          <tr key={symbol} className="row-h">
                            <td>
                              <Link
                                to="/dashboard/stocks/$symbol"
                                params={{ symbol: symbol.toLowerCase() }}
                                className="f-mono hv-lime text-[13px] font-medium"
                              >
                                {symbol}
                              </Link>{' '}
                              <TickerLogo symbol={symbol} />
                              <div className="max-w-[220px] truncate text-[12px] c-subtle">
                                {r ? `${r.name} · ${r.exchange}` : t('Chưa có giá')}
                              </div>
                            </td>
                            <td className="c-muted">{r?.sector ? t(r.sector) : '—'}</td>
                            <td className="r num">{p != null ? fmtP(p) : '—'}</td>
                            <td className="r">{r ? <Pct v={r.change} /> : '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  title={t('Watchlist đang trống')}
                  desc={t(
                    'Bắt đầu từ ngành đang Sóng mạnh, chọn 3–5 mã dẫn dắt để theo dõi hằng ngày.',
                  )}
                  action={
                    <Link to="/dashboard/sectors" className={cn(buttonVariants())}>
                      {t('Mở Sóng ngành')} <ArrowRight size={13} />
                    </Link>
                  }
                />
              )}
            </>
          )}
        </Panel>

        {!wide && (
          <Panel
            className="col-span-12 xl:col-span-8"
            eyebrow={t('02 / VÙNG GIÁ & GHI CHÚ')}
            title={t('Điều bạn đang chờ')}
            noPad
            right={
              <div className="relative">
                <Search
                  size={13}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 c-subtle"
                  aria-hidden
                />
                <Input
                  className="!h-8 !w-[180px] !pl-8 text-[13px]"
                  aria-label={t('Tìm trong watchlist')}
                  placeholder={t('Tìm mã hoặc ghi chú')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            }
          >
            {shown.length ? (
              <div className="scroll-thin mt-3 overflow-x-auto">
                <table className="tbl">
                  <caption className="sr-only">{t('Giá mục tiêu và ghi chú theo mã')}</caption>
                  <thead>
                    <tr>
                      <th>{t('Mã')}</th>
                      <th className="r">{t('Giá')}</th>
                      <th className="r">{t('Giá mục tiêu')}</th>
                      <th className="r">{t('Cách mục tiêu')}</th>
                      <th>{t('Ghi chú')}</th>
                      <th className="r">
                        <span className="sr-only">{t('Thao tác')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((item) => {
                      const r = rowBy.get(item.symbol)
                      const p = r?.price
                      const gap = p != null && item.target ? (p / item.target - 1) * 100 : null
                      return (
                        <tr
                          key={item.symbol}
                          className={cx('row-h', editing === item.symbol && 'bg-acc')}
                        >
                          <td>
                            <Link
                              to="/dashboard/stocks/$symbol"
                              params={{ symbol: item.symbol.toLowerCase() }}
                              className="f-mono hv-lime text-[13px] font-medium"
                            >
                              {item.symbol}
                            </Link>{' '}
                            <TickerLogo symbol={item.symbol} />
                            {r && (
                              <div className="max-w-[180px] truncate text-[12px] c-subtle">
                                {r.name}
                              </div>
                            )}
                          </td>
                          <td className="r">
                            {p != null ? (
                              <Flash value={p} className="num px-1">
                                {fmtP(p)}
                              </Flash>
                            ) : (
                              <span className="c-subtle">—</span>
                            )}
                          </td>
                          <td className="r num">
                            {item.target ? (
                              fmtP(item.target)
                            ) : (
                              <span className="c-subtle">{t('Chưa đặt')}</span>
                            )}
                          </td>
                          <td className="r">
                            {gap == null ? <span className="c-subtle">—</span> : <Pct v={gap} />}
                          </td>
                          <td className="max-w-[320px] whitespace-normal text-[13px] c-muted">
                            {item.note || <span className="c-subtle">—</span>}
                          </td>
                          <td className="r whitespace-nowrap">
                            <span className="inline-flex gap-1">
                              <Button
                                ghost
                                small
                                aria-label={`${t('Sửa')} ${item.symbol}`}
                                onClick={() => startEdit(item)}
                              >
                                <Pencil size={13} />
                              </Button>
                              <Button
                                ghost
                                small
                                disabled={app.busy}
                                aria-label={t('Bỏ {s} khỏi watchlist').replace('{s}', item.symbol)}
                                onClick={() => setRemoving(item.symbol)}
                              >
                                <Trash2 size={13} />
                              </Button>
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-4 py-8 text-center text-[13px] c-muted md:px-5">
                {t('Không có mã nào khớp')} “{query}”.
              </p>
            )}
          </Panel>
        )}

        <Panel
          className={cx('col-span-12', !wide && 'xl:col-span-4')}
          eyebrow={editing ? t('03 / SỬA') : wide ? t('02 / THÊM MÃ') : t('03 / THÊM MÃ')}
          title={editing ? `${t('Sửa')} ${editing}` : t('Thêm mã theo dõi')}
        >
          <form
            onSubmit={submit}
            className={cx('grid gap-3', wide && 'md:grid-cols-[1fr_1fr_2fr_auto] md:items-end')}
          >
            <Field label={t('Mã cổ phiếu')}>
              <Input
                className="f-mono uppercase"
                required
                autoComplete="off"
                list="watch-symbols"
                placeholder={t('VD: SSI')}
                maxLength={10}
                disabled={!!editing}
                value={form.symbol}
                onChange={(e) => setForm({ ...form, symbol: e.target.value })}
              />
            </Field>
            <datalist id="watch-symbols">
              {options.map((o) => (
                <option key={o.symbol} value={o.symbol}>
                  {o.name}
                </option>
              ))}
            </datalist>
            <Field label={t('Giá mục tiêu mua (nghìn đồng)')}>
              <Input
                className="num"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                placeholder={t('VD: 32.5')}
                value={form.target}
                onChange={(e) => setForm({ ...form, target: e.target.value })}
              />
            </Field>
            <Field label={t('Ghi chú')}>
              <Input
                placeholder={t('VD: Chờ giá về vùng mục tiêu')}
                maxLength={2000}
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" disabled={app.busy} className="flex-1 md:flex-none">
                {editing ? t('Lưu thay đổi') : t('Thêm')}
              </Button>
              {editing && (
                <Button secondary onClick={cancelEdit}>
                  {t('Hủy')}
                </Button>
              )}
            </div>
          </form>
          <ErrorMessage message={error} />
          {!editing && Number.isFinite(max) && (
            <p className="f-mono mt-3 text-micro c-subtle">
              {t('Gói {p}: tối đa {n} mã, còn {k} chỗ.')
                .replace('{p}', TIERS[tier].name)
                .replace('{n}', String(max))
                .replace('{k}', String(Math.max(0, max - items.length)))}
            </p>
          )}
        </Panel>
      </div>

      <Dialog
        open={removing != null}
        onClose={() => setRemoving(null)}
        eyebrow="Watchlist"
        title={t('Bỏ {s} khỏi watchlist?').replace('{s}', removing ?? '')}
        footer={
          <>
            <Button secondary onClick={() => setRemoving(null)}>
              {t('Giữ lại')}
            </Button>
            <Button disabled={app.busy} onClick={() => removing && void remove(removing)}>
              {t('Bỏ theo dõi')}
            </Button>
          </>
        }
      >
        <p className="text-[14px] c-muted">
          {t('Giá mục tiêu và ghi chú của mã này cũng sẽ bị xóa.')}
        </p>
      </Dialog>
    </>
  )
}
