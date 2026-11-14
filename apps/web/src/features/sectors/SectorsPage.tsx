/**
 * Sóng ngành (prototype `SectorWaves`): RRG with tails + replay, sector detail,
 * leaders (StockTable compact) and the weekly ranking.
 * Tier rules (09 §6): the Gateway caps the ICB level (`level`/`maxLevel`) and trims each
 * tail to the tier (Free none, Pro 4, Max 12). Selected sector lives in `?sector=`, the
 * ICB level in `?level=` (a new level reloads from the Gateway).
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { ArrowRight, Lock, Play, RefreshCw } from 'lucide-react'
import { PHASES, PHASE_ORDER, TIERS } from '../../lib/domain'
import { fmtIdx, fmtSigned, mix, scoreColor, toneColor } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useI18n } from '../../lib/i18n'
import { prefersReducedMotion } from '../../lib/theme'
import type { SectorWavesScreen, View } from '../../lib/market/types'
import { RRGChart } from '../../components/charts/RRGChart'
import {
  Disclaimer,
  EmptyState,
  ErrorState,
  Freshness,
  PageTitle,
  Panel,
  Pct,
  PhasePill,
  ScoreBar,
  Segmented,
  Skeleton,
  SkeletonBlock,
  Spark,
  type SegOption,
} from '../../components/ui'
import { StockTable } from '../analysis/StockTable'

export interface SectorsSearch {
  sector?: string
  level?: 1 | 2 | 3
}
export const sectorsSearch = (s: Record<string, unknown>): SectorsSearch => {
  const level = Number(s.level)
  return {
    ...(typeof s.sector === 'string' && s.sector.length <= 40 && { sector: s.sector }),
    ...((level === 1 || level === 2 || level === 3) && { level }),
  }
}

type Level = 1 | 2 | 3
const TAIL_OPTIONS = [0, 4, 12]
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

export function SectorsPage({
  view,
  search,
}: {
  view: View<SectorWavesScreen>
  search: SectorsSearch
}) {
  const { tier, upgrade } = useHm()
  const { t: tr } = useI18n()
  const navigate = useNavigate()
  const router = useRouter()
  const { sectors, stocks } = view.data
  // Only the sectors block fails the page; other entries (e.g. stocks) degrade their own panel.
  const failed = view.meta.missing.includes('sectors')
  const sel = sectors.find((x) => x.id === search.sector)?.id ?? sectors[0]?.id ?? null
  const select = (id: string) =>
    void navigate({
      to: '/dashboard/sectors',
      search: { sector: id, ...(search.level && { level: search.level }) },
      replace: true,
      resetScroll: false,
    })

  const allowed = TIERS[tier].tails
  const ceiling = view.data.maxLevel
  const level: Level = view.data.level
  const setLevel = (l: Level) =>
    void navigate({ to: '/dashboard/sectors', search: { level: l }, resetScroll: false })
  const [tail, setTail] = useState(allowed[allowed.length - 1])
  const [anim, setAnim] = useState<number | null>(null)
  const raf = useRef(0)
  useEffect(() => {
    setTail(allowed[allowed.length - 1])
  }, [tier]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  const replay = () => {
    if (prefersReducedMotion()) return
    cancelAnimationFrame(raf.current)
    const start = performance.now()
    const dur = 3600
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / dur)
      const e = 1 - Math.pow(1 - p, 2)
      setAnim(12 * (1 - e))
      if (p < 1) raf.current = requestAnimationFrame(step)
      else setAnim(null)
    }
    raf.current = requestAnimationFrame(step)
  }

  const tailOpts: SegOption<number>[] = TAIL_OPTIONS.map((t) => ({
    v: t,
    l: t === 0 ? tr('Không') : `${t} ${tr('tuần')}`,
    locked: !allowed.includes(t),
    lockNote: tr(t === 4 ? 'Gói Pro' : 'Gói Max'),
  }))
  const levelOpts: SegOption<Level>[] = ([1, 2, 3] as Level[]).map((l) => ({
    v: l,
    l: `${tr('Cấp')} ${l}`,
    locked: l > ceiling,
    lockNote: tr(l === 2 ? 'Gói Pro' : 'Gói Max'),
  }))

  const s = sectors.find((x) => x.id === sel) ?? null
  const leaders = s
    ? stocks
        .filter((x) => x.sectorId === s.id)
        .sort((a, b) => b.convergence - a.convergence)
        .slice(0, 5)
    : []
  const ranked = [...sectors].sort((a, b) => b.score - a.score)
  const maxShare = Math.max(1, ...sectors.map((x) => x.share))

  return (
    <>
      <PageTitle
        eyebrow={tr('Sóng ngành')}
        title={tr('Thấy con sóng trước đám đông.')}
        desc={tr(
          'Mỗi ngành di chuyển theo chiều kim đồng hồ qua 4 pha: Khởi sóng → Sóng mạnh → Cuối sóng → Ngoài sóng. Ưu tiên ngành vừa sang Khởi sóng hoặc đang ở Sóng mạnh; đứng ngoài ngành đang trượt xuống góc dưới trái.',
        )}
        right={<Freshness closedAt={ddmm(view.meta.asOf)} />}
      />
      {!sectors.length && !failed ? (
        <Panel>
          <EmptyState
            title={tr('Chưa có dữ liệu sóng ngành')}
            desc={tr(
              'Điểm sóng ngành được tính sau phiên. Quay lại sau 15:30 để xem bản cập nhật.',
            )}
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-12 gap-3">
          <Panel
            glow
            className="col-span-12 xl:col-span-8"
            eyebrow={tr('01 / RELATIVE ROTATION GRAPH · TUẦN')}
            title={tr('Bản đồ xoay vòng {n} ngành so với VNINDEX').replace(
              '{n}',
              String(sectors.length),
            )}
            right={
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                onClick={replay}
                disabled={anim != null || failed}
                aria-label={tr('Phát lại chuyển động 12 tuần')}
              >
                {anim != null ? (
                  <RefreshCw size={12} className="animate-spin" />
                ) : (
                  <Play size={12} />
                )}{' '}
                {tr('Phát lại')}
              </button>
            }
          >
            <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3">
              <div className="flex items-center gap-2">
                <span className="f-mono text-micro tracking-[0.08em] c-subtle">ICB</span>
                <Segmented
                  size="sm"
                  label={tr('Cấp ngành ICB')}
                  value={level}
                  onChange={setLevel}
                  options={levelOpts}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="f-mono text-micro tracking-[0.08em] c-subtle">{tr('ĐUÔI')}</span>
                <Segmented
                  size="sm"
                  label={tr('Độ dài đuôi')}
                  value={tail}
                  onChange={setTail}
                  options={tailOpts}
                />
              </div>
              <span className="num text-micro c-gold" aria-live="polite">
                {anim != null ? `${tr('Tuần')} −${Math.ceil(anim)}` : ''}
              </span>
            </div>
            {failed ? (
              <ErrorState
                text={tr('Chưa tải được dữ liệu sóng ngành')}
                onRetry={() => void router.invalidate()}
                lines={6}
              />
            ) : (
              <RRGChart
                sectors={sectors}
                tail={tail}
                selected={sel}
                onSelect={select}
                anim={anim}
              />
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12px] c-muted">
                {tier === 'free' ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <Lock size={11} className="c-lime" aria-hidden />{' '}
                    {tr('Đuôi 4 tuần cho thấy hướng xoay của từng ngành, có trong gói Pro.')}{' '}
                    <button
                      type="button"
                      className="c-lime hover:underline"
                      onClick={() => upgrade('pro')}
                    >
                      {tr('Nâng cấp')}
                    </button>
                  </span>
                ) : tier === 'pro' ? (
                  tr('Đuôi 12 tuần và ICB cấp 3 có ở gói Max.')
                ) : (
                  tr('Đuôi mờ dần theo thời gian; điểm vuông đậm là tuần hiện tại.')
                )}
              </p>
              <Disclaimer />
            </div>
          </Panel>

          <Panel
            className="col-span-12 xl:col-span-4"
            eyebrow={tr('02 / CHI TIẾT NGÀNH')}
            title={s ? tr(s.name) : tr('Chọn một ngành')}
            right={s ? <PhasePill p={s.phase} /> : undefined}
          >
            {!s ? (
              <SkeletonBlock lines={6} />
            ) : (
              <>
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <div className="f-mono text-micro c-subtle">{tr('CHỈ SỐ NGÀNH')}</div>
                    <div className="num mt-1 text-[26px] leading-none">{fmtIdx(s.index)}</div>
                    <Pct v={s.indexChange} className="text-[12px]" />
                  </div>
                  <Spark
                    data={s.spark}
                    color={s.indexChange >= 0 ? 'var(--lime)' : 'var(--coral)'}
                    w={130}
                    h={44}
                  />
                </div>
                <div
                  className="bd mt-4 grid grid-cols-3 gap-px"
                  style={{ background: 'var(--line)' }}
                >
                  {(
                    [
                      ['Điểm', String(s.score), scoreColor(s.score)],
                      ['Δ tuần', fmtSigned(s.delta), toneColor(s.delta)],
                      ['GTGD', s.share.toFixed(1) + '%', 'var(--foreground)'],
                    ] as const
                  ).map(([k, v, c]) => (
                    <div key={k} className="bg-panel p-2.5">
                      <div className="f-mono text-micro uppercase c-subtle">{tr(k)}</div>
                      <div className="num mt-0.5 text-[16px]" style={{ color: c }}>
                        {v}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-5">
                  <div className="flex items-center justify-between">
                    <span className="f-mono text-micro tracking-[0.08em] c-subtle">
                      {tr('LỊCH SỬ PHA {n} TUẦN').replace('{n}', String(s.history.length - 1))}
                    </span>
                    <span className="f-mono text-micro c-subtle">{tr('cũ → mới')}</span>
                  </div>
                  <div
                    className="mt-2 grid gap-[2px]"
                    style={{ gridTemplateColumns: `repeat(${s.history.length},minmax(0,1fr))` }}
                    role="img"
                    aria-label={`${tr('Lịch sử pha:')} ${s.history.map((h) => tr(PHASES[h].label)).join(', ')}`}
                  >
                    {s.history.map((h, i) => {
                      const last = i === s.history.length - 1
                      return (
                        <span
                          key={i}
                          title={`${last ? tr('Tuần này') : `${tr('Tuần')} −${s.history.length - 1 - i}`}: ${tr(PHASES[h].label)}`}
                          className="f-mono flex h-7 items-center justify-center text-micro"
                          style={{
                            background: mix(PHASES[h].color, last ? 90 : 55),
                            color: 'var(--on-fill)',
                          }}
                        >
                          {PHASES[h].abbr}
                        </span>
                      )
                    })}
                  </div>
                  <div className="f-mono mt-2 flex flex-wrap gap-x-3 text-micro c-subtle">
                    {PHASE_ORDER.map((k) => (
                      <span key={k}>
                        {PHASES[k].abbr} = {tr(PHASES[k].label)}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-5">
                  <div className="f-mono mb-1 text-micro tracking-[0.08em] c-subtle">
                    {tr('CỔ PHIẾU DẪN DẮT')}
                  </div>
                  <StockTable
                    rows={leaders}
                    compact
                    caption={`${tr('Cổ phiếu dẫn dắt ngành')} ${tr(s.name)}`}
                    empty={
                      <p className="py-4 text-[13px] c-muted">
                        {tr('Chưa có mã nào của ngành này trong dữ liệu phân tích.')}
                      </p>
                    }
                  />
                </div>
                <Link
                  to="/dashboard/analysis"
                  search={{ sector: s.id }}
                  className={cn(buttonVariants({ variant: 'outline' }), 'mt-4 w-full')}
                >
                  {tr('Lọc ngành này trong Bàn phân tích')} <ArrowRight size={13} />
                </Link>
              </>
            )}
          </Panel>

          <Panel
            className="col-span-12"
            eyebrow={tr('03 / XẾP HẠNG NGÀNH')}
            title={tr('Điểm sóng ngành tuần này')}
            noPad
            right={
              <span className="f-mono text-micro c-subtle">
                {tr('Cập nhật')} {ddmm(view.meta.asOf)}
              </span>
            }
          >
            {failed ? (
              <div className="p-4 md:p-5">
                <ErrorState
                  text={tr('Chưa tải được bảng xếp hạng ngành')}
                  onRetry={() => void router.invalidate()}
                />
              </div>
            ) : (
              <div className="scroll-thin overflow-x-auto">
                <table className="tbl">
                  <caption className="sr-only">{tr('Xếp hạng điểm sóng ngành tuần này')}</caption>
                  <thead>
                    <tr>
                      <th className="r w-10">#</th>
                      <th>{tr('Ngành')}</th>
                      <th>{tr('Pha')}</th>
                      <th>{tr('Điểm')}</th>
                      <th className="r">{tr('Δ tuần')}</th>
                      <th className="r">{tr('Tỷ trọng GTGD')}</th>
                      <th className="r">RS-Ratio</th>
                      <th className="r">RS-Mom</th>
                      <th className="r">{tr('Chỉ số ngành')}</th>
                      <th>
                        {s ? s.history.length - 1 : 12} {tr('tuần')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.map((x, i) => {
                      const on = sel === x.id
                      return (
                        <tr
                          key={x.id}
                          className="row-h cursor-pointer"
                          onClick={() => select(x.id)}
                          tabIndex={0}
                          onKeyDown={(e) => e.key === 'Enter' && select(x.id)}
                          aria-current={on ? 'true' : undefined}
                          aria-label={`${tr(x.name)}, ${tr('hạng')} ${i + 1}`}
                          style={on ? { background: 'var(--sidebar-accent)' } : undefined}
                        >
                          <td className="r num c-subtle">{i + 1}</td>
                          <td className={on ? 'c-lime' : ''}>{tr(x.name)}</td>
                          <td>
                            <PhasePill p={x.phase} size="sm" />
                          </td>
                          <td>
                            <ScoreBar
                              value={x.score}
                              size="sm"
                              label={`${tr('Điểm')} ${tr(x.name)}`}
                            />
                          </td>
                          <td className="r num" style={{ color: toneColor(x.delta) }}>
                            {fmtSigned(x.delta)}
                          </td>
                          <td className="r">
                            <span className="inline-flex items-center justify-end gap-2">
                              <span
                                className="bg-panel2 relative hidden h-[6px] w-16 sm:inline-block"
                                aria-hidden
                              >
                                <span
                                  className="absolute inset-y-0 left-0"
                                  style={{
                                    width: `${(x.share / maxShare) * 100}%`,
                                    background: 'var(--sky)',
                                    opacity: 0.7,
                                  }}
                                />
                              </span>
                              <span className="num">{x.share.toFixed(1)}%</span>
                            </span>
                          </td>
                          <td className="r num">{x.rs.toFixed(1)}</td>
                          <td className="r num">{x.mom.toFixed(1)}</td>
                          <td className="r">
                            <Pct v={x.indexChange} />
                          </td>
                          <td>
                            <span
                              className="inline-flex gap-[1px]"
                              role="img"
                              aria-label={`${tr('Lịch sử:')} ${x.history.map((h) => tr(PHASES[h].label)).join(', ')}`}
                            >
                              {x.history.map((h, k) => (
                                <span
                                  key={k}
                                  className="h-[14px] w-[7px]"
                                  style={{
                                    background: PHASES[h].color,
                                    opacity: 0.35 + (k / Math.max(1, x.history.length - 1)) * 0.6,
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
          </Panel>
        </div>
      )}
    </>
  )
}

/** Route `pendingComponent`. */
export function SectorsPending() {
  return (
    <>
      <div className="mb-8">
        <Skeleton h={10} w={140} />
        <Skeleton h={44} w="min(520px, 90%)" className="mt-4" />
      </div>
      <div className="grid grid-cols-12 gap-3">
        <div className="hm-panel col-span-12 p-5 xl:col-span-8">
          <Skeleton h={420} />
        </div>
        <div className="hm-panel col-span-12 p-5 xl:col-span-4">
          <SkeletonBlock lines={8} />
        </div>
      </div>
    </>
  )
}
