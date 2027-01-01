/**
 * Thay đổi hôm nay: symbols whose conclusion differs from their previous session, or that closed
 * above the pivot for the first time. The Gateway orders them (improved → breakout → worsened);
 * the user's watchlist goes on top.
 */
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Star } from 'lucide-react'
import { TickerLogo } from '../../components/TickerLogo'
import { EmptyState, Freshness, Panel, Pct, Pill, VerdictPill } from '../../components/ui'
import { VERDICTS } from '../../lib/domain'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { fmtP } from '../../lib/format'
import type { ChangeRow, SessionChanges } from '../../lib/market/types'

const SHOWN = 10

/** Watchlist symbols first; both parts keep the Gateway's order. */
export function watchFirst(rows: ChangeRow[], watch: string[]): ChangeRow[] {
  const mine = new Set(watch)
  return [...rows.filter((r) => mine.has(r.symbol)), ...rows.filter((r) => !mine.has(r.symbol))]
}

export function countChanges(rows: ChangeRow[]) {
  const n = { up: 0, down: 0, breakout: 0 }
  for (const r of rows) {
    if (r.from) n[VERDICTS[r.to].rank > VERDICTS[r.from].rank ? 'up' : 'down']++
    if (r.breakout) n.breakout++
  }
  return n
}

export function ChangesPanel({
  changes,
  isToday,
  className,
}: {
  changes: SessionChanges
  isToday: boolean
  className?: string
}) {
  const t = useT()
  const { watch } = useHm()
  const [all, setAll] = useState(false)
  const day = `${changes.d.slice(8, 10)}/${changes.d.slice(5, 7)}`
  const rows = watchFirst(changes.rows, watch)
  const n = countChanges(rows)
  return (
    <Panel
      className={className}
      eyebrow={t('ĐỔI KẾT LUẬN & BREAKOUT')}
      title={isToday ? t('Thay đổi hôm nay') : t('Thay đổi phiên {d}').replace('{d}', day)}
      right={<Freshness small closedAt={day} />}
      noPad
    >
      {rows.length ? (
        <>
          <p className="px-4 pb-3 text-[13px] c-muted md:px-5">
            {t('{up} mã có kết luận tốt lên, {down} mã xấu đi, {b} mã breakout.')
              .replace('{up}', String(n.up))
              .replace('{down}', String(n.down))
              .replace('{b}', String(n.breakout))}
          </p>
          <div className="scroll-thin overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Mã')}</th>
                  <th>{t('Kết luận')}</th>
                  <th>Breakout</th>
                  <th>{t('Giai đoạn')}</th>
                  <th className="r">{t('Giá')}</th>
                  <th className="r">+/−</th>
                </tr>
              </thead>
              <tbody>
                {(all ? rows : rows.slice(0, SHOWN)).map((r) => (
                  <tr key={r.symbol} className="row-h">
                    <td>
                      <span className="flex items-center gap-2">
                        <Link
                          to="/dashboard/stocks/$symbol"
                          params={{ symbol: r.symbol.toLowerCase() }}
                          className="hv-lime f-mono text-[13px] c-fg"
                        >
                          {r.symbol}
                        </Link>
                        <TickerLogo symbol={r.symbol} />
                        {watch.includes(r.symbol) && (
                          <Star
                            size={12}
                            fill="var(--lime)"
                            color="var(--lime)"
                            role="img"
                            aria-label={t('Trong watchlist')}
                          />
                        )}
                      </span>
                      <span className="block max-w-[96px] truncate sm:max-w-[200px] text-micro c-subtle">
                        {r.exchange} · {r.name}
                      </span>
                    </td>
                    <td>
                      <span className="flex items-center gap-1.5 whitespace-nowrap">
                        {r.from && (
                          <>
                            <VerdictPill v={r.from} />
                            <ArrowRight size={12} className="c-subtle" aria-label={t('sang')} />
                          </>
                        )}
                        <VerdictPill v={r.to} />
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      {r.breakout ? (
                        <Pill color={r.breakout === 'confirmed' ? 'var(--lime)' : 'var(--gold)'}>
                          {t(r.breakout === 'confirmed' ? 'KL xác nhận' : 'KL chưa xác nhận')}
                        </Pill>
                      ) : (
                        <span className="c-subtle">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-[12px] c-muted">{t(r.stage)}</td>
                    <td className="r num">{fmtP(r.price)}</td>
                    <td className="r">
                      <Pct v={r.change} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="bd-t flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 md:px-5">
            <p className="f-mono text-micro c-subtle">
              {t(
                'So với phiên liền trước của từng mã, tính sau giờ đóng cửa. Mã trong watchlist xếp trước.',
              )}
            </p>
            {rows.length > SHOWN && (
              <button
                type="button"
                aria-expanded={all}
                onClick={() => setAll(!all)}
                className="hv-lime f-mono text-[12px] c-fg"
              >
                {all ? t('Thu gọn') : t('Xem tất cả {n} mã').replace('{n}', String(rows.length))}
              </button>
            )}
          </div>
        </>
      ) : (
        <EmptyState
          title={t('Không mã nào đổi kết luận')}
          desc={t('Danh sách được tính lại sau mỗi phiên.')}
        />
      )}
    </Panel>
  )
}
