/**
 * Pieces shared by the Factor Lab and the signal-performance page: as-of label, the
 * headline-metrics table, the NAV chart with its text summary, and `Block`, which maps a
 * loader part (outage / locked / data) to ErrorState, Locked or the content.
 */
import { useRouter } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { MultiLineChart, SeriesKey } from '../../components/charts/MultiLineChart'
import { EmptyState, ErrorState, Locked } from '../../components/ui'
import { MINUS, fmtPct } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { asOfDay, type BacktestRow, type NavView } from '../../lib/market/factor-view'
import { isLocked, type LockedBlock, type Meta } from '../../lib/market/types'

/** Plain number with the proper minus sign; "—" for not reported. */
export const num = (v: number | null | undefined, d = 2) =>
  v == null ? '—' : (v < 0 ? MINUS : '') + Math.abs(v).toFixed(d)
export const pctOrDash = (v: number | null | undefined) => (v == null ? '—' : fmtPct(v))

type Tr = (s: string) => string
/** Wire keys → display text; an unknown key is shown as is. */
export const statusLabel = (t: Tr, s: string) =>
  (
    ({ candidate: t('Ứng viên'), active: t('Đang dùng'), retired: t('Đã loại') }) as Record<
      string,
      string
    >
  )[s] ?? s
export const regimeLabel = (t: Tr, s: string) =>
  (
    ({
      confirmed_uptrend: t('Xu hướng tăng xác nhận'),
      uptrend_pressure: t('Xu hướng tăng chịu áp lực'),
      correction: t('Điều chỉnh'),
      downtrend: t('Xu hướng giảm'),
    }) as Record<string, string>
  )[s] ?? s
export const cycleLabel = (t: Tr, s: string) =>
  (
    ({ running: t('Đang chạy'), ok: t('Hoàn tất'), failed: t('Thất bại') }) as Record<
      string,
      string
    >
  )[s] ?? s

/** "Cập nhật dd/mm/yyyy, or "Chưa có ngày" for the flagged-missing zero date. */
export function AsOf({ asOf }: { asOf: string }) {
  const t = useT()
  const day = asOfDay(asOf)
  return (
    <span className="f-mono text-micro c-subtle">
      {day ? `${t('Cập nhật')} ${day}` : t('Chưa có ngày')}
    </span>
  )
}

/** One loader part: outage → ErrorState, lock marker → Locked, else the content. */
export function Block<T>({
  part,
  benefit,
  children,
  rows = 2,
}: {
  part: { data: T | LockedBlock; meta: Meta }
  benefit: string
  children: (data: T) => ReactNode
  rows?: number
}) {
  const router = useRouter()
  const t = useT()
  if (part.meta.freshness === 'down')
    return (
      <ErrorState
        text={t('Chưa tải được dữ liệu nhân tố')}
        onRetry={() => void router.invalidate()}
      />
    )
  if (isLocked(part.data))
    return <Locked plan={part.data.upgrade} benefit={benefit} rows={rows} minH={140} />
  return <>{children(part.data)}</>
}

const variantLabel = (r: BacktestRow, t: (vi: string) => string) =>
  r.useRegime ? t('Lọc theo chế độ thị trường') : t('Không lọc chế độ thị trường')

/** Backtest headline metrics: totals of portfolio / equal weight / VNINDEX, then the portfolio's risk figures. */
export function HeadlineTable({ rows, caption }: { rows: BacktestRow[]; caption: string }) {
  const t = useT()
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="f-mono text-micro c-subtle">
            <th scope="col" className="py-2 pr-3 text-left font-normal">
              {t('Biến thể')}
            </th>
            {[
              'Danh mục',
              'Cân bằng đều',
              'VNINDEX',
              'Lợi suất năm',
              'Sharpe',
              'Sụt giảm tối đa',
              'Information ratio',
            ].map((h) => (
              <th key={h} scope="col" className="px-2 py-2 text-right font-normal">
                {t(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.id ?? i}`} className="border-t border-border">
              <th scope="row" className="py-2 pr-3 text-left font-normal">
                {variantLabel(r, t)}
                {r.windowStart && r.windowEnd && (
                  <span className="f-mono block text-micro c-subtle">
                    {r.windowStart} → {r.windowEnd}
                  </span>
                )}
              </th>
              <td className="num px-2 py-2 text-right">{pctOrDash(r.portfolio.totalReturn)}</td>
              <td className="num px-2 py-2 text-right">{pctOrDash(r.equalWeight.totalReturn)}</td>
              <td className="num px-2 py-2 text-right">{pctOrDash(r.vnindex.totalReturn)}</td>
              <td className="num px-2 py-2 text-right">{pctOrDash(r.portfolio.annualReturn)}</td>
              <td className="num px-2 py-2 text-right">{num(r.portfolio.sharpe)}</td>
              <td className="num px-2 py-2 text-right">{pctOrDash(r.portfolio.maxDrawdown)}</td>
              <td className="num px-2 py-2 text-right">{num(r.portfolio.informationRatio)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Portfolio vs equal weight vs VNINDEX, indexed to 100, with a one-sentence text summary. */
export function NavPanel({
  view,
  labels,
}: {
  view: Omit<NavView, 'ew'> & { ew?: number[] }
  /** Line names; the defaults are the factor-lab ones. */
  labels?: { nav: string; bench: string }
}) {
  const t = useT()
  const n = view.labels.length
  if (!n)
    return (
      <EmptyState
        title={t('Chưa có đường hiệu suất')}
        desc={t('Chưa có phiên nào để vẽ.')}
        kind="wave"
      />
    )
  const last = (a: number[]) => a[a.length - 1]
  const chg = (a: number[]) => fmtPct(last(a) - 100, 1)
  const items = [
    {
      key: 'nav',
      label: labels?.nav ?? t('Danh mục nhân tố'),
      color: 'var(--s1)',
      values: view.nav,
    },
    ...(view.ew
      ? [{ key: 'ew', label: t('Cân bằng đều'), color: 'var(--s2)', values: view.ew }]
      : []),
    { key: 'bench', label: labels?.bench ?? 'VNINDEX', color: 'var(--s3)', values: view.bench },
  ]
  const summary = (
    view.ew
      ? t(
          'Từ {from} đến {to}, chỉ số hoá 100: danh mục nhân tố {nav}, cân bằng đều {ew}, VNINDEX {bench}.',
        ).replace('{ew}', chg(view.ew))
      : t('Từ {from} đến {to}, chỉ số hoá 100: {name} {nav}, {benchName} {bench}.')
          .replace('{name}', labels?.nav ?? '')
          .replace('{benchName}', labels?.bench ?? 'VNINDEX')
  )
    .replace('{from}', view.labels[0])
    .replace('{to}', view.labels[n - 1])
    .replace('{nav}', chg(view.nav))
    .replace('{bench}', chg(view.bench))
  return (
    <div className="space-y-3">
      <SeriesKey items={items} />
      <MultiLineChart
        labels={view.labels}
        series={items}
        height={260}
        baseline={100}
        fmt={(v) => v.toFixed(0)}
        endLabels={false}
        title={summary}
      />
      <p className="text-[13px] c-muted">{summary}</p>
    </div>
  )
}
