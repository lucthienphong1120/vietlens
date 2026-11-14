/**
 * Vĩ mô (prototype §7.8.2 `MacroPage`): one KPI tile per macro series, a chart per series
 * (one axis each, never dual-axis), the macro → sector sensitivity matrix (Max only,
 * locked by the Gateway below Max), macro brief and event calendar.
 * Data: mkt.macro_meta / macro_series through the Gateway (/internal/v1/macro). Blocks
 * without a source yet (brief, events) are listed in meta.missing and show EmptyState.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { EmptyState, ErrorState, Locked, PageTitle, Panel, Spark } from '../../components/ui'
import { MultiLineChart, SeriesKey } from '../../components/charts/MultiLineChart'
import { groupSeries } from './groups'
import { MINUS, fmtInt, mix } from '../../lib/format'
import type { MarketContext } from '../../lib/market/context'
import { isLocked, type MacroSeriesView, type MacroView, type View } from '../../lib/market/types'
import { useI18n } from '../../lib/i18n'

const SIGN: Record<number, string> = { 2: '++', 1: '+', 0: '·', [-1]: MINUS, [-2]: MINUS + MINUS }
const COLORS = ['var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s1)']
/** KPI row: one column per series up to 6 (static class names for Tailwind). */
const KPI_COLS: Record<number, string> = {
  1: 'xl:grid-cols-1',
  2: 'xl:grid-cols-2',
  3: 'xl:grid-cols-3',
  4: 'xl:grid-cols-4',
  5: 'xl:grid-cols-5',
  6: 'xl:grid-cols-6',
}
/** Chart grid: the first chart wider when there are two or more. */
const chartSpan = (i: number, n: number) =>
  n === 1
    ? 'col-span-12'
    : n === 2
      ? i === 0
        ? 'col-span-12 lg:col-span-7'
        : 'col-span-12 lg:col-span-5'
      : i === 0
        ? 'col-span-12'
        : 'col-span-12 lg:col-span-6'
const PER: Record<string, string> = {
  daily: 'phiên',
  weekly: 'tuần',
  monthly: 'tháng',
  quarterly: 'quý',
  annual: 'năm',
}

const fmtValue = (v: number) =>
  Math.abs(v) >= 1000 ? fmtInt(v) : v.toFixed(2).replace(/\.?0+$/, '')

/** "3.82%" / "25.385 ₫" */
const withUnit = (v: number, unit: string) =>
  unit === '%' ? `${fmtValue(v)}%` : `${fmtValue(v)}${unit ? ` ${unit}` : ''}`

const PER_CHANGE: Record<string, string> = {
  daily: '{v} / phiên',
  weekly: '{v} / tuần',
  monthly: '{v} / tháng',
  quarterly: '{v} / quý',
  annual: '{v} / năm',
}

function change(s: MacroSeriesView, t: (vi: string) => string) {
  const n = s.points.length
  if (n < 2) return null
  const d = s.points[n - 1].v - s.points[n - 2].v
  const sign = d > 0 ? '+' : d < 0 ? MINUS : '±'
  const abs = Math.abs(d)
  const amount =
    s.unit === '%' ? t('{n} điểm %').replace('{n}', abs.toFixed(2)) : withUnit(abs, s.unit)
  const per = PER_CHANGE[s.freq]
  return {
    d,
    text: per ? t(per).replace('{v}', sign + amount) : `${sign}${amount} / ${s.freq}`,
  }
}

