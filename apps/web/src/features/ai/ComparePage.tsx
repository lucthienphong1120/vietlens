/**
 * So sánh mã (prototype §7.5.7): up to 4 symbols side by side — snapshot cards, 8-quarter
 * trend (one shared axis; indexed option), AI verdict, ratio table, analyst scores and
 * BCTC (KQKD / CĐKT / LCTT). Selection lives in `?ma=` so a comparison is shareable.
 *
 * Each symbol keeps its colour slot (`--s1…--s4`) while it stays selected: colour follows
 * the entity, never its position. Data: getCompare (Gateway /internal/v1/compare, real
 * financial statements and ratios, sector medians). Tier rules from entitlements.yaml
 * compare.max, enforced by the Gateway: Free locked, Pro 2 symbols, Max 4.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Lock,
  Save,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { ANALYSTS } from '../../lib/domain'
import { cx, fmtInt, fmtP, fmtPct, mix, scoreColor, toneColor } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { message, useApp } from '../../lib/AppProvider'
import { useI18n } from '../../lib/i18n'
import type { SavedComparison } from '../../lib/workspace'
import { getCompare, searchSymbols } from '../../lib/market/api'
import { rowQuote, viewClosedAt } from '../stocks/stock-view'
import {
  isLocked,
  type ComparePage as ComparePageData,
  type Fundamentals,
  type LockedBlock,
  type StockRow,
  type SymbolHit,
  type View,
} from '../../lib/market/types'
import { MultiLineChart, SeriesKey } from '../../components/charts/MultiLineChart'
import {
  ErrorMessage,
  ErrorState,
  Disclaimer,
  EmptyState,
  Flash,
  Freshness,
  Locked,
  PageTitle,
  Panel,
  Pct,
  PhasePill,
  ScoreBar,
  Segmented,
  VerdictPill,
  Input,
} from '../../components/ui'
import { RichText, useAiNav } from './blocks'
import {
  alignQuarters,
  bestOf,
  CMP_METRICS,
  CMP_PRESETS,
  compareInsights,
  fmtCell,
  SERIES,
  statementRows,
  type StatementKind,
} from './compare'

const DEFAULT = ['HPG', 'HSG', 'NKG']
type Pick = { t: string; slot: number }
type Metric = 'rev' | 'profit' | 'margin'

const toPicks = (ts: string[]): Pick[] => ts.slice(0, 4).map((t, i) => ({ t, slot: i }))
const key = (ps: { t: string }[]) => ps.map((p) => p.t).join(',')

/** `?ma=` → symbols for the loader (default group when empty). */
export function compareSymbols(ma: string | undefined) {
  const ts = (ma ?? '')
    .split(',')
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean)
  return [...new Set(ts.length ? ts : DEFAULT)].slice(0, 4)
}
export const loadCompare = (ma: string | undefined) =>
  getCompare({ data: { symbols: compareSymbols(ma) } })

/** Symbol picker suggestions from the server (accent-insensitive), 200 ms after typing stops. */
function useSuggest(q: string) {
  const [hits, setHits] = useState<SymbolHit[]>([])
  useEffect(() => {
    const term = q.trim()
    if (!term) {
      setHits([])
      return
    }
    let live = true
    const h = setTimeout(() => {
      searchSymbols({ data: { q: term, limit: 6 } })
        .then((r) => live && setHits(r))
        .catch(() => live && setHits([]))
    }, 200)
    return () => {
      live = false
      clearTimeout(h)
    }
  }, [q])
  return hits
}

