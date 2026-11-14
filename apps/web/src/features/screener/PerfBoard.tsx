/**
 * Hiệu suất ranking board (prototype 6311–6433): the "Xếp hạng" list for ranks 4+, the
 * period-comparison matrix, and the "Độ rộng" and "Theo ngành" side panels. Props-driven:
 * the page owns the data, the frozen order and the filters.
 */
import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Star } from 'lucide-react'
import { EmptyState, Panel, Segmented } from '../../components/ui'
import { cx, fmtInt, mix, toneColor } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import {
  LockedNote,
  RankDelta,
  ScrFootnote,
  ScrMethod,
  ScrPrice,
  ScrTicker,
  TempTag,
  stickyCell,
} from './QuickParts'
import { PERIODS, fmtR, heatAlpha, type Period, type PerfResult, type PerfRow } from './quick'

const periodLabel = (p: Period) => PERIODS.find((x) => x.v === p)!.full
const volColor = (v: number | null) =>
  v != null && v >= 1.5 ? 'var(--lime)' : 'var(--muted-foreground)'
const fmtVolX = (v: number | null) => (v == null ? '—' : `${v.toFixed(2)}×`)
const RACE_GRID = 'grid-cols-[44px_88px_1fr_auto] sm:grid-cols-[44px_110px_70px_1fr_64px_28px]'

