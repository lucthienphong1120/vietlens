/**
 * Tích lũy (prototype AccPage 6600): names moving sideways in a narrow box for weeks on
 * unusual volume. The Gateway ranks the whole universe (top 100 of the chosen group); the
 * page shows measurements only (no score, no class), polls every 30 s in a live session and
 * leaves tier rules to the server (Free gets VN30 and a count of the rest).
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useState } from 'react'
import { X } from 'lucide-react'
import { Disclaimer, ErrorState, PageTitle, Panel, Pill, Segmented } from '../../components/ui'
import { SESSIONS } from '../../lib/domain'
import { cx, fmtP } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { getAccumulation } from '../../lib/market/api'
import type { View } from '../../lib/market/types'
import { prefersReducedMotion } from '../../lib/theme'
import { AlertDialog } from '../stocks/AlertDialog'
import { AccBell, AccBoard, AccChart, AccDetail, accColor, nearTop } from './AccBoard'
import { ControlCard, ScrIntent, ScrPrice, TempTag } from './QuickParts'
import { ScrScatter } from './ScrScatter'
import {
  DEFAULT_QF,
  accQuery,
  pollMs,
  type AccResult,
  type AccRow,
  type QuickFilter,
} from './quick'
import { useQuick } from './useQuick'

/** Route loader: the default query (đủ điều kiện hộp, by sessions, whole market). */
export const loadAccPage = () =>
  getAccumulation({ data: accQuery({ group: 'pass', sort: 'len', qf: DEFAULT_QF }, false) })

const SORTS: { v: AccResult['sort']; l: string }[] = [
  { v: 'len', l: 'Số phiên' },
  { v: 'top', l: 'Sát đỉnh hộp' },
  { v: 'vol', l: 'KL hộp/trước hộp' },
]

