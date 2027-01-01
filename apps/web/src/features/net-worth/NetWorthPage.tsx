import { useEffect, useState } from 'react'
import { AlertTriangle, Pencil, Trash2 } from 'lucide-react'
import {
  Button,
  Empty,
  EmptyState,
  ErrorMessage,
  ErrorState,
  PageTitle,
  Panel,
  SkeletonBlock,
} from '../../components/ui'
import { MultiLineChart } from '../../components/charts/MultiLineChart'
import { message, useApp } from '../../lib/AppProvider'
import { fmtSigned, fmtVND, toneColor } from '../../lib/format'
import { useT } from '../../lib/i18n'
import {
  AMOUNT_KINDS,
  assetValue,
  KIND_LABEL,
  type AssetRow,
  type NetWorthLine,
} from '../../lib/net-worth'
import type { NetWorthView } from '../../server/net-worth.server'
import { getNetWorth, removeAsset } from './api'
import { AssetForm } from './AssetForm'

const day = (d: string) => d.split('-').reverse().join('/')

export function NetWorthPage() {
  const app = useApp()
  const t = useT()
  const [view, setView] = useState<NetWorthView | null>(),
    [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0),
    [editing, setEditing] = useState<AssetRow | true | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    setFailed(false)
    getNetWorth()
      .then((v) => alive && setView(v))
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [attempt])
  const reload = () => setAttempt((n) => n + 1)

  async function remove(a: AssetRow) {
    if (!window.confirm(t('Xóa {s}?').replace('{s}', a.name))) return
    setBusy(true)
    setError('')
    try {
      await removeAsset({ data: { id: a.id } })
      reload()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  const title = (
    <PageTitle
      eyebrow="Của bạn"
      title={t('Tổng tài sản')}
      description={t('Mọi thứ bạn có, trừ mọi khoản bạn nợ.')}
      action={view && <Button onClick={() => setEditing(true)}>{t('Thêm tài sản')}</Button>}
    />
  )
  // A failed refresh must not leave an old total on screen as if it were current.
  if (failed || view === undefined)
    return (
      <>
        {title}
        {failed ? <ErrorState onRetry={reload} /> : <SkeletonBlock lines={6} />}
      </>
    )
  if (view === null)
    return (
      <>
        {title}
        <EmptyState
          title={t('Đăng nhập để xem tổng tài sản')}
          desc={t('Số liệu này chỉ lưu theo tài khoản, không có bản dùng thử.')}
        />
      </>
    )

  const { net, assets, cards, months } = view
  const note = (l: NetWorthLine) =>
    l.key === 'cards' && cards.status === 'error'
      ? t('Chưa đọc được từ app thẻ, tổng đang thiếu khoản này.')
      : l.missing.length
        ? t('Chưa có giá, chưa cộng: {s}').replace('{s}', l.missing.join(', '))
        : l.atCost.length
          ? t('Tính theo giá vốn: {s}').replace('{s}', l.atCost.join(', '))
          : ''
  const last = months.length - 1
  const change = last > 0 ? months[last].total - months[last - 1].total : null
  return (
    <>
      {title}
      <ErrorMessage message={error} />
      <Panel>
        <p className="text-sm c-muted">
          {net.complete ? t('Tổng cộng') : t('Tổng tạm tính, còn thiếu số liệu')}
        </p>
        <p
          className="num f-head mt-1 text-[30px] leading-tight tracking-tight sm:text-[40px]"
          data-testid="net-worth-total"
        >
          {fmtVND(net.total)}
        </p>
        {change !== null && net.complete && (
          <p className="mt-1 text-sm" style={{ color: toneColor(change) }}>
            <span className="num">{fmtSigned(change, ' ₫')}</span> {t('so với điểm tháng trước')}
          </p>
        )}
        {net.lines.length ? (
          <dl className="mt-4">
            {net.lines.map((l) => (
              <div key={l.key} className="border-t border-line py-2.5" data-testid="net-worth-line">
                <div className="flex items-baseline justify-between gap-3">
                  <dt>{t(l.label)}</dt>
                  <dd className={l.value < 0 ? 'num text-coral' : 'num'}>
                    {l.value === 0 && l.missing.length ? '—' : fmtVND(l.value)}
                  </dd>
                </div>
                {note(l) && (
                  <p className="mt-1 flex items-start gap-1.5 text-xs c-muted">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0 c-coral" aria-hidden />
                    {note(l)}
                  </p>
                )}
              </div>
            ))}
          </dl>
        ) : (
          <div className="mt-4">
            <Empty>
              {t('Chưa có tài sản nào. Thêm khoản đầu tiên hoặc ghi giao dịch cổ phiếu.')}
            </Empty>
          </div>
        )}
      </Panel>

      <Panel className="mt-3" title={t('Theo tháng')}>
        {months.length > 1 ? (
          <MultiLineChart
            labels={months.map((m) => `${m.month.slice(5)}/${m.month.slice(2, 4)}`)}
            series={[
              {
                key: 'total',
                label: t('Tổng (triệu ₫)'),
                color: 'var(--s1)',
                values: months.map((m) => m.total / 1e6),
              },
            ]}
            height={220}
            endLabels={false}
            title={t('Tổng tài sản theo tháng, triệu đồng')}
          />
        ) : (
          <p className="text-sm c-muted">
            {t('Mỗi tháng lưu một điểm. Biểu đồ hiện khi có từ hai tháng.')}
          </p>
        )}
      </Panel>

      <Panel className="mt-3" title={t('Chi tiết')}>
        {assets.length ? (
          <ul>
            {assets.map((a) => {
              const value = assetValue(a)
              return (
                <li key={a.id} className="flex items-center gap-3 border-t border-line py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{a.name}</p>
                    <p className="text-xs c-muted">
                      {t(KIND_LABEL[a.kind])}
                      {!AMOUNT_KINDS.has(a.kind) && a.price !== null && (
                        <>
                          {' · '}
                          <span className="num">
                            {a.quantity.toLocaleString('vi-VN', { maximumFractionDigits: 4 })} ×{' '}
                            {fmtVND(a.price)}
                          </span>
                        </>
                      )}
                      {a.priceDate && ` · ${day(a.priceDate)}`}
                    </p>
                  </div>
                  <span className={value !== null && value < 0 ? 'num text-coral' : 'num'}>
                    {value === null ? t('Chưa có giá') : fmtVND(value)}
                  </span>
                  <div className="flex gap-1">
                    <Button
                      ghost
                      small
                      aria-label={`${t('Sửa')} ${a.name}`}
                      onClick={() => setEditing(a)}
                    >
                      <Pencil size={14} />
                    </Button>
                    <Button
                      ghost
                      small
                      aria-label={`${t('Xóa')} ${a.name}`}
                      disabled={busy}
                      onClick={() => void remove(a)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-sm c-muted">
            {t('Cổ phiếu lấy từ trang Danh mục. Quỹ, vàng, tiền và nợ khác thêm ở đây.')}
          </p>
        )}
      </Panel>

      {editing && (
        <AssetForm
          asset={editing === true ? undefined : editing}
          prices={view.prices}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            app.notify(t('Đã lưu tài sản.'))
            reload()
          }}
        />
      )}
    </>
  )
}
