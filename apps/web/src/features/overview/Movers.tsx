/**
 * Top 10 tăng đột biến / giảm mạnh (prototype `MoversPanel`). Rows come from the Gateway overview
 * (`gainers` / `losers`), computed from the same universe load as Cơ hội: end of day for every tier.
 */
import { Link } from '@tanstack/react-router'
import { TickerLogo } from '../../components/TickerLogo'
import { EmptyState, Flash, Freshness, Panel, Pct } from '../../components/ui'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { fmtP } from '../../lib/format'
import type { StockRow } from '../../lib/market/types'

const NO_LIVE: Record<string, { p: number; c: number }> = {}

/** Volume bar width in %: 2.5× the 20-session average fills the bar. */
export const volBarWidth = (volX: number) => Math.min(100, (volX / 2.5) * 100)

const COPY = {
  up: {
    eyebrow: 'TOP 10 / TĂNG ĐỘT BIẾN',
    title: 'Tăng mạnh, khối lượng bùng nổ',
    note: 'Đột biến: tăng giá và khối lượng ≥ 1,3× trung bình 20 phiên. Thanh khoản ≥ 1 tỷ ₫.',
    empty: 'Chưa có mã tăng đột biến',
  },
  down: {
    eyebrow: 'TOP 10 / GIẢM MẠNH',
    title: 'Đang bị bán mạnh nhất',
    note: 'Xếp theo % giảm trong phiên. Thanh khoản ≥ 1 tỷ ₫.',
    empty: 'Chưa có mã giảm mạnh',
  },
} as const

export const moversCopy = (kind: 'up' | 'down') => COPY[kind]

export function MoversPanel({
  kind,
  rows,
  closedAt,
  className,
}: {
  kind: 'up' | 'down'
  rows: StockRow[]
  closedAt?: string
  className?: string
}) {
  const t = useT()
  // Live quotes only while streaming; otherwise the Gateway's close is the price.
  const { live: liveAll, freshEff } = useHm()
  const live = freshEff === 'realtime' ? liveAll : NO_LIVE
  const c = COPY[kind]
  const tone = kind === 'up' ? 'var(--lime)' : 'var(--coral)'
  return (
    <Panel
      className={className}
      eyebrow={t(c.eyebrow)}
      title={t(c.title)}
      right={<Freshness small closedAt={closedAt} />}
      noPad
    >
      {rows.length ? (
        <>
          <div className="scroll-thin overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-8">#</th>
                  <th>{t('Mã')}</th>
                  <th className="r">{t('Giá')}</th>
                  <th className="r">+/−</th>
                  <th className="min-w-[132px]">{t('KL / TB 20 phiên')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s, i) => {
                  const lv = live[s.symbol] ?? { p: s.price, c: s.change }
                  return (
                    <tr key={s.symbol} className="row-h">
                      <td className="num text-[12px] c-subtle">{String(i + 1).padStart(2, '0')}</td>
                      <td>
                        <Link
                          to="/dashboard/stocks/$symbol"
                          params={{ symbol: s.symbol.toLowerCase() }}
                          className="hv-lime f-mono text-[13px] c-fg"
                        >
                          {s.symbol}
                        </Link>{' '}
                        <TickerLogo symbol={s.symbol} />
                        <span className="block text-micro c-subtle">
                          {s.exchange} · {t(s.sector)}
                        </span>
                      </td>
                      <td className="r">
                        <Flash value={lv.p} className="num">
                          {fmtP(lv.p)}
                        </Flash>
                      </td>
                      <td className="r">
                        <Pct v={lv.c} />
                      </td>
                      <td>
                        <span className="flex items-center gap-2">
                          <span
                            className="relative h-1.5 min-w-[56px] flex-1 bg-panel2"
                            aria-hidden
                          >
                            <span
                              className="absolute inset-y-0 left-0"
                              style={{ width: `${volBarWidth(s.volX)}%`, background: tone }}
                            />
                          </span>
                          <span className="num w-11 text-right text-[12px]">
                            {s.volX.toFixed(2)}×
                          </span>
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="f-mono bd-t px-4 py-3 text-micro c-subtle md:px-5">{t(c.note)}</p>
        </>
      ) : (
        <EmptyState title={t(c.empty)} desc={t('Danh sách được tính lại sau mỗi phiên.')} />
      )}
    </Panel>
  )
}