export function MacroPage({ data, macro }: { data: MarketContext; macro: View<MacroView> }) {
  const navigate = useNavigate()
  const router = useRouter()
  const { t } = useI18n()
  const miss = new Set(macro.meta.missing)
  const { series, sectorLinks } = macro.data
  const asOf = `${macro.meta.asOf.slice(8, 10)}/${macro.meta.asOf.slice(5, 7)}/${macro.meta.asOf.slice(0, 4)}`
  const failed = macro.meta.freshness === 'down'
  const kpis = series.slice(0, 12)
  const groups = groupSeries(series)
  const linked = isLocked(sectorLinks)
    ? []
    : data.sectors.filter((s) => sectorLinks.some((f) => s.id in f.v))

  return (
    <>
      <PageTitle
        eyebrow={t('Vĩ mô')}
        title={t('Bức tranh lớn, trong một trang.')}
        desc={t(
          'Lãi suất, tỷ giá, thanh khoản hệ thống và lịch sự kiện, kèm mức tác động lên từng ngành để bạn biết tin vĩ mô nào đáng để ý.',
        )}
        right={
          series.length ? (
            <span className="f-mono text-micro c-subtle">
              {t('Cập nhật')} {asOf}
            </span>
          ) : undefined
        }
      />
      <div className="grid grid-cols-12 gap-3">
        {failed ? (
          <div className="hm-panel col-span-12 p-4">
            <ErrorState
              text={t('Chưa tải được dữ liệu vĩ mô')}
              onRetry={() => void router.invalidate()}
            />
          </div>
        ) : !series.length ? (
          <Panel className="col-span-12">
            <EmptyState
              title={t('Chưa có dữ liệu vĩ mô')}
              desc={t('Chuỗi lãi suất, tỷ giá và CPI sẽ hiển thị khi nguồn vĩ mô được nạp.')}
            />
          </Panel>
        ) : (
          <>
            <div
              className={`col-span-12 grid grid-cols-2 gap-3 md:grid-cols-3 ${KPI_COLS[Math.min(kpis.length, 6)] ?? 'xl:grid-cols-6'}`}
            >
              {kpis.map((s, i) => {
                const last = s.points[s.points.length - 1]
                const ch = change(s, t)
                return (
                  <div key={s.code} className="hm-panel flex min-w-0 flex-col p-4">
                    <div className="eyebrow line-clamp-2 min-h-[2lh]" title={t(s.name)}>
                      {t(s.name)}
                    </div>
                    <div className="num mt-2 text-[24px] leading-none">
                      {last ? withUnit(last.v, s.unit) : '—'}
                    </div>
                    <div className="f-mono mt-1.5 truncate text-micro c-subtle">
                      {ch ? ch.text : last?.d} · {s.source}
                    </div>
                    {s.points.length > 1 && (
                      <div className="-mb-1 mt-auto overflow-hidden pt-3">
                        <Spark
                          data={s.points.map((p) => p.v)}
                          color={COLORS[i % COLORS.length]}
                          w={200}
                          h={28}
                          fill={false}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            {groups.map((g, gi) => (
              <Panel
                key={g.key}
                className={chartSpan(gi, groups.length)}
                eyebrow={`${String(gi + 1).padStart(2, '0')} / ${t(PER[g.freq] === 'năm' ? 'Theo năm' : PER[g.freq] === 'phiên' ? 'Theo phiên' : 'Theo kỳ').toUpperCase()}`}
                title={g.title.split(' · ').map(t).join(' · ')}
                right={
                  <span className="f-mono text-micro c-subtle">
                    {g.unit || '—'} · {g.labels.length} {t(PER[g.freq] ?? g.freq)}
                  </span>
                }
              >
                {g.lines.length > 1 && (
                  <div className="mb-3">
                    <SeriesKey
                      items={g.lines.map((l, i) => ({
                        key: l.code,
                        label: t(l.label),
                        color: COLORS[(gi + i) % COLORS.length],
                      }))}
                    />
                  </div>
                )}
                <MultiLineChart
                  labels={g.labels}
                  series={g.lines.map((l, i) => ({
                    key: l.code,
                    label: t(l.label),
                    color: COLORS[(gi + i) % COLORS.length],
                    values: l.values,
                  }))}
                  height={gi === 0 && groups.length !== 2 ? 260 : 230}
                  fmt={(v) => fmtValue(v)}
                  unit={g.unit === '%' ? '%' : ''}
                  endLabels={false}
                />
                <p className="f-mono mt-2 text-micro c-subtle">
                  {t('Nguồn')}: {g.sources.join(', ')}
                </p>
              </Panel>
            ))}
          </>
        )}

        <Panel
          className="col-span-12 lg:col-span-7"
          eyebrow={t('ĐỘ NHẠY THEO NGÀNH')}
          title={t('Tin vĩ mô chạm tới ngành nào')}
          noPad
        >
          {isLocked(sectorLinks) ? (
            <div className="p-4 md:p-5">
              <Locked
                plan={sectorLinks.upgrade}
                rows={3}
                cols={5}
                benefit={t('Gói Max mở ma trận tác động của tin vĩ mô lên từng ngành.')}
              />
            </div>
          ) : !linked.length ? (
            <EmptyState
              title={t('Chưa có ngành để đối chiếu')}
              desc={t(
                'Ma trận hiển thị khi có điểm sóng ngành của các ngành được mô hình đánh giá.',
              )}
            />
          ) : (
            <>
              <div className="scroll-thin overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{t('Nếu…')}</th>
                      {linked.map((s) => (
                        <th key={s.id} className="!px-1 !text-center" title={t(s.name)}>
                          {t(s.short)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sectorLinks.map((f) => (
                      <tr key={f.k}>
                        <td className="text-[13px]">{t(f.k)}</td>
                        {linked.map((s) => {
                          const v = f.v[s.id] ?? 0
                          const c = v > 0 ? 'var(--lime)' : v < 0 ? 'var(--coral)' : null
                          return (
                            <td key={s.id} className="min-w-[44px] !p-[2px]">
                              <span
                                title={`${t(f.k)} → ${t(s.name)}:${t(v > 0 ? 'có lợi' : v < 0 ? 'bất lợi' : 'ít ảnh hưởng')}`}
                                className="num flex h-8 items-center justify-center text-[12px]"
                                style={{
                                  background: c ? mix(c, Math.abs(v) * 14) : 'transparent',
                                  color: c ?? 'var(--subtle)',
                                }}
                              >
                                {SIGN[v]}
                              </span>
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="f-mono bd-t px-4 py-3 text-micro c-subtle md:px-5">
                ++ {t('có lợi rõ')} · + {t('có lợi')} · · {t('ít ảnh hưởng')} · {MINUS}{' '}
                {t('bất lợi')} · {MINUS}
                {MINUS} {t('bất lợi rõ')}.{' '}
                {t('Đánh giá theo mô hình của Nhà phân tích Vĩ mô & Ngành.')}
              </p>
            </>
          )}
        </Panel>

        <div className="col-span-12 flex flex-col gap-3 lg:col-span-5">
          <Panel eyebrow={t('NHẬN ĐỊNH VĨ MÔ')} title={t('Điều đang thay đổi')} glow>
            <p className="text-[13px] leading-relaxed c-muted">
              {t(
                'Nhận định vĩ mô chưa phát hành. Nhận định được viết từ dữ liệu khi nguồn vĩ mô đủ lịch sử.',
              )}
            </p>
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline' }), 'mt-3')}
              onClick={() =>
                void navigate({
                  to: '/dashboard/ask-ai',
                  search: { q: t('Lãi suất và tỷ giá đang tác động thế nào tới thị trường?') },
                })
              }
            >
              <Sparkles size={13} aria-hidden /> {t('Hỏi AI về vĩ mô')}
            </button>
          </Panel>
          <Panel eyebrow={t('LỊCH SỰ KIỆN')} title={t('Bốn tuần tới')}>
            <p className="text-[13px] leading-relaxed c-muted">
              {miss.has('events')
                ? t('Lịch sự kiện vĩ mô sẽ hiển thị khi nguồn dữ liệu được kết nối.')
                : t('Không có sự kiện trong bốn tuần tới.')}
            </p>
          </Panel>
        </div>
      </div>
    </>
  )
}
