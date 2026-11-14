/**
 * Tích lũy ranking board (prototype AccDetail/AccPage 6440–6794): the expandable detail, the
 * "Bảng xếp hạng" list for ranks 4+ and the "Tổng quan" and "Theo ngành" side panels.
 * Measurements only: no score, no class words. The page owns the data, `open` and the filters.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { ArrowRight, Bell } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { EmptyState, Panel } from '../../components/ui'
import { MINUS, cx, fmtP, toneColor } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { AccBaseLegs } from './AccBaseLegs'
import { ScrCandles } from './ScrCandles'
import { LockedNote, ScrChecks, ScrFootnote, ScrMethod, ScrTicker, TempTag } from './QuickParts'
import { accCheckItems, accSummary, fmtR, triggerGap, type AccResult, type AccRow } from './quick'
import { useDailyBars } from './useQuick'

const ROW =
  'grid grid-cols-[36px_minmax(0,1fr)_56px_28px] sm:grid-cols-[44px_110px_minmax(0,1fr)_56px_56px_56px_28px] items-center gap-3'

/** Lime when all four box checks hold, gold when one is missing. */
export const accColor = (r: AccRow) =>
  Object.values(r.checks).every(Boolean) ? 'var(--lime)' : 'var(--gold)'
/** Pass rows near the top of the box (server `overview.nearTop` uses the same 0.8). */
export const nearTop = (r: AccRow) => Object.values(r.checks).every(Boolean) && r.pos >= 0.8

function PosBar({ pos, color, h }: { pos: number; color: string; h: 'h-1.5' | 'h-2' }) {
  const t = useT()
  return (
    <span
      className={cx('bg-panel2 relative flex-1', h)}
      aria-label={`${t('Vị trí trong hộp')} ${Math.round(pos * 100)}%`}
    >
      <span
        className="absolute inset-y-0 left-0"
        style={{ width: `${pos * 100}%`, background: color, opacity: 0.4 }}
      />
      <span
        className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2"
        style={{ left: `${pos * 100}%`, background: 'var(--foreground)' }}
      />
    </span>
  )
}

/** Daily candles of one name with its box and failed breaks (bars load on demand). */
export function AccChart({ row, n, profile }: { row: AccRow; n: number; profile?: boolean }) {
  const t = useT()
  const { bars, loading, failed } = useDailyBars(row.symbol)
  if (!bars)
    return (
      <div className="f-mono py-6 text-center text-micro c-subtle">
        {failed ? t('Chưa tải được nến') : loading ? '…' : '—'}
      </div>
    )
  return (
    <ScrCandles
      bars={bars}
      n={n}
      box={{ from: row.box.from, hh: row.box.hh, ll: row.box.ll, color: accColor(row) }}
      failsUp={row.failsUp}
      failsDn={row.failsDn}
      profile={
        profile
          ? {
              from: row.box.from,
              closeLabel: t('Đóng cửa'),
              estimateLabel: t('Hồ sơ KL (ước tính từ nến ngày)'),
            }
          : undefined
      }
      label={t('Biểu đồ {s} với hộp {n} phiên')
        .replace('{s}', row.symbol)
        .replace('{n}', String(row.box.n))}
    />
  )
}

export function AccBell({ row, onAlert }: { row: AccRow; onAlert: (r: AccRow) => void }) {
  const t = useT()
  return (
    <button
      className="inline-flex justify-center"
      onClick={(e) => {
        e.stopPropagation()
        onAlert(row)
      }}
      aria-label={`${t('Đặt cảnh báo vượt hộp cho')} ${row.symbol}`}
      title={t('Đặt cảnh báo khi vượt hộp')}
    >
      <Bell size={13} className="c-subtle" />
    </button>
  )
}