export function AccPage({ data }: { data: View<AccResult> }) {
  const t = useT()
  const { tier, freshEff, session } = useHm()
  const free = tier === 'free'
  const [qf, setQf] = useState<QuickFilter>(DEFAULT_QF)
  const [group, setGroup] = useState<AccResult['group']>('pass')
  const [sort, setSort] = useState<AccResult['sort']>('len')
  const [open, setOpen] = useState<string | null>(null)
  const [alertRow, setAlertRow] = useState<AccRow | null>(null)

  const { view, pending, refetch } = useQuick(
    data,
    accQuery({ group, sort, qf }, free),
    (q) => getAccumulation({ data: q }),
    pollMs('acc', freshEff, SESSIONS[session].live),
    { live: SESSIONS[session].live, freshEff },
  )
  const result = view.data
  const failed = view.meta.missing.includes('screeners')
  const rows = result.items
  const podium = rows.slice(0, 3)
  const openPodium = podium.find((x) => x.symbol === open)
  const toggle = (s: string) => setOpen((x) => (x === s ? null : s))
  const pick = (s: string) => {
    setOpen(s)
    setTimeout(
      () =>
        document.getElementById(`acc-${s}`)?.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'start',
        }),
      80,
    )
  }
  const sortLabel = SORTS.find((o) => o.v === sort)!.l

  return (
    <>
      <PageTitle
        eyebrow={t('07 / BỘ LỌC · TÍCH LŨY')}
        title={t('Ai đang gom hàng trong im lặng.')}
        desc={t(
          'Mã đi ngang trong hộp hẹp nhiều tuần với khối lượng cao bất thường. Danh sách để theo dõi và đặt cảnh báo, chưa phải tín hiệu mua.',
        )}
      />
      <ScrIntent
        q={t('Mã nào đang đi ngang trong hộp hẹp với khối lượng cao bất thường?')}
        rhythm={t('Cuối phiên: hộp và số đo chốt lúc 15:00, trong phiên chỉ giá và vị trí đổi')}
        action={t('Đặt cảnh báo khi giá vượt đỉnh hộp')}
      />
      <ControlCard
        title={t('Đang xem')}
        group={{
          label: t('Nhóm'),
          value: group,
          onChange: (g) => {
            setGroup(g)
            setOpen(null)
          },
          options: [
            { v: 'pass', l: `${t('Đủ điều kiện hộp')} · ${result.counts.pass}` },
            { v: 'near', l: `${t('Thiếu 1 điều kiện')} · ${result.counts.near}` },
          ],
        }}
        meta={view.meta}
        intraday={result.intraday}
        qf={qf}
        onQf={(patch) => setQf((q) => ({ ...q, ...patch }))}
        free={free}
        sectorName={result.sectors.find((s) => s.id === qf.sector)?.name}
        chips={
          sort !== 'len'
            ? [
                {
                  label: `${t('Xếp theo')}: ${t(sortLabel).toLowerCase()}`,
                  aria: t('Xếp lại theo số phiên'),
                  onClear: () => setSort('len'),
                },
              ]
            : []
        }
        advN={Number(sort !== 'len')}
        onReset={() => {
          setQf(DEFAULT_QF)
          setSort('len')
        }}
      >
        <div>
          <div className="mb-1.5 text-[13px]">{t('Xếp theo')}</div>
          <Segmented
            size="sm"
            label={t('Xếp theo')}
            value={sort}
            onChange={setSort}
            options={SORTS.map((o) => ({ v: o.v, l: t(o.l) }))}
          />
          <p className="mt-1.5 text-[12px] c-subtle">
            {t('Sát đỉnh hộp = giá đang ở gần đỉnh nhất, gần điểm kích hoạt nhất.')}
          </p>
        </div>
      </ControlCard>

      {failed ? (
        <Panel>
          <ErrorState text={t('Chưa tải được bảng xếp hạng')} onRetry={() => void refetch()} />
        </Panel>
      ) : (
        <div className={cx('transition-opacity', pending && 'opacity-60')}>
          <Panel
            className="mb-3"
            eyebrow={`${rows.length} ${t('MÃ')} · ${t('BẢN ĐỒ')}`}
            title={t('Hộp càng dài, khối lượng càng lớn càng đáng chú ý')}
            right={
              <span className="f-mono text-micro c-subtle">
                {t('Bấm một chấm để xem chi tiết')}
              </span>
            }
          >
            <ScrScatter
              points={rows.flatMap((x) =>
                x.volBoost == null
                  ? []
                  : [{ id: x.symbol, x: x.box.n, y: x.volBoost, r: 5, color: accColor(x) }],
              )}
              sel={open ?? undefined}
              onPick={pick}
              height={260}
              label={t('Bản đồ tích lũy: số phiên trong hộp và khối lượng so với trước hộp')}
              x={{
                min: 20,
                max: 125,
                ticks: [20, 40, 60, 80, 100, 120],
                fmt: String,
                label: t('Số phiên trong hộp →'),
              }}
              y={{
                min: 0.7,
                max: 2.7,
                ticks: [1, 1.5, 2, 2.5],
                fmt: (v) => `${v.toFixed(1)}×`,
                label: t('KL hộp / trước hộp'),
              }}
              refs={[{ y: 1.5, l: t('Ngưỡng 1,5×'), c: 'var(--gold)' }]}
            />
          </Panel>

          <div className="scroll-thin mb-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible sm:pb-0">
            {podium.map((x, i) => {
              const on = open === x.symbol
              return (
                <div
                  key={x.symbol}
                  id={`acc-${x.symbol}`}
                  role="button"
                  tabIndex={0}
                  aria-expanded={on}
                  onClick={() => toggle(x.symbol)}
                  onKeyDown={(e) =>
                    (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle(x.symbol))
                  }
                  className={cx(
                    'bd bg-panel hv-border w-[78%] shrink-0 cursor-pointer snap-start p-4 text-left transition-colors sm:w-auto',
                    (i === 0 || on) && 'hm-glow',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="f-mono text-micro c-subtle">
                        {t('HẠNG')} {String(i + 1).padStart(2, '0')}
                      </div>
                      <div className="f-mono mt-1 text-[20px]">{x.symbol}</div>
                      <div className="max-w-[180px] truncate text-[12px] c-subtle">{x.name}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <Pill size="sm" color={accColor(x)}>
                        {t(group === 'pass' ? 'Đủ điều kiện' : 'Thiếu 1 điều kiện')}
                      </Pill>
                      {nearTop(x) && (
                        <span className="f-mono text-micro c-gold">{t('SÁT ĐỈNH HỘP')}</span>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex items-end gap-2">
                    <span className="num text-[34px] leading-none">{x.box.n}</span>
                    <span className="f-mono mb-1 text-micro c-subtle">
                      {t('PHIÊN TRONG HỘP')}
                      {result.intraday && <TempTag />}
                    </span>
                  </div>
                  <div className="-mx-1 mt-2">
                    <AccChart row={x} n={70} />
                  </div>
                  <div className="mt-2 flex items-end justify-between gap-2">
                    <div className="text-[12px] leading-relaxed c-muted">
                      <div>
                        {t('KL')}{' '}
                        <span className="num">
                          {x.volBoost == null ? '—' : `${x.volBoost.toFixed(1)}×`}
                        </span>{' '}
                        · {t('Giá')} <ScrPrice row={x} />
                      </div>
                      <div>
                        {t('Vượt đỉnh')} &gt; <span className="num c-fg">{fmtP(x.trigger)}</span>
                      </div>
                      <div>
                        {t('Thủng đáy')} &lt; <span className="num c-fg">{fmtP(x.box.ll)}</span>
                      </div>
                    </div>
                    <AccBell row={x} onAlert={setAlertRow} />
                  </div>
                </div>
              )
            })}
          </div>
          {openPodium && (
            <div className="bd mb-3">
              <div className="bd-b bg-panel flex items-center justify-between px-4 py-2.5 md:px-5">
                <span className="f-mono text-[13px]">
                  {openPodium.symbol}{' '}
                  <span className="text-micro c-subtle">· {openPodium.name}</span>
                </span>
                <button
                  className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
                  onClick={() => setOpen(null)}
                  aria-label={t('Đóng chi tiết')}
                >
                  <X size={12} />
                </button>
              </div>
              <AccDetail row={openPodium} onAlert={setAlertRow} />
            </div>
          )}
          <AccBoard
            result={result}
            rows={rows}
            open={open}
            onToggle={toggle}
            onAlert={setAlertRow}
            sector={qf.sector}
            onSector={(id) => setQf((q) => ({ ...q, sector: q.sector === id ? '' : id }))}
          />
        </div>
      )}
      <AlertDialog
        open={alertRow != null}
        onClose={() => setAlertRow(null)}
        symbol={alertRow?.symbol ?? ''}
        refPrice={alertRow?.trigger ?? 0}
      />
      <Disclaimer className="mt-3" />
    </>
  )
}
