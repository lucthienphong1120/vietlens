/**
 * Bàn phân tích (prototype `AnalysisDesk`) and Radar mua sớm (same layout, `mode="radar"`).
 * Filters + page live in URL search params (09 §1), parsed by `deskSearch` in the route's
 * `validateSearch`; the loader (getDesk → Gateway /internal/v1/desk|radar) re-runs via
 * `loaderDeps` and returns one filtered, sorted, tier-shaped page of the whole universe.
 *
 * Tier rules (01 §4.2, 09 §6), applied on the server:
 *  - Free · desk: VN30 in full + 5 other symbols per day (counted in app.usage_counters
 *    when a stock page is opened); the rest are teaser rows while views remain, then a
 *    Locked row.
 *  - Free · radar: top 10 (entitlements radar.limit), the rest Locked.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { ChevronDown, ChevronLeft, ChevronRight, Lock, Save, Search, X } from 'lucide-react'
import { z } from 'zod'
import { ANALYSTS, STAGES, TIERS, VERDICTS, VERDICT_ORDER, type VerdictKey } from '../../lib/domain'
import { fmtInt } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { getDesk } from '../../lib/market/api'
import type { DeskData, DeskMode } from '../../lib/market/analysis.server'
import type { DeskQuery } from '../../lib/market/types'
import {
  Disclaimer,
  EmptyState,
  ErrorState,
  Field,
  Freshness,
  PageTitle,
  Panel,
  Skeleton,
  SkeletonBlock,
  sectionLabel,
  Input,
  Select,
} from '../../components/ui'
import { StockTable } from './StockTable'
import { viewClosedAt } from '../stocks/stock-view'
import { RadarOverview } from './RadarScatter'
import { useT } from '../../lib/i18n'

/* ------------------------------------------------------------ URL state */
const SORTS = ['conv', 'early', 'change', 'symbol', 'pivot', 'volume', 'rs'] as const
const str = (max: number) =>
  z
    .preprocess(
      (v) => (typeof v === 'number' ? String(v) : v),
      z.string().trim().max(max).optional(),
    )
    .catch(undefined)
const int = (min: number, max: number) =>
  z
    .preprocess(
      (v) => (typeof v === 'string' && v !== '' ? Number(v) : v),
      z.number().int().min(min).max(max).optional(),
    )
    .catch(undefined)
export const deskSearchSchema = z.object({
  q: str(60),
  sector: str(60),
  stage: str(40),
  verdict: z.enum(['early', 'entry', 'pullback', 'watch', 'out']).optional().catch(undefined),
  minEarly: int(0, 100),
  sort: z.enum(SORTS).optional().catch(undefined),
  page: int(1, 10000),
})
export type DeskSearch = z.infer<typeof deskSearchSchema>
/** `validateSearch` for /dashboard/analysis and /dashboard/radar. Empty values are dropped. */
export function deskSearch(search: Record<string, unknown>): DeskSearch {
  const parsed = deskSearchSchema.parse(search)
  return Object.fromEntries(
    Object.entries(parsed).filter(([, v]) => v !== undefined && v !== ''),
  ) as DeskSearch
}
/** `loaderDeps`: the whole query including the page (paging runs on the server). */
export const deskDeps = ({ search }: { search: DeskSearch }): DeskQuery & { page?: number } =>
  search

export type { DeskData, DeskMode }
export const loadDesk = (mode: DeskMode, q: DeskQuery & { page?: number }) =>
  getDesk({ data: { mode, ...q, verdict: q.verdict as DeskSearch['verdict'] } })

