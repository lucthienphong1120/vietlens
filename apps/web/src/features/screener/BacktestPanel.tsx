/** Quick weekly backtest of the criteria on screen: NAV vs VN-Index, basket size, headline metrics. */
import { useEffect, useMemo, useState } from 'react'
import { EmptyState, ErrorState, Panel, Skeleton } from '../../components/ui'
import { fmtPct } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { runScreenerBacktest } from '../../lib/market/api'
import type { View } from '../../lib/market/types'
import { NavPanel } from '../factors/parts'
import { SCR_CRIT, type CritOn } from './criteria'
import {
  backtestView,
  lockedEnabled,
  type BacktestData,
  type BacktestKey,
} from './screener-backtest'

/** Loads the backtest on the client 400 ms after the criteria settle; keeps the last result meanwhile. */
function useBacktest(criteria: CritOn) {
  const [res, setRes] = useState<View<BacktestData> | null>(null)
  const [pending, setPending] = useState(true)
  const key = JSON.stringify(criteria)
  useEffect(() => {
    let live = true
    setPending(true)
    const h = setTimeout(() => {
      runScreenerBacktest({ data: { criteria: JSON.parse(key) as CritOn } })
        .then((r) => live && setRes(r))
        .catch(
          () =>
            live &&
            setRes((p) =>
              p ? { ...p, meta: { ...p.meta, missing: ['screener_backtest'] } } : null,
            ),
        )
        .finally(() => live && setPending(false))
    }, 400)
    return () => {
      live = false
      clearTimeout(h)
    }
  }, [key])
  return { res, pending }
}

const LABEL: Record<BacktestKey, string> = {
  total: 'Tổng lợi suất',
  cagr: 'Lợi suất năm (CAGR)',
  maxDD: 'Sụt giảm tối đa',
  posWeeks: 'Tuần có lãi',
}

const pct = (v: number | null, key: BacktestKey) =>
  v == null ? '—' : key === 'posWeeks' ? `${Math.round(v * 100)}%` : fmtPct(v * 100, 1)

export function BacktestPanel({ criteria }: { criteria: CritOn }) {
  const t = useT()
  const { res, pending } = useBacktest(criteria)
  const v = useMemo(() => (res ? backtestView(res.data) : null), [res])
  const failed = !res || res.meta.missing.length > 0
  const max = v ? Math.max(1, ...v.names) : 1
  const unapplied = v
    ? lockedEnabled(v.locked, criteria).map((k) => t(SCR_CRIT.find((c) => c.k === k)?.l ?? k))
    : []
  return (
    <Panel
      eyebrow={t('BACKTEST NHANH')}
      title={t('Nếu giữ đúng bộ lọc này mỗi tuần')}
      right={pending && res ? <span className="f-mono text-micro c-subtle">…</span> : undefined}
    >
      {!res && pending ? (
        <div role="status" aria-busy="true">
          <div className="space-y-3 opacity-60">
            <Skeleton h={11} w="88%" />
            <Skeleton h={11} w="76%" />
          </div>
          <p className="mt-4 text-[13px] c-muted">{t('Đang chạy backtest…')}</p>
        </div>
      ) : failed || !v ? (
        <ErrorState text={t('Chưa chạy được backtest')} />
      ) : !v.rows.length ? (
        <EmptyState
          title={t('Chưa có lịch sử để chạy backtest')}
          desc={t('Cần ít nhất một tuần đã chấm điểm.')}
          kind="wave"
        />
      ) : (
        <div
          className={`space-y-4 transition-opacity ${pending ? 'opacity-60' : ''}`}
          aria-busy={pending}
        >
          {unapplied.length > 0 && (
            <p className="text-[13px] c-gold">
              {t('Chưa áp dụng: {list}').replace('{list}', unapplied.join(', '))}
            </p>
          )}
          <NavPanel view={v.view} labels={{ nav: t('Rổ theo bộ lọc'), bench: 'VN-Index' }} />
          <div>
            <div className="f-mono mb-1 text-micro c-subtle">{t('Số mã giữ mỗi tuần')}</div>
            <div
              className="flex h-10 items-end gap-px"
              role="img"
              aria-label={t('Số mã giữ mỗi tuần: từ {min} đến {max}')
                .replace('{min}', String(Math.min(...v.names)))
                .replace('{max}', String(Math.max(...v.names)))}
            >
              {v.names.map((n, i) => (
                <div
                  key={i}
                  title={`${v.view.labels[i + 1]}: ${n}`}
                  className="min-w-px flex-1 bg-[var(--s1)]"
                  style={{ height: `${(n / max) * 100}%` }}
                />
              ))}
            </div>
          </div>
          <table className="w-full text-[13px]">
            <caption className="sr-only">{t('Kết quả backtest nhanh')}</caption>
            <thead>
              <tr className="f-mono text-micro c-subtle">
                <th scope="col" className="py-2 pr-3 text-left font-normal">
                  {t('Thước đo')}
                </th>
                <th scope="col" className="px-2 py-2 text-right font-normal">
                  {t('Rổ theo bộ lọc')}
                </th>
                <th scope="col" className="px-2 py-2 text-right font-normal">
                  VN-Index
                </th>
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => (
                <tr key={r.key} className="border-t border-border">
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    {t(LABEL[r.key])}
                  </th>
                  <td className="num px-2 py-2 text-right">{pct(r.you, r.key)}</td>
                  <td className="num px-2 py-2 text-right">{pct(r.bench, r.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[13px] c-muted">
            {t('{n} tuần · đã trừ phí 0,4% khứ hồi + 0,1% trượt · không phải khuyến nghị').replace(
              '{n}',
              String(v.weeks),
            )}
            {'. '}
            {t('Chưa gồm mã đã huỷ niêm yết trước 11/2026.')}
            {v.skipped > 0 &&
              ' ' +
                t('{n} lượt mã đạt bộ lọc nhưng không có giá mua nên bị bỏ qua.').replace(
                  '{n}',
                  String(v.skipped),
                )}
          </p>
        </div>
      )}
    </Panel>
  )
}
