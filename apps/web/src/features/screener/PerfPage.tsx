/**
 * Hiệu suất (prototype PerfPage 6163): who leads, now. The Gateway ranks the whole
 * universe (top 20); the page keeps the order still between re-sorts (every 10 s or ↻),
 * polls the server fn (5 s realtime, 60 s delayed, only in a live session) and shows
 * measurements only. Tier rules are server-side: Free gets VN30 and a count of the rest.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { RefreshCw } from 'lucide-react'
import { RRGChart } from '../../components/charts/RRGChart'
import { Disclaimer, ErrorState, PageTitle, Panel, Segmented, Spark } from '../../components/ui'
import { SESSIONS } from '../../lib/domain'
import { cx, fmtInt, toneColor } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { getPerf, getPerfRrg } from '../../lib/market/api'
import type { View } from '../../lib/market/types'
import { PerfBoard } from './PerfBoard'
import { ControlCard, RankDelta, ScrIntent, ScrLimitBadge, ScrPrice, TempTag } from './QuickParts'
import {
  DEFAULT_QF,
  PERIODS,
  fmtR,
  perfQuery,
  pollMs,
  type Period,
  type PerfResult,
  type QuickFilter,
} from './quick'
import { useFrozenOrder, useQuick } from './useQuick'

/** Route loader: the default query (1D, by return, whole market). */
export const loadPerfPage = () =>
  getPerf({ data: perfQuery({ period: 'd1', by: 'ret', qf: DEFAULT_QF }, false) })

/** Weekly RRG of the ranked tickers; refetched when the board query changes (nightly data, no poll). */
function useRrg(query: ReturnType<typeof perfQuery>) {
  const key = JSON.stringify(query)
  const [res, setRes] = useState<{
    key: string
    view: Awaited<ReturnType<typeof getPerfRrg>> | null
    failed: boolean
  } | null>(null)
  useEffect(() => {
    let live = true
    getPerfRrg({ data: JSON.parse(key) as typeof query })
      .then((view) => live && setRes({ key, view, failed: false }))
      .catch((err) => {
        console.warn('[perf-rrg]', err)
        if (live) setRes({ key, view: null, failed: true })
      })
    return () => {
      live = false
    }
  }, [key])
  // A result for another query (the board changed, the fetch is still running) is stale: show nothing.
  const cur = res?.key === key ? res : null
  const view = cur?.view ?? null
  const points = useMemo(
    () =>
      (view?.data.items ?? []).slice(0, 12).map((p) => ({
        ...p,
        id: p.symbol,
        name: p.symbol,
        short: p.symbol,
      })),
    [view],
  )
  return {
    points,
    asOf: view?.data.asOf ?? null,
    failed: (cur?.failed ?? false) || (view?.meta.missing.includes('screeners_rrg') ?? false),
  }
}

