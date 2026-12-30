/**
 * Prototype `StockTable`: live price (Flash), watch star, stage/verdict pills,
 * convergence meter, six-analyst heat strip. `lockedRest` renders a Locked row at
 * the end (Free tier); `radar` swaps the analyst columns for pivot/RS columns.
 */
import type { ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowRight, Lock, Star } from 'lucide-react'
import { fmtInt, fmtP, fmtPct, cx, scoreColor } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import type { StockRow, TeaserRow } from '../../lib/market/types'
import { rowQuote } from '../stocks/stock-view'
import { TickerLogo } from '../../components/TickerLogo'
import {
  Flash,
  HeatStrip,
  Locked,
  PhasePill,
  Pct,
  ScoreBar,
  StagePill,
  VerdictPill,
} from '../../components/ui'

/** Near the pivot (≤ 3%) is the radar sweet spot; far above it is extended. */
const pivotColor = (d: number | null) =>
  d == null
    ? 'var(--subtle)'
    : Math.abs(d) <= 3
      ? 'var(--lime)'
      : Math.abs(d) <= 8
        ? 'var(--gold)'
        : 'var(--muted-foreground)'

export function StockTable({
  rows,
  compact,
  radar,
  lockedRest = 0,
  lockedBenefit,
  total,
  maxH,
  empty,
  onOpen,
  caption,
  teaser = [],
  teaserNote,
  source = 'snapshot',
}: {
  rows: StockRow[]
  compact?: boolean
  /** Radar columns: Early, cách pivot, KL/TB20, RS dài/ngắn, pha ngành. */
  radar?: boolean
  /** Number of rows hidden behind the Free lock (rendered as one Locked row). */
  lockedRest?: number
  lockedBenefit?: string
  /** Universe size used in the default lock copy. */
  total?: number
  maxH?: number
  empty?: ReactNode
  /** Called before navigating to the stock (e.g. to spend a Free daily view). */
  onOpen?: (row: StockRow) => void
  caption?: string
  /** Free: openable rows shown without analysis; opening one spends a daily view. */
  teaser?: TeaserRow[]
  teaserNote?: string
  /** meta.source of the rows: 'db' rows ignore the client demo ticker. */
  source?: string
}) {
  const t = useT()
  const { live, watch, toggleWatch } = useHm()
  const navigate = useNavigate()
  if (!rows.length && !teaser.length && !lockedRest) return <>{empty ?? null}</>
  const cols = compact ? 6 : 11
  const open = (s: StockRow | TeaserRow) => {
    if ('verdict' in s) onOpen?.(s)
    void navigate({ to: '/dashboard/stocks/$symbol', params: { symbol: s.symbol.toLowerCase() } })
  }
  const benefit =
    lockedBenefit ??
    t(
      'Còn {n} mã ngoài VN30 khớp bộ lọc. Gói Pro mở toàn bộ {total}mã với điểm hội tụ cập nhật realtime.',
    )
      .replace('{n}', fmtInt(lockedRest))
      .replace('{total}', total ? fmtInt(total) + ' ' : '')
  return (
    <div
      className={cx('scroll-thin overflow-auto', maxH && 'relative')}
      style={{ maxHeight: maxH }}
    >
      <table className={cx('tbl', maxH && 'sticky-h')}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            <th className="w-8">
              <span className="sr-only">Watchlist</span>
            </th>
            <th>{t('Mã')}</th>
            {!compact && <th>{t('Ngành')}</th>}
            <th className="r">{t('Giá')}</th>
            <th className="r">+/−</th>
            {radar && !compact ? (
              <>
                <th className="r">Early</th>
                <th className="r">{t('Cách pivot')}</th>
                <th className="r">KL/TB20</th>
                <th className="r" title={t('RS dài hạn / ngắn hạn')}>
                  {t('RS dài/ngắn')}
                </th>
                <th>{t('Pha ngành')}</th>
                <th>{t('Kết luận')}</th>
              </>
            ) : (
              <>
                {!compact && <th>{t('Giai đoạn')}</th>}
                <th>{t('Kết luận')}</th>
                <th>{t('Hội tụ')}</th>
                {!compact && <th className="r">Early</th>}
                {!compact && (
                  <th title={t('Kỹ thuật · Cơ bản · Dòng tiền · Vĩ mô · Tin tức · Rủi ro')}>
                    {t('6 nhà phân tích')}
                  </th>
                )}
                {!compact && <th className="r">KL/TB20</th>}
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const lv = rowQuote(s, live[s.symbol], source)
            const starred = watch.includes(s.symbol)
            return (
              <tr
                key={s.symbol}
                className="row-h cursor-pointer"
                onClick={() => open(s)}
                onKeyDown={(e) => e.key === 'Enter' && open(s)}
                tabIndex={0}
                aria-label={`${s.symbol}, ${s.name}`}
              >
                <td className="!pr-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleWatch(s.symbol)
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                    aria-label={
                      starred
                        ? t('Bỏ {s} khỏi watchlist').replace('{s}', s.symbol)
                        : t('Thêm {s} vào watchlist').replace('{s}', s.symbol)
                    }
                    aria-pressed={starred}
                    className="hv-lime -m-1 p-1 transition-colors"
                    style={{ color: starred ? 'var(--lime)' : 'var(--subtle)' }}
                  >
                    <Star size={14} fill={starred ? 'var(--lime)' : 'none'} />
                  </button>
                </td>
                <td>
                  <div className="flex items-baseline gap-2">
                    <Link
                      to="/dashboard/stocks/$symbol"
                      params={{ symbol: s.symbol.toLowerCase() }}
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation()
                        onOpen?.(s)
                      }}
                      className="f-mono text-[13px] font-medium hv-lime"
                    >
                      {s.symbol}
                    </Link>
                    <TickerLogo symbol={s.symbol} className="self-center" />
                    <span className="f-mono text-micro c-subtle">{s.exchange}</span>
                    {s.vn30 && <span className="f-mono text-micro c-sky">VN30</span>}
                  </div>
                  {!compact && (
                    <div className="max-w-[200px] truncate text-[12px] c-subtle">{s.name}</div>
                  )}
                </td>
                {!compact && <td className="text-[12px] c-muted">{t(s.sector)}</td>}
                <td className="r">
                  <Flash value={lv.p} className="num px-1">
                    {fmtP(lv.p)}
                  </Flash>
                </td>
                <td className="r">
                  <Pct v={lv.c} />
                </td>
                {radar && !compact ? (
                  <>
                    <td className="r num text-[14px]" style={{ color: scoreColor(s.early) }}>
                      {s.early}
                    </td>
                    <td className="r num" style={{ color: pivotColor(s.pivotDist) }}>
                      {s.pivotDist == null ? '—' : fmtPct(s.pivotDist, 1)}
                    </td>
                    <td className="r num c-muted">{s.volX.toFixed(2)}×</td>
                    <td className="r num c-muted">
                      {s.rs[0]} / {s.rs[1]}
                    </td>
                    <td>
                      <PhasePill p={s.phase} size="sm" />
                    </td>
                    <td>
                      <VerdictPill v={s.verdict} size="sm" />
                    </td>
                  </>
                ) : (
                  <>
                    {!compact && (
                      <td>
                        <StagePill s={s.stage} size="sm" />
                      </td>
                    )}
                    <td>
                      <VerdictPill v={s.verdict} size="sm" />
                    </td>
                    <td>
                      <ScoreBar value={s.convergence} size="sm" label={t('Điểm hội tụ')} />
                    </td>
                    {!compact && (
                      <td className="r num" style={{ color: scoreColor(s.early) }}>
                        {s.early}
                      </td>
                    )}
                    {!compact && (
                      <td>
                        <HeatStrip scores={s.scores} missing={s.missingScores} />
                      </td>
                    )}
                    {!compact && <td className="r num c-muted">{s.volX.toFixed(2)}×</td>}
                  </>
                )}
              </tr>
            )
          })}
          {teaser.map((s) => {
            const lv = rowQuote(s, live[s.symbol], source)
            return (
              <tr
                key={s.symbol}
                className="row-h cursor-pointer"
                onClick={() => open(s)}
                onKeyDown={(e) => e.key === 'Enter' && open(s)}
                tabIndex={0}
                aria-label={`${s.symbol}, ${s.name}. ${t('Mở phân tích, dùng 1 lượt xem hôm nay')}`}
              >
                <td className="!pr-0" />
                <td>
                  <div className="flex items-baseline gap-2">
                    <span className="f-mono text-[13px] font-medium">{s.symbol}</span>
                    <TickerLogo symbol={s.symbol} className="self-center" />
                    <span className="f-mono text-micro c-subtle">{s.exchange}</span>
                  </div>
                  {!compact && (
                    <div className="max-w-[200px] truncate text-[12px] c-subtle">{s.name}</div>
                  )}
                </td>
                {!compact && <td className="text-[12px] c-muted">{t(s.sector)}</td>}
                <td className="r">
                  <Flash value={lv.p} className="num px-1">
                    {fmtP(lv.p)}
                  </Flash>
                </td>
                <td className="r">
                  <Pct v={lv.c} />
                </td>
                <td colSpan={cols - (compact ? 4 : 5)}>
                  <span className="inline-flex items-center gap-2 text-[12px] c-muted">
                    <Lock size={11} className="c-lime" aria-hidden />
                    {teaserNote ?? t('Mở phân tích (dùng 1 lượt xem hôm nay)')}
                    <ArrowRight size={12} className="c-lime" aria-hidden />
                  </span>
                </td>
              </tr>
            )
          })}
          {lockedRest > 0 && (
            <tr>
              <td colSpan={cols} className="!p-3">
                <Locked rows={2} cols={4} benefit={benefit} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
