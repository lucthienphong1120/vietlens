import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Pencil, Trash2 } from 'lucide-react'
import { useApp, message } from '../../lib/AppProvider'
import type { Trade } from '../../lib/workspace'
import {
  PageTitle,
  Panel,
  StockLink,
  Button,
  EmptyState,
  ErrorMessage,
  ErrorState,
  Empty,
  Locked,
  SkeletonBlock,
  VerdictPill,
} from '../../components/ui'
import { MultiLineChart, SeriesKey } from '../../components/charts/MultiLineChart'
import { fmtP, fmtPct, fmtVND, toneColor } from '../../lib/format'
import type { PortfolioView } from '../../server/portfolio.server'
import { openRisk, REVIEW, reviewStatus, sectorComparison, stopFor } from '../portfolio/analytics'
import { getPortfolioView } from './api'
import { TradeForm } from './TradeForm'
import { useT } from '../../lib/i18n'

/** Human reason for each `nav.missing` code. */
const missingText = (code: string, t: (vi: string) => string) =>
  t('Chưa có giá đóng cửa {s}').replace(
    '{s}',
    code === 'vnindex' ? 'VNINDEX' : code.replace('closes:', ''),
  )

export function PortfolioPage() {
  const app = useApp()
  const t = useT()
  const [editing, setEditing] = useState<Trade | true | null>(null),
    [error, setError] = useState('')
  const trades = app.data.trades
  const [view, setView] = useState<PortfolioView | null>(null),
    [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    setFailed(false)
    getPortfolioView({ data: { trades } })
      .then((v) => alive && setView(v))
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [trades, attempt])
  const rowBy = useMemo(() => new Map((view?.rows ?? []).map((r) => [r.symbol, r])), [view])
  const quoteBy = useMemo(() => new Map((view?.quotes ?? []).map((q) => [q.symbol, q])), [view])
  async function remove(trade: Trade) {
    if (
      !window.confirm(
        t('Xóa giao dịch {s} ngày {d}?').replace('{s}', trade.symbol).replace('{d}', trade.date),
      )
    )
      return
    try {
      await app.save((w) => ({ ...w, trades: w.trades.filter((x) => x.id !== trade.id) }))
    } catch (e) {
      setError(message(e))
    }
  }
  if (!view)
    return (
      <>
        <PageTitle
          eyebrow="Danh mục"
          title={t('Danh mục theo cách của bạn.')}
          description={t('Biết tiền đang nằm ở đâu, đang chạy thế nào và rủi ro tập trung ở đâu.')}
        />
        {failed ? (
          <ErrorState
            text={t('Chưa tải được giá cho danh mục')}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : (
          <SkeletonBlock lines={6} />
        )}
      </>
    )
  const { portfolio: p, nav, sectors: waves, regime } = view
  // Prototype extras: stop, review status and open risk per priced position.
  const priced = p.positions.filter((h): h is typeof h & { price: number } => h.price != null)
  const review = priced.map((h) => {
    const { stop, fromJournal } = stopFor(h.symbol, h.price, app.data.journal)
    return {
      symbol: h.symbol,
      stop,
      fromJournal,
      status: reviewStatus(h.price, h.average, stop),
      toStop: (stop / h.price - 1) * 100,
      risk: openRisk(h, stop),
    }
  })
  const reviewBy = new Map(review.map((r) => [r.symbol, r]))
  const flagged = review.filter((r) => r.status !== 'ok')
  const riskTotal = review.reduce((a, r) => a + r.risk, 0)
  const perfLast = nav.portfolio.length - 1
  // Free: regime exposure is locked (entitlements regime.exposure); no recommendation is computed.
  const exposureLocked = !!regime?.exposureLock
  const sectorRows =
    regime && !exposureLocked && waves.length
      ? sectorComparison(priced, view.rows, waves, regime.exposure)
      : null
  const maxW = Math.max(1, ...(sectorRows ?? []).flatMap((x) => [x.actual, x.recommended]))
  const allocation = Object.entries(
    p.positions.reduce<Record<string, number>>((groups, h) => {
      const sector = quoteBy.get(h.symbol)?.sector || 'Chưa rõ ngành'
      return { ...groups, [sector]: (groups[sector] || 0) + h.value }
    }, {}),
  ).sort((a, b) => b[1] - a[1])
  return (
    <>
      <PageTitle
        eyebrow="Danh mục"
        title={t('Danh mục theo cách của bạn.')}
        description={t('Biết tiền đang nằm ở đâu, đang chạy thế nào và rủi ro tập trung ở đâu.')}
        action={<Button onClick={() => setEditing(true)}>{t('Ghi giao dịch')}</Button>}
      />
      <ErrorMessage message={error} />
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Giá trị thị trường', p.value],
          ['Giá vốn', p.cost],
          ['Lãi / lỗ tạm tính', p.profit],
          ['Lãi / lỗ đã chốt', p.realized],
        ].map(([label, value]) => (
          <Panel key={label} eyebrow={t(String(label))}>
            <p className="font-heading text-2xl tracking-tight">{fmtVND(Number(value))}</p>
            {label === 'Lãi / lỗ tạm tính' && (
              <p className="mt-2 text-xs" style={{ color: toneColor(p.profit) }}>
                {fmtPct(p.returnPercent)} {t('trên giá vốn')}
              </p>
            )}
          </Panel>
        ))}
      </section>
      {flagged.length > 0 && (
        <div
          role="status"
          className="bd mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[13px]"
          style={{ background: 'color-mix(in srgb, var(--coral) 7%, transparent)' }}
        >
          <AlertTriangle size={14} className="c-coral shrink-0" aria-hidden />
          <span>
            {flagged.length} {t('vị thế cần xem lại:')}
          </span>
          {flagged.map((r) => (
            <span key={r.symbol} className="inline-flex items-center gap-1.5">
              <span className="f-mono">{r.symbol}</span>
              <span style={{ color: REVIEW[r.status].color }}>
                {t(REVIEW[r.status].label).toLowerCase()}
              </span>
            </span>
          ))}
        </div>
      )}
      <div className="mt-3 grid gap-3 xl:grid-cols-[.7fr_2fr]">
        <Panel title={t('Theo ngành')} eyebrow={t('Phân bổ tài sản')}>
          {allocation.length ? (
            <div className="space-y-5">
              {allocation.map(([sector, value], i) => (
                <div key={sector}>
                  <div className="mb-2 flex justify-between gap-3 text-xs">
                    <span>{t(sector)}</span>
                    <span className="font-mono text-lime">
                      {((value / p.value) * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2 bg-line">
                    <div
                      className={i % 2 ? 'h-full bg-coral' : 'h-full bg-lime'}
                      style={{ width: (value / p.value) * 100 + '%' }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty>{t('Chưa có vị thế.')}</Empty>
          )}
        </Panel>
        <Panel title={t('Vị thế đang nắm giữ')}>
          {p.positions.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    {[
                      'Mã',
                      'Khối lượng',
                      'Giá vốn',
                      'Giá',
                      'Giá trị',
                      'Tỷ trọng',
                      'Lãi / lỗ',
                      'Dừng lỗ',
                      'Kết luận',
                      'Trạng thái',
                    ].map((h) => (
                      <th key={h}>{t(h)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {p.positions.map((h) => {
                    const rv = reviewBy.get(h.symbol)
                    return (
                      <tr key={h.symbol}>
                        <td>
                          <StockLink
                            stock={{ symbol: h.symbol, name: quoteBy.get(h.symbol)?.name ?? '' }}
                          />
                        </td>
                        <td>{h.quantity.toLocaleString('vi-VN')}</td>
                        <td>{fmtP(h.average)}</td>
                        <td>{fmtP(h.price)}</td>
                        <td>{fmtVND(h.value)}</td>
                        <td>{((h.value / p.value) * 100).toFixed(1)}%</td>
                        <td style={h.price == null ? undefined : { color: toneColor(h.profit) }}>
                          {h.price == null ? (
                            '—'
                          ) : (
                            <>
                              {fmtVND(h.profit)}
                              <p className="text-xs">{fmtPct((h.profit / h.cost) * 100)}</p>
                            </>
                          )}
                        </td>
                        <td>
                          {rv ? (
                            <>
                              {fmtP(rv.stop)}
                              <p
                                className="text-xs"
                                style={{
                                  color:
                                    rv.status === 'breached' || rv.status === 'near'
                                      ? 'var(--coral)'
                                      : 'var(--subtle)',
                                }}
                                title={
                                  rv.fromJournal
                                    ? t('Theo nhật ký luận điểm')
                                    : t('Mặc định 7% dưới giá, đặt dừng lỗ trong Nhật ký để thay')
                                }
                              >
                                {rv.status === 'breached' ? t('đã thủng') : fmtPct(rv.toStop, 1)}
                                {rv.fromJournal ? t(' · nhật ký') : ''}
                              </p>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          {rowBy.get(h.symbol) ? (
                            <VerdictPill v={rowBy.get(h.symbol)!.verdict} size="sm" />
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          {rv ? (
                            <span
                              className="inline-flex items-center gap-1.5 text-[12px]"
                              style={{ color: REVIEW[rv.status].color }}
                            >
                              <span
                                aria-hidden
                                className="h-1.5 w-1.5"
                                style={{ background: REVIEW[rv.status].color }}
                              />
                              {t(REVIEW[rv.status].label)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {p.unpriced.length > 0 && (
                <p className="f-mono mt-2 text-micro c-subtle">
                  {t(
                    'Chưa có giá cho {s}: giá và lãi / lỗ để trống, giá trị tính theo giá vốn.',
                  ).replace('{s}', p.unpriced.join(', '))}
                </p>
              )}
            </div>
          ) : (
            <Empty>{t('Ghi giao dịch mua đầu tiên để bắt đầu theo dõi danh mục.')}</Empty>
          )}
        </Panel>
      </div>
      {p.positions.length > 0 && (
        <div className="mt-3 grid gap-3 lg:grid-cols-12">
          <Panel
            className="lg:col-span-7"
            eyebrow={t('Hiệu suất 60 phiên')}
            title={t('Danh mục so với VNINDEX')}
            right={
              <SeriesKey
                items={[
                  { key: 'pf', label: t('Danh mục'), color: 'var(--s1)' },
                  { key: 'vni', label: 'VNINDEX', color: 'var(--s2)' },
                ]}
              />
            }
          >
            {nav.missing.length ? (
              <EmptyState
                title={t('Chưa dựng được đường hiệu suất')}
                desc={nav.missing.map((m) => missingText(m, t)).join('. ')}
              />
            ) : (
              <>
                <MultiLineChart
                  labels={nav.labels}
                  series={[
                    { key: 'pf', label: t('Danh mục'), color: 'var(--s1)', values: nav.portfolio },
                    { key: 'vni', label: 'VNINDEX', color: 'var(--s2)', values: nav.vnindex },
                  ]}
                  height={250}
                  baseline={100}
                  fmt={(v) => v.toFixed(0)}
                  title={`${t('Danh mục hiện tại và VNINDEX, chỉ số hoá 100 ngày')} ${nav.labels[0]}`}
                />
                <p className="mt-2 text-[13px] c-muted">
                  {t('Cùng mốc 100 ngày')} {nav.labels[0]}: {t('danh mục')}{' '}
                  <span className="num c-fg">{fmtPct(nav.portfolio[perfLast] - 100, 1)}</span>,
                  VNINDEX <span className="num c-fg">{fmtPct(nav.vnindex[perfLast] - 100, 1)}</span>
                  .
                </p>
              </>
            )}
          </Panel>
          <Panel
            className="lg:col-span-5"
            eyebrow={t('Tỷ trọng theo ngành')}
            title={t('Thực tế so với khuyến nghị')}
            right={
              <SeriesKey
                items={[
                  { key: 'a', label: t('Thực tế'), color: 'var(--s1)' },
                  { key: 'r', label: t('Khuyến nghị'), color: 'var(--s2)' },
                ]}
              />
            }
          >
            {exposureLocked ? (
              <Locked
                plan="pro"
                benefit={t(
                  'Tỷ trọng khuyến nghị theo chế độ thị trường và so sánh với danh mục của bạn.',
                )}
              />
            ) : sectorRows ? (
              <>
                <ul className="space-y-3">
                  {sectorRows.map(({ sector, actual, recommended }) => (
                    <li key={sector.id}>
                      <div className="mb-1 flex justify-between text-[13px]">
                        <span>{t(sector.short)}</span>
                        <span className="num c-muted">
                          {actual.toFixed(0)}%{' '}
                          <span className="c-subtle">/ {recommended.toFixed(0)}%</span>
                        </span>
                      </div>
                      <div className="space-y-[2px]" aria-hidden>
                        <div
                          className="h-2"
                          style={{
                            width: `${(actual / maxW) * 100}%`,
                            minWidth: actual ? 2 : 0,
                            background: 'var(--s1)',
                          }}
                        />
                        <div
                          className="h-2"
                          style={{
                            width: `${(recommended / maxW) * 100}%`,
                            minWidth: recommended ? 2 : 0,
                            background: 'var(--s2)',
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-[12px] c-muted">
                  {t('Khuyến nghị theo chế độ')} {t(regime!.label)}: {regime!.exposure}%{' '}
                  {t('cổ phiếu, chỉ ngành Sóng mạnh/Khởi sóng, tối đa 30% mỗi ngành.')}
                </p>
              </>
            ) : (
              <EmptyState
                title={t('Chưa so sánh được tỷ trọng ngành')}
                desc={t('Chưa có dữ liệu chế độ thị trường hoặc sóng ngành.')}
              />
            )}
          </Panel>
        </div>
      )}
      {p.positions.length > 0 && (
        <Panel className="mt-3" title={t('Cảnh báo cho danh mục')}>
          <p className="mb-3 text-sm">
            {t('Nếu mọi mã chạm dừng lỗ, danh mục mất')}{' '}
            <span className="num">{fmtVND(riskTotal)}</span> (
            <span className="num">
              {p.value ? ((riskTotal / p.value) * 100).toFixed(1) : '0.0'}%
            </span>{' '}
            {t('giá trị đang nắm giữ).')}
          </p>
          <ul className="space-y-3 text-sm text-muted-foreground">
            {allocation
              .filter(([, v]) => v / p.value > 0.4)
              .map(([s, v]) => (
                <li key={s}>
                  {t(s)} {t('chiếm')} {((v / p.value) * 100).toFixed(0)}%{' '}
                  {t('danh mục, vượt ngưỡng tập trung 40% cho một ngành.')}
                </li>
              ))}
            {p.positions
              .filter((h) => h.value / p.value > 0.3)
              .map((h) => (
                <li key={h.symbol}>
                  {h.symbol} {t('chiếm')} {((h.value / p.value) * 100).toFixed(0)}%{' '}
                  {t('danh mục. Cân nhắc giữ mỗi mã dưới 30%.')}
                </li>
              ))}
            {!allocation.some(([, v]) => v / p.value > 0.4) &&
              !p.positions.some((h) => h.value / p.value > 0.3) && (
                <li>{t('Danh mục chưa vượt ngưỡng tập trung theo mã và ngành.')}</li>
              )}
          </ul>
        </Panel>
      )}
      <Panel
        className="mt-3"
        title={t('Lịch sử giao dịch')}
        eyebrow={`${app.data.trades.length} ${t('giao dịch')}`}
        action={
          <Button secondary onClick={() => setEditing(true)}>
            {t('Thêm')}
          </Button>
        }
      >
        {app.data.trades.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  {[
                    'Ngày',
                    'Lệnh',
                    'Mã',
                    'Khối lượng',
                    'Giá',
                    'Giá trị',
                    'Phí, thuế',
                    'Ghi chú',
                    'Thao tác',
                  ].map((h) => (
                    <th key={h}>{t(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...app.data.trades]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((tr) => (
                    <tr key={tr.id}>
                      <td>{tr.date.split('-').reverse().join('/')}</td>
                      <td className={tr.side === 'buy' ? 'text-lime' : 'text-coral'}>
                        {tr.side === 'buy' ? t('Mua') : t('Bán')}
                      </td>
                      <td>{tr.symbol}</td>
                      <td>{tr.quantity.toLocaleString('vi-VN')}</td>
                      <td>{fmtP(tr.price)}</td>
                      <td>{fmtVND(tr.quantity * tr.price * 1000)}</td>
                      <td>{fmtVND(tr.fees)}</td>
                      <td className="max-w-52 whitespace-normal text-xs text-subtle">
                        {tr.note || '—'}
                      </td>
                      <td>
                        <div className="flex gap-2">
                          <Button
                            secondary
                            aria-label={t('Sửa giao dịch') + ' ' + tr.symbol}
                            onClick={() => setEditing(tr)}
                          >
                            <Pencil size={14} />
                          </Button>
                          <Button
                            secondary
                            aria-label={t('Xóa giao dịch') + ' ' + tr.symbol}
                            disabled={app.busy}
                            onClick={() => void remove(tr)}
                          >
                            <Trash2 size={14} />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{t('Chưa có giao dịch.')}</Empty>
        )}
      </Panel>
      {editing && (
        <TradeForm
          trade={editing === true ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