export function PerfPage({ data }: { data: View<PerfResult> }) {
  const t = useT()
  const { tier, freshEff, session } = useHm()
  const free = tier === 'free'
  const [qf, setQf] = useState<QuickFilter>(DEFAULT_QF)
  const [period, setPeriod] = useState<Period>('d1')
  const [by, setBy] = useState<PerfResult['by']>('ret')
  const streaming = freshEff === 'realtime'

  const { view, pending, refetch, key } = useQuick(
    data,
    perfQuery({ period, by, qf }, free),
    (q) => getPerf({ data: q }),
    pollMs('perf', freshEff, SESSIONS[session].live),
    { live: SESSIONS[session].live, freshEff },
  )
  const result = view.data
  const rrg = useRrg(perfQuery({ period, by, qf }, free))
  const failed = view.meta.missing.includes('screeners')
  const keys = result.items.map((x) => x.symbol)
  const frozen = useFrozenOrder(keys, key)
  const bySym = new Map(result.items.map((x) => [x.symbol, x]))
  const shown = frozen.shown.flatMap((k) => bySym.get(k) ?? [])
  const podium = shown.slice(0, 3)
  const label = t(PERIODS.find((p) => p.v === period)!.full)
  const toggleSector = (id: string) => setQf((q) => ({ ...q, sector: q.sector === id ? '' : id }))

  return (
    <>
      <PageTitle
        eyebrow={t('07 / BỘ LỌC · HIỆU SUẤT')}
        title={t('Ai đang dẫn đầu.')}
        desc={t('Mã tăng mạnh nhất theo khoảng thời gian bạn chọn, cập nhật theo giá trong phiên.')}
      />
      <ScrIntent
        q={t('Mã và ngành nào đang tăng mạnh nhất, ở kỳ nào?')}
        rhythm={t('Trong phiên: giá cập nhật vài giây một lần, xếp lại mỗi 10 giây')}
        action={t('Mở mã dẫn đầu, thêm vào watchlist')}
      />
      <ControlCard
        title={t('Tăng mạnh nhất')}
        group={{
          label: t('Khoảng thời gian'),
          value: period,
          onChange: setPeriod,
          options: PERIODS.map((p) => ({ v: p.v, l: t(p.full) })),
        }}
        meta={view.meta}
        intraday={result.intraday}
        qf={qf}
        onQf={(patch) => setQf((q) => ({ ...q, ...patch }))}
        free={free}
        sectorName={result.sectors.find((s) => s.id === qf.sector)?.name}
        chips={
          by === 'risk'
            ? [
                {
                  label: t('Xếp theo: tăng ổn định'),
                  aria: t('Xếp lại theo mức tăng'),
                  onClear: () => setBy('ret'),
                },
              ]
            : []
        }
        advN={Number(by !== 'ret')}
        onReset={() => {
          setQf(DEFAULT_QF)
          setBy('ret')
        }}
        slot={
          streaming && (
            <button
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
              onClick={frozen.resort}
              title={t('Thứ hạng tự xếp lại mỗi 10 giây. Bấm để xếp ngay.')}
              aria-label={t('Xếp lại thứ hạng ngay')}
            >
              <RefreshCw size={12} />
            </button>
          )
        }
      >
        <div>
          <div className="mb-1.5 text-[13px]">{t('Xếp theo')}</div>
          <Segmented
            size="sm"
            label={t('Xếp theo')}
            value={by}
            onChange={setBy}
            options={[
              { v: 'ret', l: t('Mức tăng') },
              { v: 'risk', l: t('Tăng ổn định') },
            ]}
          />
          <p className="mt-1.5 text-[12px] c-subtle">
            {t(
              'Tăng ổn định = mức tăng chia cho độ dao động hằng ngày. Đẩy mã tăng đều lên trên mã chỉ có một phiên trần.',
            )}
          </p>
        </div>
      </ControlCard>

      {failed ? (
        <Panel>
          <ErrorState text={t('Chưa tải được bảng xếp hạng')} onRetry={() => void refetch()} />
        </Panel>
      ) : (
        <div className={cx('transition-opacity', pending && 'opacity-60')}>
          <div className="scroll-thin mb-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible sm:pb-0">
            {podium.map((x, i) => {
              const r = x.ret[period]
              const spark = x.spark
              return (
                <Link
                  key={x.symbol}
                  to="/dashboard/stocks/$symbol"
                  params={{ symbol: x.symbol.toLowerCase() }}
                  className={cx(
                    'bd bg-panel hv-border w-[78%] shrink-0 snap-start p-4 text-left transition-colors sm:w-auto',
                    i === 0 && 'hm-glow',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="f-mono text-micro c-subtle">
                        {t('HẠNG')} {String(i + 1).padStart(2, '0')}
                        <RankDelta i={i} keys={keys} sym={x.symbol} show={streaming} />
                      </div>
                      <div className="f-mono mt-1 text-[20px]">{x.symbol}</div>
                      <div className="max-w-[180px] truncate text-[12px] c-subtle">{x.name}</div>
                    </div>
                    <ScrLimitBadge ceil5={x.ceil5} floor5={x.floor5} />
                  </div>
                  <div
                    className="num mt-3 text-[34px] leading-none"
                    style={{ color: toneColor(r ?? 0) }}
                  >
                    {fmtR(r)}
                  </div>
                  <div className="f-mono mt-1 text-micro c-subtle">{label.toUpperCase()}</div>
                  <div className="mt-3 flex items-end justify-between gap-2">
                    <div className="text-[12px] leading-relaxed c-muted">
                      <div>
                        {t('Giá')} <ScrPrice row={x} />
                      </div>
                      <div>
                        {t('KL')}{' '}
                        <span className="num">
                          {x.volX == null ? '—' : `${x.volX.toFixed(2)}×`}
                        </span>
                        {result.intraday && (
                          <TempTag title="Tạm: khối lượng mới tích luỹ đến lúc này" />
                        )}{' '}
                        · <span className="num">{fmtInt(x.value20)}</span> {t('tỷ')}
                      </div>
                    </div>
                    <Spark
                      data={spark}
                      w={110}
                      h={36}
                      color={toneColor(spark[spark.length - 1] - spark[0])}
                    />
                  </div>
                </Link>
              )
            })}
          </div>
          <PerfBoard
            result={result}
            rows={shown}
            freshKeys={keys}
            period={period}
            sector={qf.sector}
            streaming={streaming}
            onSector={toggleSector}
          />
          <Panel
            className="mt-3"
            title={
              t('Xoay vòng theo mã (RRG tuần, so với VN-Index)') +
              (rrg.asOf ? ` · ${t('tuần đến')} ${rrg.asOf.slice(8)}/${rrg.asOf.slice(5, 7)}` : '')
            }
          >
            {rrg.failed || !rrg.points.length ? (
              <p className="text-[13px] c-subtle">
                {t(rrg.failed ? 'Chưa tải được biểu đồ RRG' : 'Chưa có dữ liệu RRG cho các mã này')}
              </p>
            ) : (
              <RRGChart
                sectors={rrg.points}
                tail={12}
                label={t('Biểu đồ xoay vòng cổ phiếu (RRG)')}
              />
            )}
          </Panel>
        </div>
      )}
      <Disclaimer className="mt-3" />
    </>
  )
}