/** Expanded view of one name: summary, box chart, checks, both trigger levels and alert. */
export function AccDetail({ row, onAlert }: { row: AccRow; onAlert: (r: AccRow) => void }) {
  const t = useT()
  const navigate = useNavigate()
  const b = row.box
  const up = triggerGap(row.price, row.trigger)
  const dn = triggerGap(row.price, b.ll)
  return (
    <div
      className="grid gap-4 p-4 md:p-5 xl:grid-cols-[minmax(0,1fr)_300px]"
      style={{ background: 'var(--panel-2)' }}
    >
      <div className="min-w-0">
        <p className="text-[13px] leading-relaxed c-muted">{accSummary(row, t)}</p>
        <AccChart row={row} n={120} profile />
        <div className="f-mono mt-1 flex flex-wrap gap-x-4 gap-y-1 text-micro c-subtle">
          <span>120 {t('phiên')}</span>
          <span>
            <span style={{ color: accColor(row) }}>▭</span>{' '}
            {t('hộp {n} phiên').replace('{n}', String(b.n))}
          </span>
          <span>
            <span className="c-gold">▼▲</span> {t('phá vỡ hụt')}
          </span>
          <span>
            <span className="c-sky">—</span> MA50
          </span>
          <span>
            {t('Trước hộp')} {fmtR(row.pre60, 0)}
          </span>
        </div>
        <AccBaseLegs row={row} />
      </div>
      <div className="grid content-start gap-4">
        <div>
          <div className="f-mono flex justify-between text-micro c-subtle">
            <span>
              {t('Đáy')} {fmtP(b.ll)}
            </span>
            <span>
              {t('Đỉnh')} {fmtP(b.hh)}
            </span>
          </div>
          <div className="mt-1.5 flex">
            <PosBar pos={row.pos} color={accColor(row)} h="h-2" />
          </div>
          <div className="mt-3">
            <ScrChecks items={accCheckItems(row, t)} />
          </div>
        </div>
        <div className="bd bg-panel p-3.5">
          <div className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
            {t('Kích hoạt khi')}
          </div>
          <div className="num mt-1 text-[19px]">
            {t('Vượt đỉnh')} &gt; {fmtP(row.trigger)}
          </div>
          <div className="num text-[15px] c-muted">
            {t('Thủng đáy')} &lt; {fmtP(b.ll)}
          </div>
          <div className="mt-0.5 text-[12px] c-muted">
            {t('Khối lượng ≥ 1,4× TB20.')} {t('Còn cách')} {fmtR(up)} / {fmtR(dn)}.
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={cn(buttonVariants({ size: 'sm' }))} onClick={() => onAlert(row)}>
              <Bell size={12} /> {t('Đặt cảnh báo')}
            </button>
            <button
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              onClick={() =>
                void navigate({
                  to: '/dashboard/stocks/$symbol',
                  params: { symbol: row.symbol.toLowerCase() },
                })
              }
            >
              {t('Bàn phân tích')} <ArrowRight size={12} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function AccBoard({
  result,
  rows,
  open,
  onToggle,
  onAlert,
  sector,
  onSector,
}: {
  result: AccResult
  /** Rows in display order, top 3 included (they are cards on the page). */
  rows: AccRow[]
  open: string | null
  onToggle: (symbol: string) => void
  onAlert: (r: AccRow) => void
  sector: string
  onSector: (id: string) => void
}) {
  const t = useT()
  const rest = rows.slice(3)
  const { counts, overview, sectors } = result
  const groupLabel = t(result.group === 'pass' ? 'đủ điều kiện hộp' : 'thiếu 1 điều kiện')
  const share = counts.pass + counts.near ? counts.pass / (counts.pass + counts.near) : 0
  const secMax = Math.max(1, ...sectors.map((g) => g.n))
  return (
    <div className="grid grid-cols-12 gap-3">
      <Panel
        className="col-span-12 xl:col-span-8"
        eyebrow={rows.length > 3 ? `${t('HẠNG')} 4–${rows.length}` : `${rows.length} ${t('MÃ')}`}
        title={`${t('Bảng xếp hạng')} · ${groupLabel}`}
        noPad
      >
        <ol>
          <li
            aria-hidden
            className={cx(
              ROW,
              'bd-b f-mono px-4 py-2 text-micro uppercase tracking-[0.08em] c-subtle md:px-5',
            )}
          >
            <span>#</span>
            <span>{t('Mã')}</span>
            <span className="hidden sm:block">{t('Vị trí trong hộp')}</span>
            <span className="text-right">
              {t('Phiên')}
              {result.intraday && <TempTag />}
            </span>
            <span
              className="hidden text-right sm:block"
              title={t('Khối lượng trong hộp / 60 phiên trước hộp')}
            >
              {t('KL')}
              {result.intraday && <TempTag />}
            </span>
            <span className="hidden text-right sm:block" title="Chaikin Money Flow">
              CMF{result.intraday && <TempTag />}
            </span>
            <span />
          </li>
          {rest.map((x, j) => {
            const on = open === x.symbol
            return (
              <li
                key={x.symbol}
                id={`acc-${x.symbol}`}
                className="bd-t scroll-mt-[72px] first:border-0"
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={on}
                  onClick={() => onToggle(x.symbol)}
                  onKeyDown={(e) =>
                    (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onToggle(x.symbol))
                  }
                  className={cx(ROW, 'row-h cursor-pointer px-4 py-2.5 md:px-5')}
                  style={on ? { background: 'var(--sidebar-accent)' } : undefined}
                >
                  <span className="num text-[12px] c-subtle">{String(j + 4).padStart(2, '0')}</span>
                  <ScrTicker
                    row={x}
                    sub={nearTop(x) ? t('Sát đỉnh hộp') : `${x.exchange} · ${t(x.sector)}`}
                  />
                  <span className="hidden min-w-0 items-center gap-2 sm:flex">
                    <PosBar pos={x.pos} color={accColor(x)} h="h-1.5" />
                    <span className="num w-9 text-right text-micro c-muted">
                      {Math.round(x.pos * 100)}%
                    </span>
                  </span>
                  <span className="num text-right text-[13px]">{x.box.n}</span>
                  <span
                    className="num hidden text-right text-[12px] sm:block"
                    style={{ color: x.checks.vol ? 'var(--lime)' : 'var(--muted-foreground)' }}
                  >
                    {x.volBoost == null ? '—' : `${x.volBoost.toFixed(1)}×`}
                  </span>
                  <span
                    className="num hidden text-right text-[12px] sm:block"
                    style={{ color: toneColor(x.cmf ?? 0) }}
                  >
                    {x.cmf == null
                      ? '—'
                      : `${x.cmf >= 0 ? '+' : MINUS}${Math.abs(x.cmf).toFixed(2)}`}
                  </span>
                  <AccBell row={x} onAlert={onAlert} />
                </div>
                {on && <AccDetail row={x} onAlert={onAlert} />}
              </li>
            )
          })}
          {rows.length > 0 && rows.length <= 3 && (
            <li className="px-4 py-4 text-[13px] c-muted md:px-5">
              {t('Cả {n} mã đã nằm ở nhóm dẫn đầu phía trên.').replace('{n}', String(rows.length))}
            </li>
          )}
          {!rows.length && (
            <li className="p-4">
              <EmptyState
                title={t('Không có mã nào trong nhóm này')}
                desc={t('Chọn nhóm khác, phạm vi rộng hơn, hoặc bấm Đặt lại.')}
              />
            </li>
          )}
        </ol>
        <LockedNote n={result.lockedRest} universe={result.universe} action="quét tích lũy trên" />
        <ScrFootnote
          thin={result.thin}
          extra={t(
            'Hộp và số đo tính trên dữ liệu cuối phiên; trong phiên chỉ giá và vị trí trong hộp thay đổi.',
          )}
        />
        <ScrMethod
          items={[
            ['Hộp giá', 'N lớn nhất trong [20; 120] sao cho (HH_N − LL_N) / LL_N ≤ 12%'],
            ['Đi ngang', 'ER = |C_t − C_(t−N)| / Σ|C_i − C_(i−1)| ≤ 0,30'],
            [
              'Khối lượng',
              'SMA_N(V) / SMA60(V) của 60 phiên trước hộp ≥ 1,5. KL có thể gồm thoả thuận (chưa tách được)',
            ],
            ['Phá vỡ hụt ↑', 'H_i > max(H 10 phiên trước) nhưng C_i đóng dưới mức đó (↓ đối xứng)'],
            [
              'Hướng dòng tiền',
              'CMF = Σ[((C−L)−(H−C))/(H−L)·V] / ΣV · udv = KL phiên tăng / KL phiên giảm',
            ],
          ].map(([k, v]) => [t(k), t(v)])}
          note={t(
            'Kích hoạt = đóng cửa trên đỉnh hộp + 1 bước giá với KL ≥ 1,4× TB20, nối sang tín hiệu breakout.',
          )}
        />
      </Panel>

      <div className="col-span-12 grid content-start gap-3 md:grid-cols-2 xl:col-span-4 xl:grid-cols-1">
        <Panel
          eyebrow={t('TỔNG QUAN')}
          title={`${counts.pass} ${t('đủ điều kiện')} · ${counts.near} ${t('thiếu 1')}`}
        >
          <div className="bg-panel2 relative h-2" aria-hidden>
            <span
              className="absolute inset-y-0 left-0"
              style={{ width: `${share * 100}%`, background: 'var(--lime)', opacity: 0.8 }}
            />
            <span
              className="absolute inset-y-0 right-0"
              style={{
                width: `${(1 - share) * 100}%`,
                background: 'var(--gold)',
                opacity: counts.pass + counts.near ? 0.7 : 0,
              }}
            />
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px]">
            <div>
              <dt className="c-subtle">{t('Sát đỉnh hộp')}</dt>
              <dd className="num text-[18px] c-gold">{overview.nearTop}</dd>
            </div>
            <div>
              <dt className="c-subtle">{t('Số phiên trung bình')}</dt>
              <dd className="num text-[18px]">{overview.avgN ?? '—'}</dd>
            </div>
          </dl>
        </Panel>
        <Panel eyebrow={t('THEO NGÀNH')} title={`${t('Ngành có nhiều mã')} ${groupLabel}`} noPad>
          <ul>
            {sectors.map((g) => (
              <li key={g.id}>
                <button
                  className={cx(
                    'bd-t row-h grid w-full grid-cols-[1fr_90px_32px] items-center gap-3 px-4 py-2 text-left md:px-5',
                    sector === g.id && 'hm-glow',
                  )}
                  onClick={() => onSector(g.id)}
                  aria-pressed={sector === g.id}
                >
                  <span className="truncate text-[13px]">{t(g.name)}</span>
                  <span className="bg-panel2 relative h-2" aria-hidden>
                    <span
                      className="absolute inset-y-0 left-0"
                      style={{
                        width: `${(g.n / secMax) * 100}%`,
                        background: result.group === 'pass' ? 'var(--lime)' : 'var(--gold)',
                        opacity: 0.75,
                      }}
                    />
                  </span>
                  <span className="num text-right text-[12px]">{g.n}</span>
                </button>
              </li>
            ))}
            {!sectors.length && (
              <li className="bd-t px-4 py-3 text-[13px] c-muted md:px-5">{t('Chưa có mã nào.')}</li>
            )}
          </ul>
          <p className="f-mono bd-t px-4 py-2.5 text-micro c-subtle md:px-5">
            {t('Bấm một ngành để lọc.')}
          </p>
        </Panel>
      </div>
    </div>
  )
}