/** Ratio table on the compared symbols' real fundamentals (null → —). */
function CompareMetricTable({
  list,
  fins,
  colors,
}: {
  list: StockRow[]
  fins: Fundamentals[]
  colors: string[]
}) {
  const { t } = useI18n()
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th>{t('Chỉ tiêu')}</th>
            {list.map((s, i) => (
              <th key={s.symbol} className="r">
                <span className="inline-flex items-center justify-end gap-1.5">
                  <span aria-hidden className="h-2.5 w-2.5" style={{ background: colors[i] }} />
                  <span className="c-fg">{s.symbol}</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CMP_METRICS.map((m) => {
            const b = bestOf(m, fins)
            return (
              <tr key={m.k} className="row-h">
                <td>
                  <div className="text-[13px]">{t(m.l)}</div>
                  <div className="f-mono text-micro c-subtle">{t(m.hint)}</div>
                </td>
                {fins.map((f, i) => {
                  const v = f[m.k]
                  return (
                    <td key={i} className="r">
                      <span
                        className={cx('num', b === i ? 'font-medium c-fg' : 'c-muted')}
                        style={m.k.endsWith('G') && v != null ? { color: toneColor(v) } : undefined}
                      >
                        {v == null ? '—' : m.fmt(v)}
                      </span>
                      {b === i && (
                        <span className="f-mono block text-micro tracking-[0.08em] c-lime">
                          ▲ {t('TỐT NHẤT')}
                        </span>
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function ComparePage({
  data,
  symbols,
}: {
  data: View<ComparePageData | LockedBlock>
  symbols: string[]
}) {
  const { tier, live, upgrade } = useHm()
  const { t, lang } = useI18n()
  const nav = useAiNav()
  const navigate = useNavigate()
  const router = useRouter()
  const locked = isLocked(data.data) ? data.data : null
  const page: ComparePageData = isLocked(data.data)
    ? { items: [], limit: 0, unknown: [], medians: {} }
    : data.data
  const failed = data.meta.missing.length > 0
  const bySymbol = useMemo(() => new Map(page.items.map((it) => [it.row.symbol, it])), [page.items])
  const valid = (ts: string[]) => [...new Set(ts)]
  const maxN = Math.max(page.limit, 0)
  const [picks, setPicks] = useState<Pick[]>(() =>
    toPicks(symbols.length ? valid(symbols) : DEFAULT),
  )
  const [q, setQ] = useState('')
  const [sugIdx, setSugIdx] = useState(0)
  const [metric, setMetric] = useState<Metric>('profit')
  const [scale, setScale] = useState<'idx' | 'abs'>('idx')
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [stmt, setStmt] = useState<StatementKind>('is')
  const app = useApp()
  const [saveError, setSaveError] = useState('')
  const pickKey = (ts: string[]) => [...ts].sort().join(',')

  // URL → state when the query changes from outside (e.g. "Mở bảng so sánh" from the chat).
  const urlKey = valid(symbols).join(',')
  const lastWritten = useRef<string | null>(null)
  useEffect(() => {
    if (urlKey === lastWritten.current || urlKey === key(picks)) return
    if (urlKey) setPicks(toPicks(urlKey.split(',')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKey])
  // state → URL (replace, so Back leaves the page instead of undoing picks).
  useEffect(() => {
    const k = key(picks)
    if (k === urlKey) return
    lastWritten.current = k
    void navigate({ to: '/dashboard/compare', search: { ma: k || undefined }, replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picks])

  const shownPicks = picks.slice(0, maxN).filter((p) => bySymbol.has(p.t))
  const items = shownPicks.map((p) => bySymbol.get(p.t)!)
  const list: StockRow[] = items.map((it) => it.row)
  const fins: Fundamentals[] = items.map((it) => it.fin)
  const colors = shownPicks.map((p) => SERIES[p.slot])
  const hidden = Math.max(0, picks.filter((p) => !page.unknown.includes(p.t)).length - maxN)
  const ins = list.length >= 2 ? compareInsights(list, fins, lang) : null
  const medianPE = (sectorId: string) => page.medians[sectorId]?.pe ?? null
  const listSymbols = list.map((s) => s.symbol)
  const savedSets = app.data.comparisons
  const saved = savedSets.some((c) => pickKey(c.symbols) === pickKey(listSymbols))
  const saveSet = async () => {
    const entry: SavedComparison = {
      id: 'c' + Date.now(),
      name: listSymbols.join(' · '),
      symbols: listSymbols,
      createdAt: new Date().toISOString(),
    }
    try {
      await app.save((w) => ({ ...w, comparisons: [entry, ...w.comparisons].slice(0, 20) }))
      setSaveError('')
      app.notify(`${t('Đã lưu bộ so sánh')} ${entry.name}.`)
    } catch (e) {
      setSaveError(message(e))
    }
  }
  const removeSet = async (id: string) => {
    try {
      await app.save((w) => ({ ...w, comparisons: w.comparisons.filter((c) => c.id !== id) }))
      setSaveError('')
    } catch (e) {
      setSaveError(message(e))
    }
  }

  const add = (t: string) => {
    setPicks((ps) => {
      if (ps.length >= 4 || ps.some((p) => p.t === t)) return ps
      const used = ps.map((p) => p.slot)
      return [...ps, { t, slot: [0, 1, 2, 3].find((i) => !used.includes(i)) ?? 0 }]
    })
    setQ('')
    setSugIdx(0)
  }
  const remove = (t: string) => {
    setPicks((ps) => ps.filter((p) => p.t !== t))
  }
  const sug = useSuggest(q).filter((s) => !picks.some((p) => p.t === s.symbol))

  const raw = (f: Fundamentals): (number | null)[] =>
    metric === 'rev'
      ? f.revenue
      : metric === 'profit'
        ? f.profit
        : f.profit.map((v, i) => {
            const r = f.revenue[i]
            return v == null || r == null || !r ? null : (v / r) * 100
          })
  const isMargin = metric === 'margin'
  const useIdx = !isMargin && scale === 'idx'
  // One quarter axis across symbols (they may report different quarters); values are
  // mapped by label. Missing quarters stay gaps in the table; the chart needs numbers,
  // so it draws only symbols with every quarter on the axis (the table shows the rest).
  const aligned = alignQuarters(fins, raw)
  const quarters = aligned.labels
  const series = list.map((s, i) => {
    const vals = aligned.series[i]
    const base = vals.find((v) => v != null && v !== 0) ?? null
    return {
      key: s.symbol,
      label: s.symbol,
      color: colors[i],
      values: useIdx
        ? vals.map((v) => (v == null || base == null ? null : (v / base) * 100))
        : vals,
    }
  })
  const chartSeries = series
    .filter((x) => x.values.length === quarters.length && x.values.every((v) => v != null))
    .map((x) => ({ ...x, values: x.values as number[] }))
  const fmtAxis = isMargin
    ? (v: number) => v.toFixed(0) + '%'
    : useIdx
      ? (v: number) => v.toFixed(0)
      : (v: number) => (Math.abs(v) >= 1000 ? fmtInt(v / 1000) + 'k' : fmtInt(v))
  const fmtTip = isMargin
    ? (v: number) => v.toFixed(1) + '%'
    : useIdx
      ? (v: number) => v.toFixed(1)
      : (v: number) => fmtInt(v) + ' ' + t('tỷ')
  const metricLabel = t({ rev: 'Doanh thu', profit: 'LNST', margin: 'Biên LN ròng' }[metric])
  const symbolsLabel = list.map((s) => s.symbol).join(', ')

  return (
    <>
      <PageTitle
        eyebrow={`16 / ${t('SO SÁNH MÃ')}`}
        title={t('Đặt cạnh nhau, thấy khác biệt.')}
        desc={t(
          'So sánh tối đa 4 mã theo kết quả kinh doanh, chỉ số tài chính, báo cáo tài chính và điểm của 6 nhà phân tích. AI tóm tắt ai mạnh ở đâu.',
        )}
        right={
          <>
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline' }))}
              disabled={list.length < 2 || saved}
              onClick={() => void saveSet()}
            >
              {saved ? <Check size={13} aria-hidden /> : <Save size={13} aria-hidden />}{' '}
              {saved ? t('Đã lưu') : t('Lưu bộ so sánh')}
            </button>
            <button
              type="button"
              className={cn(buttonVariants())}
              disabled={list.length < 2}
              onClick={() => nav.ask(`${t('So sánh')} ${symbolsLabel}`)}
            >
              <Sparkles size={13} aria-hidden /> {t('Hỏi AI về bộ này')}
            </button>
          </>
        }
      />

      <Panel className="mb-3" bodyClass="!py-3">
        <div className="flex flex-wrap items-center gap-2">
          {picks.map((p, i) => {
            const locked = i >= maxN
            return (
              <span
                key={p.t}
                className={cx(
                  'bd inline-flex h-9 items-center gap-2 pl-2 pr-1',
                  locked && 'opacity-50',
                )}
                title={locked ? t('Mã thứ 3–4 cần gói Pro') : undefined}
              >
                <span aria-hidden className="h-5 w-1" style={{ background: SERIES[p.slot] }} />
                <span className="num text-[14px]">{p.t}</span>
                {locked && <Lock size={10} className="c-subtle" aria-label={t('Bị khoá')} />}
                <button
                  type="button"
                  className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!h-7 !px-1.5')}
                  onClick={() => remove(p.t)}
                  aria-label={`${t('Bỏ')} ${p.t}`}
                >
                  <X size={12} aria-hidden />
                </button>
              </span>
            )
          })}
          {picks.length < 4 && (
            <div className="relative">
              <Search
                size={13}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 c-subtle"
                aria-hidden
              />
              <Input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  setSugIdx(0)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setSugIdx((x) => Math.min(sug.length - 1, x + 1))
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setSugIdx((x) => Math.max(0, x - 1))
                  }
                  if (e.key === 'Enter' && sug[sugIdx]) add(sug[sugIdx].symbol)
                }}
                placeholder={t('Thêm mã…')}
                aria-label={t('Thêm mã để so sánh')}
                role="combobox"
                aria-expanded={sug.length > 0}
                aria-controls="cmp-sug"
                className="num !h-9 !w-[170px] pl-8"
              />
              {sug.length > 0 && (
                <ul
                  id="cmp-sug"
                  role="listbox"
                  className="bg-pop bd absolute left-0 top-full z-20 mt-1 w-[290px]"
                >
                  {sug.map((s, i) => (
                    <li key={s.symbol}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={i === sugIdx}
                        onMouseDown={(e) => {
                          e.preventDefault()
                          add(s.symbol)
                        }}
                        className="hv-limebg flex w-full items-center gap-3 px-3 py-2 text-left"
                        style={
                          i === sugIdx ? { background: 'rgba(var(--lime-rgb),.08)' } : undefined
                        }
                      >
                        <span className="num w-10 text-[13px]">{s.symbol}</span>
                        <span className="flex-1 truncate text-[12px] c-muted">{s.name}</span>
                        <span className="f-mono text-micro c-subtle">{t(s.sector)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <span className="bd-l mx-1 hidden h-6 w-px lg:block" aria-hidden />
          <span className="f-mono text-micro c-subtle">{t('NHANH:')}</span>
          {CMP_PRESETS.map((pr) => (
            <button
              type="button"
              key={pr.l}
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              onClick={() => {
                setPicks(toPicks(valid(pr.ts)))
              }}
            >
              {t(pr.l)}
            </button>
          ))}
        </div>
        {savedSets.length > 0 && (
          <div
            className="mt-2.5 flex flex-wrap items-center gap-1.5"
            aria-label={t('Bộ so sánh đã lưu')}
          >
            <span className="f-mono mr-1 text-micro tracking-[0.12em] c-subtle">{t('ĐÃ LƯU')}</span>
            {savedSets.map((c) => (
              <span key={c.id} className="bd inline-flex items-center">
                <button
                  type="button"
                  className="f-mono h-7 px-2 text-micro hv-lime"
                  onClick={() => setPicks(toPicks(valid(c.symbols)))}
                >
                  {c.name}
                </button>
                <button
                  type="button"
                  className="h-7 px-1.5 c-subtle hv-coral"
                  aria-label={`${t('Xoá bộ so sánh')} ${c.name}`}
                  onClick={() => void removeSet(c.id)}
                >
                  <X size={11} aria-hidden />
                </button>
              </span>
            ))}
          </div>
        )}
        {saveError && (
          <div className="mt-2.5">
            <ErrorMessage message={t(saveError)} />
          </div>
        )}
        {hidden > 0 && !locked && (
          <p className="mt-2.5 flex flex-wrap items-center gap-2 text-[12px] c-muted">
            <Lock size={11} className="c-gold" aria-hidden />{' '}
            {t('Gói {plan} so sánh {n} mã cùng lúc.')
              .replace('{plan}', tier === 'max' ? 'Max' : 'Pro')
              .replace('{n}', String(maxN))}{' '}
            {hidden} {t('mã đang ẩn.')}
            {tier !== 'max' && (
              <button
                type="button"
                className="hover:underline c-lime"
                onClick={() => upgrade('max')}
              >
                {t('Nâng cấp Max để so sánh 4 mã')}
              </button>
            )}
          </p>
        )}
        {page.unknown.length > 0 && (
          <p className="mt-2.5 text-[12px] c-muted">
            {t('Chưa có dữ liệu phân tích cho')} {page.unknown.join(', ')}.
          </p>
        )}
      </Panel>

      {locked ? (
        <Panel>
          <Locked
            plan={locked.upgrade}
            rows={3}
            cols={4}
            minH={260}
            benefit={t(
              'So sánh mã thuộc gói Pro (2 mã) và Max (4 mã): kết quả kinh doanh, chỉ số tài chính, BCTC và điểm 6 nhà phân tích đặt cạnh nhau.',
            )}
          />
        </Panel>
      ) : failed ? (
        <Panel>
          <ErrorState
            text={t('Chưa tải được dữ liệu so sánh')}
            onRetry={() => void router.invalidate()}
          />
        </Panel>
      ) : !ins ? (
        <Panel>
          <EmptyState
            title={t('Chọn ít nhất 2 mã')}
            desc={t('Thêm mã ở ô phía trên, hoặc chọn nhanh một nhóm ngành.')}
            action={
              <button
                type="button"
                className={cn(buttonVariants())}
                onClick={() => setPicks(toPicks(valid(CMP_PRESETS[0].ts)))}
              >
                {t('So sánh nhóm Thép')} <ArrowRight size={13} aria-hidden />
              </button>
            }
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-12 gap-3">
          {/* Snapshot */}
          <div
            className="col-span-12 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]"
            style={{ '--n': list.length } as CSSProperties}
          >
            {list.map((s, i) => {
              const lv = rowQuote(s, live[s.symbol], data.meta.source)
              return (
                <div key={s.symbol} className="hm-panel relative">
                  <span
                    aria-hidden
                    className="absolute inset-x-0 top-0 h-[3px]"
                    style={{ background: colors[i] }}
                  />
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="f-head text-[30px] leading-none tracking-[-0.04em]">
                          {s.symbol}
                        </div>
                        <div className="mt-1 truncate text-[12px] c-muted">{s.name}</div>
                      </div>
                      <div className="text-right">
                        <Flash value={lv.p} className="num block text-[18px]">
                          {fmtP(lv.p)}
                        </Flash>
                        <Pct v={lv.c} className="text-micro" />
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <VerdictPill v={s.verdict} size="sm" />
                      <PhasePill p={s.phase} size="sm" />
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="f-mono text-micro c-subtle">{t('HỘI TỤ')}</span>
                      <ScoreBar
                        value={s.convergence}
                        size="sm"
                        label={`${t('Điểm hội tụ')} ${s.symbol}`}
                      />
                    </div>
                    <div
                      className="bd mt-3 grid grid-cols-3 gap-px"
                      style={{ background: 'var(--line)' }}
                    >
                      {[
                        ['P/E', fins[i].pe == null ? '—' : fins[i].pe!.toFixed(1)],
                        ['ROE', fins[i].roe == null ? '—' : fins[i].roe!.toFixed(1) + '%'],
                        ['LNST 4Q', fins[i].epsG == null ? '—' : fmtPct(fins[i].epsG!, 0)],
                      ].map(([k, v]) => (
                        <div key={k} className="bg-panel px-2 py-1.5">
                          <div className="f-mono text-micro c-subtle">{t(k)}</div>
                          <div className="num text-[13px]">{v}</div>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="f-mono mt-3 inline-flex items-center gap-1 text-micro hover:underline c-lime"
                      onClick={() => nav.stock(s.symbol)}
                    >
                      {t('Mở phân tích')} <ArrowUpRight size={11} aria-hidden />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Trend chart */}
          <Panel
            className="col-span-12 xl:col-span-8"
            eyebrow={`01 / ${
              quarters.length
                ? t('KẾT QUẢ KINH DOANH {n} QUÝ').replace('{n}', String(quarters.length))
                : t('KẾT QUẢ KINH DOANH')
            }`}
            title={
              useIdx
                ? `${metricLabel} ${t('chỉ số hoá')}${quarters.length ? ` (${quarters[0]} = 100)` : ''}`
                : isMargin
                  ? t('Biên lợi nhuận ròng theo quý')
                  : `${metricLabel} ${t('theo quý · tỷ ₫')}`
            }
          >
            <div
              className="mb-4 flex flex-wrap gap-2"
              role="group"
              aria-label={t('Tuỳ chọn biểu đồ')}
            >
              <Segmented<Metric>
                size="sm"
                label={t('Chỉ tiêu')}
                value={metric}
                onChange={setMetric}
                options={[
                  { v: 'rev', l: t('Doanh thu') },
                  { v: 'profit', l: t('LNST') },
                  { v: 'margin', l: t('Biên LN') },
                ]}
              />
              {!isMargin && (
                <Segmented<'idx' | 'abs'>
                  size="sm"
                  label={t('Thang đo')}
                  value={scale}
                  onChange={setScale}
                  options={[
                    { v: 'idx', l: t('Chỉ số hoá') },
                    { v: 'abs', l: t('Tỷ ₫') },
                  ]}
                />
              )}
              <Segmented<'chart' | 'table'>
                size="sm"
                label={t('Kiểu xem')}
                value={view}
                onChange={setView}
                options={[
                  { v: 'chart', l: t('Biểu đồ') },
                  { v: 'table', l: t('Bảng') },
                ]}
              />
            </div>
            <SeriesKey items={series} />
            <div className="mt-3">
              {!quarters.length ? (
                <EmptyState
                  kind="bars"
                  title={t('Chưa có báo cáo tài chính')}
                  desc={t('Các mã này chưa có số liệu quý trong nguồn BCTC.')}
                />
              ) : view === 'chart' && chartSeries.length ? (
                <MultiLineChart
                  labels={quarters}
                  series={chartSeries}
                  height={300}
                  fmt={fmtAxis}
                  baseline={useIdx ? 100 : undefined}
                  title={t('{metric} 8 quý của {symbols}')
                    .replace('{metric}', metricLabel)
                    .replace('{symbols}', symbolsLabel)}
                />
              ) : (
                <div className="scroll-thin overflow-x-auto">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>{useIdx ? t('Chỉ số') : isMargin ? '%' : t('Tỷ ₫')}</th>
                        {quarters.map((q2) => (
                          <th key={q2} className="r">
                            {q2}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {series.map((s) => (
                        <tr key={s.key}>
                          <td>
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                aria-hidden
                                className="h-2.5 w-2.5"
                                style={{ background: s.color }}
                              />
                              <span className="num">{s.key}</span>
                            </span>
                          </td>
                          {s.values.map((v, i) => (
                            <td key={i} className="r num c-muted">
                              {v == null ? '—' : fmtTip(v)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <p className="mt-3 text-[12px] c-subtle">
              {useIdx
                ? t(
                    'Chỉ số hoá đưa các mã có quy mô khác nhau về cùng mốc 100 để so tốc độ tăng trưởng.',
                  )
                : t(
                    'Ở giá trị tuyệt đối, mã quy mô lớn sẽ áp đảo. Chuyển sang Chỉ số hoá để so tốc độ.',
                  )}
            </p>
          </Panel>

          {/* AI verdict */}
          <Panel
            glow
            className="col-span-12 xl:col-span-4"
            eyebrow={`02 / ${t('AI NHẬN ĐỊNH')}`}
            title={
              ins.top < 0
                ? t('Chưa đủ số liệu tài chính')
                : `${list[ins.top].symbol} ${t('nổi bật nhất')}`
            }
            right={
              <Freshness
                small
                state={viewClosedAt(data.meta) ? data.meta.freshness : undefined}
                closedAt={viewClosedAt(data.meta)}
              />
            }
          >
            <div className="mb-4 flex items-end gap-2">
              {list.map((s, i) => (
                <div key={s.symbol} className="min-w-0 flex-1">
                  <div className="num text-[22px] leading-none">{ins.wins[i]}</div>
                  <div
                    className="mt-2 h-1.5"
                    style={{
                      background: colors[i],
                      opacity: i === ins.top ? 1 : 0.55,
                      width: `${Math.max(8, (ins.wins[i] / ins.total) * 100)}%`,
                    }}
                  />
                  <div className="f-mono mt-1 text-micro c-muted">{s.symbol}</div>
                </div>
              ))}
            </div>
            <div className="f-mono mb-3 text-micro c-subtle">
              {t('Số tiêu chí dẫn đầu')} / {ins.total}
            </div>
            <ul className="space-y-2.5">
              {ins.lines.map((l, i) => (
                <li key={i} className="text-[13px] leading-relaxed c-muted">
                  <RichText text={l} />
                </li>
              ))}
            </ul>
            {ins.mixed && (
              <p className="f-mono mt-3 flex gap-1.5 text-micro c-gold">
                <AlertTriangle size={12} className="mt-[1px] shrink-0" aria-hidden />{' '}
                {t('Khác ngành: so định giá & đòn bẩy chỉ để tham khảo.')}
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                onClick={() => nav.ask(`${t('So sánh')} ${symbolsLabel}`)}
              >
                <Sparkles size={12} aria-hidden /> {t('Hỏi sâu hơn')}
              </button>
            </div>
            <Disclaimer className="mt-3" />
          </Panel>

          {/* Ratios */}
          <Panel
            className="col-span-12 xl:col-span-7"
            eyebrow={`03 / ${t('CHỈ SỐ TÀI CHÍNH')}`}
            title={t('Ai hiệu quả hơn, ai rẻ hơn')}
            noPad
          >
            <CompareMetricTable list={list} fins={fins} colors={colors} />
            <p className="f-mono bd-t px-4 py-3 text-micro c-subtle">
              {t('Trung vị P/E ngành')}:{' '}
              {[...new Set(list.map((s) => s.sectorId))]
                .map((id) => {
                  const pe = medianPE(id)
                  const name = list.find((s) => s.sectorId === id)?.sector ?? id
                  return `${t(name)} ${pe == null ? '—' : pe.toFixed(1)}`
                })
                .join(' · ')}
            </p>
          </Panel>

          {/* Analyst scores */}
          <Panel
            className="col-span-12 xl:col-span-5"
            eyebrow={`04 / ${t('6 NHÀ PHÂN TÍCH')}`}
            title={t('Điểm theo từng góc nhìn')}
            noPad
          >
            <div className="scroll-thin overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t('Góc nhìn')}</th>
                    {list.map((s, i) => (
                      <th key={s.symbol} className="r">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            aria-hidden
                            className="h-2.5 w-2.5"
                            style={{ background: colors[i] }}
                          />
                          <span className="c-fg">{s.symbol}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ANALYSTS.map((a, ai) => {
                    // null = that analyst had no data for the symbol (never a 0 score)
                    const vals = list.map((s) =>
                      s.missingScores?.includes(ai) ? null : s.scores[ai],
                    )
                    const known = vals.filter((x): x is number => x != null)
                    const mx = known.length ? Math.max(...known) : null
                    const unique = known.filter((x) => x === mx).length === 1
                    return (
                      <tr key={a.key}>
                        <td className="text-[13px]">{t(a.name)}</td>
                        {vals.map((v, i) => (
                          <td key={i} className="r">
                            {v == null ? (
                              <span className="num text-[12px] c-subtle">—</span>
                            ) : (
                              <span
                                className="num inline-flex h-[22px] w-[34px] items-center justify-center text-[12px]"
                                style={{
                                  background: mix(scoreColor(v), v >= 70 ? 85 : 70),
                                  color: 'var(--on-fill)',
                                  outline:
                                    v === mx && unique ? '1px solid var(--foreground)' : undefined,
                                  outlineOffset: 1,
                                }}
                              >
                                {v}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                  <tr>
                    <td className="text-[13px] c-fg">{t('Hội tụ')}</td>
                    {list.map((s) => (
                      <td key={s.symbol} className="r">
                        <span
                          className="num text-[14px]"
                          style={{ color: scoreColor(s.convergence) }}
                        >
                          {s.convergence}
                        </span>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="f-mono px-4 pb-3 pt-1 text-micro c-subtle">
              {t('Ô có viền = điểm cao nhất của hàng. ≥ 70 mạnh · 45–69 trung tính · < 45 yếu.')}
            </p>
          </Panel>

          {/* Financial statements */}
          <Panel
            className="col-span-12"
            eyebrow={`05 / ${t('BÁO CÁO TÀI CHÍNH')}`}
            title={t(
              {
                is: 'Kết quả kinh doanh · quý gần nhất',
                bs: 'Cân đối kế toán · quý gần nhất',
                cf: 'Lưu chuyển tiền tệ · 4 quý gần nhất',
              }[stmt],
            )}
            right={
              <Segmented<StatementKind>
                size="sm"
                label={t('Báo cáo')}
                value={stmt}
                onChange={setStmt}
                options={[
                  { v: 'is', l: t('KQKD') },
                  { v: 'bs', l: t('CĐKT') },
                  { v: 'cf', l: t('LCTT') },
                ]}
              />
            }
            noPad
          >
            {
              <div className="scroll-thin overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{t('Tỷ ₫')}</th>
                      {list.map((s, i) => (
                        <th key={s.symbol} className="r">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              aria-hidden
                              className="h-2.5 w-2.5"
                              style={{ background: colors[i] }}
                            />
                            <span className="c-fg">{s.symbol}</span>
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {statementRows(fins[0], stmt).map((row, ri) => (
                      <tr key={row.l} className="row-h">
                        <td className={row.strong ? 'c-fg' : 'c-muted'}>{t(row.l)}</td>
                        {fins.map((f, i) => {
                          const r2 = statementRows(f, stmt)[ri]
                          return (
                            <td key={i} className="r">
                              <span className={cx('num', row.strong ? 'c-fg' : 'c-muted')}>
                                {fmtCell(r2)}
                              </span>
                              {r2.yoy != null && <Pct v={r2.yoy} className="ml-2 text-micro" />}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            }
            <p className="f-mono bd-t px-4 py-3 text-micro c-subtle">
              {t(
                'Nguồn: BCTC hợp nhất (mkt.financial_statements, mkt.ratios_quarterly). — là chỉ tiêu chưa có số liệu. Doanh nghiệp tài chính không có chỉ tiêu lợi nhuận gộp.',
              )}
            </p>
          </Panel>
        </div>
      )}
    </>
  )
}