/* ------------------------------------------------------------- config */
const DEFAULTS: Record<DeskMode, { minEarly: number; sort: NonNullable<DeskSearch['sort']> }> = {
  desk: { minEarly: 0, sort: 'conv' },
  radar: { minEarly: 65, sort: 'early' },
}
const SORT_LABEL: Record<(typeof SORTS)[number], string> = {
  conv: 'Hội tụ cao → thấp',
  early: 'Early cao → thấp',
  change: 'Tăng mạnh nhất',
  symbol: 'Mã A → Z',
  pivot: 'Gần pivot nhất',
  volume: 'Khối lượng đột biến',
  rs: 'RS cao nhất',
}
const SORTS_BY_MODE: Record<DeskMode, (typeof SORTS)[number][]> = {
  desk: ['conv', 'early', 'change', 'symbol'],
  radar: ['early', 'pivot', 'volume', 'rs', 'conv', 'change', 'symbol'],
}
const COPY: Record<DeskMode, { eyebrow: string; title: string; desc: string }> = {
  desk: {
    eyebrow: 'Bàn phân tích',
    title: 'Sáu góc nhìn, một kết luận.',
    desc: 'Mỗi mã được sáu nhà phân tích độc lập chấm điểm 0–100. Trưởng phân tích tổng hợp thành điểm hội tụ và một kết luận duy nhất, để bạn biết nên làm gì và vì sao.',
  },
  radar: {
    eyebrow: 'Radar mua sớm',
    title: 'Gần pivot, chưa ai để ý.',
    desc: 'Quét {n} mã theo khoảng cách tới pivot, khối lượng tương đối, RS và pha ngành. Mặc định chỉ giữ mã có điểm Early từ 65.',
  },
}

function pageList(cur: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const out: (number | '…')[] = [1]
  const a = Math.max(2, cur - 1)
  const b = Math.min(total - 1, cur + 1)
  if (a > 2) out.push('…')
  for (let p = a; p <= b; p++) out.push(p)
  if (b < total - 1) out.push('…')
  out.push(total)
  return out
}