export function PerfBoard({
  result,
  rows,
  freshKeys,
  period,
  sector,
  streaming,
  onSector,
}: {
  result: PerfResult
  /** Rows in the frozen shown order, top 3 included (they are cards on the page). */
  rows: PerfRow[]
  /** Symbols in the order the server ranks them now (for ▲▼). */
  freshKeys: string[]
  period: Period
  sector: string
  streaming: boolean
  onSector: (id: string) => void
}) {
  const t = useT()
  const { watch, toggleWatch } = useHm()
  const navigate = useNavigate()
  const [view, setView] = useState<'race' | 'matrix'>('race')
  const rest = rows.slice(3)
  const label = t(periodLabel(period)).toLowerCase()
  const maxAbs = Math.max(0.0001, ...rows.map((x) => Math.abs(x.ret[period] ?? 0)))
  const { breadth, sectors } = result
  const upShare = breadth.n ? breadth.up / breadth.n : 0
  const secMax = Math.max(0.0001, ...sectors.map((g) => Math.abs(g.avg ?? 0)))
  const median = breadth.median
  const open = (symbol: string) =>
    void navigate({ to: '/dashboard/stocks/$symbol', params: { symbol: symbol.toLowerCase() } })
  return (
    <div className="grid grid-cols-12 gap-3">
      <Panel
        className="col-span-12 xl:col-span-8"
        eyebrow={
          view === 'race' && rows.length > 3
            ? `${t('HẠNG')} 4–${rows.length}`
            : `TOP ${rows.length}`
        }
        title={
          view === 'race'
            ? `${t('Bảng xếp hạng')} · ${label}`
            : t('Tăng đều qua các kỳ hay chỉ một lúc')
        }
        right={
          <Segmented
            size="sm"
            label={t('Kiểu xem')}
            value={view}
            onChange={setView}
            options={[
              { v: 'race', l: t('Xếp hạng') },
              { v: 'matrix', l: t('So sánh các kỳ') },
            ]}
          />
        }
        noPad
      >
        {view === 'race' ? (
          <ol>
            <li
              aria-hidden
              className={cx(
                'bd-b f-mono grid gap-3 px-4 py-2 text-micro uppercase tracking-[0.08em] c-subtle md:px-5',
                RACE_GRID,
              )}
            >
              <span>#</span>
              <span>{t('Mã')}</span>
              <span className="hidden text-right sm:block">{t('Giá')}</span>
              <span className="text-right">
                {t('Mức tăng')} {label}
              </span>
              <span
                className="hidden text-right sm:block"
                title={t('Khối lượng hôm nay / trung bình 20 phiên')}
              >
                {t('KL/TB20')}
                {result.intraday && <TempTag title="Tạm: khối lượng mới tích luỹ đến lúc này" />}
              </span>
              <span className="hidden sm:block" />
            </li>
            {rest.map((x, j) => {
              const i = j + 3
              const r = x.ret[period]
              const starred = watch.includes(x.symbol)
              return (
                <li
                  key={x.symbol}
                  className={cx(
                    'bd-t row-h grid items-center gap-3 px-4 py-2.5 first:border-0 md:px-5',
                    RACE_GRID,
                  )}
                >
                  <span className="num text-[12px] c-subtle">
                    {String(i + 1).padStart(2, '0')}
                    <RankDelta i={i} keys={freshKeys} sym={x.symbol} show={streaming} />
                  </span>
                  <ScrTicker row={x} />
                  <span className="hidden text-right sm:block">
                    <ScrPrice row={x} />
                  </span>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="bg-panel2 relative h-2.5 flex-1" aria-hidden>
                      <span
                        className="absolute inset-y-0 left-0"
                        style={{
                          width: `${(Math.abs(r ?? 0) / maxAbs) * 100}%`,
                          background: toneColor(r ?? 0),
                          opacity: 0.8,
                        }}
                      />
                    </span>
                    <span
                      className="num w-[60px] text-right text-[13px]"
                      style={{ color: toneColor(r ?? 0) }}
                    >
                      {fmtR(r)}
                    </span>
                  </span>
                  <span
                    className="num hidden text-right text-[12px] sm:block"
                    style={{ color: volColor(x.volX) }}
                  >
                    {fmtVolX(x.volX)}
                  </span>
                  <button
                    className="hidden justify-center sm:inline-flex"
                    onClick={() => toggleWatch(x.symbol)}
                    aria-label={
                      starred
                        ? t('Bỏ {s} khỏi watchlist').replace('{s}', x.symbol)
                        : t('Thêm {s} vào watchlist').replace('{s}', x.symbol)
                    }
                    aria-pressed={starred}
                  >
                    <Star
                      size={13}
                      className={starred ? 'c-gold' : 'c-subtle'}
                      fill={starred ? 'currentColor' : 'none'}
                    />
                  </button>
                </li>
              )
            })}
            {!rows.length && (
              <li className="p-4">
                <EmptyState
                  title={t('Không mã nào trong bộ lọc')}
                  desc={t('Nới ngưỡng GTGD hoặc bỏ lọc sàn/ngành.')}
                />
              </li>
            )}
          </ol>
        ) : (
          <div className="scroll-thin overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-10">#</th>
                  <th style={stickyCell}>{t('Mã')}</th>
                  {PERIODS.map((p) => (
                    <th
                      key={p.v}
                      className="r"
                      style={p.v === period ? { color: 'var(--lime)' } : undefined}
                    >
                      {t(p.full)}
                    </th>
                  ))}
                  <th className="r" title={t('Số kỳ có lợi suất dương')}>
                    {t('Kỳ tăng')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x, i) => {
                  const vals = PERIODS.map((p) => x.ret[p.v])
                  const pos = vals.filter((v) => v != null && v > 0).length
                  return (
                    <tr
                      key={x.symbol}
                      className="row-h cursor-pointer"
                      onClick={() => open(x.symbol)}
                    >
                      <td className="num text-[12px] c-subtle">{String(i + 1).padStart(2, '0')}</td>
                      <td style={stickyCell}>
                        <ScrTicker row={x} />
                      </td>
                      {PERIODS.map((p, k) => (
                        <td
                          key={p.v}
                          className="r num text-[12px]"
                          style={{
                            background: mix(
                              (vals[k] ?? 0) >= 0 ? 'var(--lime)' : 'var(--coral)',
                              heatAlpha(p.v, vals[k]) * 100,
                            ),
                            color: 'var(--foreground)',
                          }}
                        >
                          {fmtR(vals[k])}
                        </td>
                      ))}
                      <td className="r">
                        <span
                          className="inline-flex gap-[3px]"
                          aria-label={`${pos} ${t('trên 5 kỳ tăng')}`}
                        >
                          {vals.map((v, k) => (
                            <span
                              key={k}
                              className="h-3 w-1.5"
                              style={{
                                background: v != null && v > 0 ? 'var(--lime)' : 'var(--line)',
                              }}
                            />
                          ))}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <LockedNote n={result.lockedRest} universe={result.universe} action="xếp hạng" />
        <ScrFootnote
          thin={result.thin}
          extra={streaming ? 'Thứ hạng tự xếp lại mỗi 10 giây; ▲▼ là hạng nếu xếp lại ngay.' : ''}
        />
        <ScrMethod
          items={[
            [
              'Hôm nay',
              'Giá / giá tham chiếu − 1. UPCOM: tham chiếu ước tính từ giá bình quân phiên trước',
            ],
            [
              '1 tuần · 1 tháng · 3 tháng',
              'r_n = C_t / C_(t−n) − 1, n = 5 · 21 · 63 phiên, giá điều chỉnh',
            ],
            ['Từ đầu năm', 'C_t / giá đóng cửa phiên cuối năm trước − 1'],
            [
              'Tăng ổn định',
              'r_n / (σ_ngày,63 × √n): tách mã tăng đều khỏi mã chỉ có một phiên trần',
            ],
            ['Ngành', 'Trung bình lợi suất các mã trong bộ lọc, cùng kỳ'],
            [
              'Đủ dữ liệu',
              '≥ n+1 phiên và ≥ 18/20 phiên gần nhất có giao dịch. Hoà: GTGD TB20, rồi mã',
            ],
          ]}
          note="Trong phiên chỉ giá thay đổi: các mốc C_(t−n) được tính sẵn mỗi đêm. KL có thể gồm thoả thuận."
        />
      </Panel>

      <div className="col-span-12 grid content-start gap-3 md:grid-cols-2 xl:col-span-4 xl:grid-cols-1">
        <Panel
          eyebrow={t('ĐỘ RỘNG')}
          title={`${Math.round(upShare * 100)}% ${t('mã tăng')} · ${label}`}
        >
          <div className="bg-panel2 relative h-2" aria-hidden>
            <span
              className="absolute inset-y-0 left-0"
              style={{ width: `${upShare * 100}%`, background: 'var(--lime)', opacity: 0.8 }}
            />
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px]">
            <div>
              <dt className="c-subtle">{t('Trung vị')}</dt>
              <dd className="num text-[18px]" style={{ color: toneColor(median ?? 0) }}>
                {fmtR(median)}
              </dd>
            </div>
            <div>
              <dt className="c-subtle">{t('Có phiên trần (5 phiên)')}</dt>
              <dd className="num text-[18px]">{fmtInt(breadth.withCeil)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-[12px] c-muted">
            {upShare >= 0.6
              ? t('Sức mạnh lan rộng: đa số mã cùng tăng.')
              : upShare <= 0.4
                ? t('Thị trường phân hoá: chỉ một nhóm nhỏ dẫn đầu.')
                : t('Tăng giảm đan xen.')}
          </p>
        </Panel>
        <Panel eyebrow={t('THEO NGÀNH')} title={t('Ngành nào kéo bảng xếp hạng')} noPad>
          <ul>
            {sectors.map((g) => (
              <li key={g.id}>
                <button
                  className={cx(
                    'bd-t row-h grid w-full grid-cols-[1fr_90px_56px] items-center gap-3 px-4 py-2 text-left md:px-5',
                    sector === g.id && 'hm-glow',
                  )}
                  onClick={() => onSector(g.id)}
                  aria-pressed={sector === g.id}
                >
                  <span className="truncate text-[13px]">
                    {t(g.name)} <span className="text-micro c-subtle">· {g.n}</span>
                  </span>
                  <span className="bg-panel2 relative h-2" aria-hidden>
                    <span
                      className="absolute inset-y-0 left-0"
                      style={{
                        width: `${(Math.abs(g.avg ?? 0) / secMax) * 100}%`,
                        background: toneColor(g.avg ?? 0),
                        opacity: 0.8,
                      }}
                    />
                  </span>
                  <span
                    className="num text-right text-[12px]"
                    style={{ color: toneColor(g.avg ?? 0) }}
                  >
                    {fmtR(g.avg)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="f-mono bd-t px-4 py-2.5 text-micro c-subtle md:px-5">
            {t('Bấm một ngành để lọc bảng xếp hạng.')}
          </p>
        </Panel>
      </div>
    </div>
  )
}