/* ---------------------------------------------------------------- page */
export function AnalysisPage({
  mode = 'desk',
  data,
  search,
}: {
  mode?: DeskMode
  data: DeskData
  search: DeskSearch
}) {
  const t = useT()
  const { tier } = useHm()
  const router = useRouter()
  const navigate = useNavigate()
  const quota = data.quota
  const def = DEFAULTS[mode]
  const copy = COPY[mode]
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const [q, setQ] = useState(search.q ?? '')

  const go = (next: DeskSearch) =>
    void navigate({
      to: mode === 'radar' ? '/dashboard/radar' : '/dashboard/analysis',
      search: deskSearch(next as Record<string, unknown>),
      replace: true,
      resetScroll: false,
    })
  const set = <K extends keyof DeskSearch>(k: K, v: DeskSearch[K]) => {
    const isDefault =
      v === '' ||
      v == null ||
      (k === 'minEarly' && v === def.minEarly) ||
      (k === 'sort' && v === def.sort)
    go({ ...search, [k]: isDefault ? undefined : v, page: undefined })
  }
  const reset = () => {
    setQ('')
    go({})
  }

  // text search: local state, URL updated after a short pause. Only adopt URL
  // changes we did not push ourselves (chip removal, back/forward).
  const pushed = useRef(search.q ?? '')
  useEffect(() => {
    if ((search.q ?? '') === pushed.current) return
    pushed.current = search.q ?? ''
    setQ(search.q ?? '')
  }, [search.q])
  useEffect(() => {
    if (q.trim() === (search.q ?? '')) return
    const t = setTimeout(() => {
      pushed.current = q.trim()
      set('q', q.trim() || undefined)
    }, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const minEarly = search.minEarly ?? def.minEarly
  const sort = search.sort ?? def.sort
  const pageData = data.view.data
  // A db (Gateway) view carries its own freshness and closing date.
  const closedAt = viewClosedAt(data.view.meta)
  const fresh = closedAt ? data.view.meta.freshness : undefined
  const rows = pageData.items
  const failed = data.view.meta.missing.length > 0
  const sectorName = (id: string) =>
    t(pageData.sectors.find((s) => s.id === id || s.name === id)?.name ?? id)

  // The server already shaped the page for the tier: full rows → teaser rows → lock row.
  const benefit =
    mode === 'radar' && pageData.lockedRest > 0
      ? t('Còn {n} mã khớp radar. Gói Pro mở toàn bộ radar, quét lại mỗi 15 phút.').replace(
          '{n}',
          fmtInt(pageData.lockedRest),
        )
      : undefined
  const pages = pageData.pages
  const page = pageData.page
  const fullSlice = rows
  const teaserSlice = pageData.teaser
  const lockedHere = page === pages ? pageData.lockedRest : 0
  const start = (page - 1) * pageData.pageSize
  const shown = rows.length + teaserSlice.length

  const chips: { k: keyof DeskSearch; l: string }[] = []
  if (search.q) chips.push({ k: 'q', l: `“${search.q}”` })
  if (search.sector) chips.push({ k: 'sector', l: sectorName(search.sector) })
  if (search.stage) chips.push({ k: 'stage', l: search.stage })
  if (search.verdict) chips.push({ k: 'verdict', l: t(VERDICTS[search.verdict].label) })
  if (search.minEarly != null && search.minEarly !== def.minEarly)
    chips.push({ k: 'minEarly', l: `Early ≥ ${search.minEarly}` })
  if (search.sort && search.sort !== def.sort)
    chips.push({ k: 'sort', l: t(SORT_LABEL[search.sort]) })

  const universe = fmtInt(pageData.universe)
  const totalShown =
    mode === 'radar'
      ? t(TIERS[tier].radar)
      : quota
        ? `VN30 + ${quota.limit} ${t('mã/ngày')}`
        : `${universe} ${t('mã')}`
  const saveFilters = () => {
    // TODO(F-41): persist saved filters in the workspace (screener + alerts consume them).
    try {
      localStorage.setItem(`hm-saved-filters:${mode}`, JSON.stringify(search))
    } catch {
      /* storage unavailable */
    }
    setSaved(true)
    setTimeout(() => setSaved(false), 1800)
  }

  return (
    <>
      <PageTitle
        eyebrow={copy.eyebrow}
        title={t(copy.title)}
        desc={t(copy.desc).replace('{n}', universe)}
        right={
          <>
            <Freshness state={fresh} closedAt={closedAt} />
            <span className="f-mono text-micro c-subtle">· {totalShown}</span>
          </>
        }
      />

      {mode === 'desk' && (
        <section className="hm-panel mb-3">
          <button
            type="button"
            className="flex h-12 w-full items-center justify-between px-4 text-left md:px-5"
            aria-expanded={open}
            aria-controls="desk-roles"
            onClick={() => setOpen((o) => !o)}
          >
            <span className="flex items-center gap-3">
              <span className="eyebrow">{sectionLabel('01 / CÁCH CHẤM ĐIỂM', t)}</span>
              <span className="text-[14px]">{t('Bảy vai trò phân tích')}</span>
            </span>
            <ChevronDown
              size={15}
              className="c-muted transition-transform"
              style={{ transform: open ? 'rotate(180deg)' : 'none' }}
            />
          </button>
          {open && (
            <div
              id="desk-roles"
              className="view-in grid gap-px px-4 pb-5 sm:grid-cols-2 md:px-5 xl:grid-cols-4"
            >
              {ANALYSTS.map((a, i) => (
                <div key={a.key} className="bd -ml-px -mt-px p-3">
                  <div className="f-mono text-micro c-subtle">{String(i + 1).padStart(2, '0')}</div>
                  <div className="mt-1 text-[14px]">{t(a.role)}</div>
                  <p className="mt-1 text-[12px] leading-relaxed c-muted">{t(a.desc)}</p>
                </div>
              ))}
              <div
                className="bd -ml-px -mt-px p-3"
                style={{
                  borderColor: 'rgba(var(--lime-rgb),.3)',
                  background: 'var(--sidebar-accent)',
                }}
              >
                <div className="f-mono text-micro c-lime">07 · LEAD</div>
                <div className="mt-1 text-[14px]">Investment Intelligence Lead</div>
                <p className="mt-1 text-[12px] leading-relaxed c-muted">
                  {t(
                    'Cân trọng số sáu góc nhìn, chỉ ra bất đồng và đưa ra một kết luận: Mua sớm, Chờ điểm mua, Chờ nhịp chỉnh, Quan sát hoặc Đứng ngoài.',
                  )}
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {mode === 'radar' && !failed && rows.length > 0 && <RadarOverview rows={rows} />}

      <Panel noPad>
        <div className="bd-b p-4 md:p-5">
          <div className="grid grid-cols-2 items-end gap-2 md:grid-cols-3 xl:grid-cols-[1.4fr_1fr_1fr_1fr_1.1fr_1fr_auto] xl:gap-3">
            <Field label={t('Tìm mã / tên')}>
              <SearchInput value={q} onChange={setQ} />
            </Field>
            <Field label={t('Ngành')}>
              <Select value={search.sector ?? ''} onChange={(e) => set('sector', e.target.value)}>
                <option value="">{t('Tất cả ngành')}</option>
                {pageData.sectors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {t(s.name)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('Giai đoạn')}>
              <Select value={search.stage ?? ''} onChange={(e) => set('stage', e.target.value)}>
                <option value="">{t('Tất cả')}</option>
                {STAGES.map((s) => (
                  <option key={s} value={s}>
                    {t(s)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('Kết luận')}>
              <Select
                value={search.verdict ?? ''}
                onChange={(e) =>
                  set('verdict', (e.target.value || undefined) as VerdictKey | undefined)
                }
              >
                <option value="">{t('Tất cả')}</option>
                {VERDICT_ORDER.map((k) => (
                  <option key={k} value={k}>
                    {t(VERDICTS[k].label)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={`${t('Early tối thiểu')} · ${minEarly}`}>
              <RangeInput value={minEarly} onCommit={(v) => set('minEarly', v)} />
            </Field>
            <Field label={t('Sắp xếp')}>
              <Select
                value={sort}
                onChange={(e) => set('sort', e.target.value as DeskSearch['sort'])}
              >
                {SORTS_BY_MODE[mode].map((k) => (
                  <option key={k} value={k}>
                    {t(SORT_LABEL[k])}
                  </option>
                ))}
              </Select>
            </Field>
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline' }), 'col-span-2 md:col-span-1')}
              disabled={tier === 'free'}
              title={tier === 'free' ? t('Lưu bộ lọc có trong gói Pro') : undefined}
              onClick={saveFilters}
            >
              {tier === 'free' ? <Lock size={12} aria-hidden /> : <Save size={13} aria-hidden />}{' '}
              {saved ? t('Đã lưu') : t('Lưu bộ lọc')}
            </button>
          </div>
          {chips.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {chips.map((c) => (
                <span
                  key={c.k}
                  className="bd f-mono inline-flex h-7 items-center gap-1.5 pl-2 pr-1 text-micro c-lime"
                  style={{
                    borderColor: 'rgba(var(--lime-rgb),.35)',
                    background: 'rgba(var(--lime-rgb),.06)',
                  }}
                >
                  {c.l}
                  <button
                    type="button"
                    aria-label={`${t('Bỏ lọc')} ${c.l}`}
                    onClick={() => {
                      if (c.k === 'q') setQ('')
                      go({ ...search, [c.k]: undefined, page: undefined })
                    }}
                    className="hv-limebg p-0.5"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              <button
                type="button"
                className="f-mono hv-lime ml-1 text-micro c-muted"
                onClick={reset}
              >
                {t('Xóa tất cả')}
              </button>
            </div>
          )}
          {quota && mode === 'desk' && (
            <p
              className="mt-3 flex flex-wrap items-center gap-x-2 text-[12px] c-muted"
              aria-live="polite"
            >
              <Lock size={11} className="c-lime" aria-hidden />
              <span>
                {t('Gói Free xem đầy đủ VN30 và {n} mã ngoài VN30 mỗi ngày:').replace(
                  '{n}',
                  String(quota.limit),
                )}{' '}
                <span className="num c-fg">
                  {t('còn {n} lượt xem hôm nay').replace('{n}', String(quota.remaining))}
                </span>
                .
              </span>
            </p>
          )}
        </div>

        {failed ? (
          <div className="p-4 md:p-5">
            <ErrorState
              text={t('Chưa tải được danh sách mã')}
              onRetry={() => void router.invalidate()}
            />
          </div>
        ) : (
          <StockTable
            rows={fullSlice}
            teaser={teaserSlice}
            teaserNote={t('Mở phân tích · còn {n} lượt hôm nay').replace(
              '{n}',
              String(quota?.remaining ?? 0),
            )}
            lockedRest={lockedHere}
            lockedBenefit={benefit}
            total={pageData.universe}
            radar={mode === 'radar'}
            source={data.view.meta.source}
            maxH={640}
            caption={mode === 'radar' ? t('Radar mua sớm') : t('Bàn phân tích')}
            empty={
              <EmptyState
                title={t('Không có mã nào khớp bộ lọc')}
                desc={t(
                  'Thử nới điểm Early tối thiểu hoặc bỏ bớt điều kiện. Thị trường không phải lúc nào cũng có cơ hội, khi đó đứng ngoài là hợp lý.',
                )}
                action={
                  <button
                    type="button"
                    className={cn(buttonVariants({ variant: 'outline' }))}
                    onClick={reset}
                  >
                    {t('Xóa bộ lọc')}
                  </button>
                }
              />
            }
          />
        )}

        <div className="bd-t flex min-h-12 flex-wrap items-center justify-between gap-3 px-4 py-2 md:px-5">
          <span className="num text-[12px] c-muted">
            {shown ? `${start + 1}–${start + shown}` : '0'} / {fmtInt(pageData.total)} {t('mã')}
          </span>
          {pages > 1 && (
            <nav className="flex items-center gap-1" aria-label={t('Phân trang')}>
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                disabled={page <= 1}
                aria-label={t('Trang trước')}
                onClick={() => go({ ...search, page: page - 1 > 1 ? page - 1 : undefined })}
              >
                <ChevronLeft size={14} />
              </button>
              {pageList(page, pages).map((p, i) =>
                p === '…' ? (
                  <span key={'e' + i} className="px-1 c-subtle">
                    …
                  </span>
                ) : (
                  <button
                    type="button"
                    key={p}
                    className={cn(
                      buttonVariants({ variant: p === page ? 'outline' : 'ghost', size: 'sm' }),
                      '!px-2.5',
                      p === page && 'c-lime',
                    )}
                    aria-current={p === page ? 'page' : undefined}
                    onClick={() => go({ ...search, page: p > 1 ? p : undefined })}
                  >
                    {p}
                  </button>
                ),
              )}
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                disabled={page >= pages}
                aria-label={t('Trang sau')}
                onClick={() => go({ ...search, page: page + 1 })}
              >
                <ChevronRight size={14} />
              </button>
            </nav>
          )}
          <Disclaimer />
        </div>
      </Panel>
    </>
  )
}

function SearchInput({
  value,
  onChange,
  id,
}: {
  value: string
  onChange: (v: string) => void
  id?: string
}) {
  const t = useT()
  return (
    <div className="relative">
      <Search
        size={13}
        className="absolute left-2.5 top-1/2 -translate-y-1/2 c-subtle"
        aria-hidden
      />
      <Input
        id={id}
        className="!pl-8"
        placeholder={t('SSI, hoa sen…')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

/** Range slider: moves locally, writes the URL on release (keyboard commits each step). */
function RangeInput({
  value,
  onCommit,
  id,
}: {
  value: number
  onCommit: (v: number) => void
  id?: string
}) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  useEffect(() => {
    if (v === value) return
    const t = setTimeout(() => onCommit(v), 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v])
  return (
    <div className="flex h-[34px] items-center">
      <input
        id={id}
        type="range"
        min="0"
        max="90"
        step="5"
        value={v}
        onChange={(e) => setV(+e.target.value)}
        className="w-full"
      />
    </div>
  )
}

/** Route `pendingComponent`: keeps the page frame while the loader runs. */
export function AnalysisPending() {
  return (
    <>
      <div className="mb-8">
        <Skeleton h={10} w={140} />
        <Skeleton h={44} w="min(520px, 90%)" className="mt-4" />
        <Skeleton h={12} w="min(640px, 95%)" className="mt-4" />
      </div>
      <div className="hm-panel p-4 md:p-5">
        <SkeletonBlock lines={8} />
      </div>
    </>
  )
}
