/**
 * Chi tiết mã (/dashboard/stocks/$symbol). Ported from prototype `StockDetail`:
 * header · 01 Lead · 02 Kế hoạch · 03 Biểu đồ nến · 04 Sáu nhà phân tích ·
 * 05 Dữ liệu doanh nghiệp (tabs) · 06 Tin liên quan · 07 So sánh cùng ngành.
 *
 * Spec deviations applied (09 §6, 01 §4.2):
 *  - plan only for PLAN_STAGES; otherwise "Chưa có kế hoạch" + fixture guidance.
 *  - % in the plan come from the fixture (vs reference price E), never recomputed.
 *  - Free: plan locked everywhere (grid, chart overlay, aria), analyst points locked,
 *    1 năm chart + 3 indicators, 4 quý BCTC, lead open for VN30 + 5 non-VN30/day.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import {
  AlertTriangle,
  BellRing,
  ChevronLeft,
  GitCompareArrows,
  Plus,
  Sparkles,
  Star,
} from 'lucide-react'
import {
  ANALYSTS,
  FREE_DAILY_NON_VN30,
  PLAN_STAGES,
  VERDICTS,
  tierAtLeast,
  type Tier,
} from '../../lib/domain'
import {
  MINUS,
  cx,
  fmtInt,
  fmtP,
  fmtSigned,
  fmtVND,
  mix,
  scoreColor,
  toneColor,
} from '../../lib/format'
import { useApp } from '../../lib/AppProvider'
import { useHm } from '../../lib/hm-state'
import { useI18n, useT } from '../../lib/i18n'
import { getBars } from '../../lib/market/api'
import type { CompanyData, FlowDay, StockRow, StockView } from '../../lib/market/types'
import {
  Disclaimer,
  EmptyState,
  ErrorState,
  Freshness,
  HeatStrip,
  Locked,
  Panel,
  Pct,
  PhasePill,
  Pill,
  ScoreBar,
  StagePill,
  Tabs,
  VerdictPill,
  Flash,
  sectionLabel,
} from '../../components/ui'
import { TickerLogo } from '../../components/TickerLogo'
import { CandleChart } from '../../components/charts/CandleChart'
import { RadarScore } from '../../components/charts/RadarScore'
import { NewsPanel } from '../news/NewsPanel'
import { AnalystCard } from './AnalystCard'
import { AlertDialog } from './AlertDialog'
import { PlanGrid } from './PlanGrid'
import { TradeLogDialog } from './TradeLogDialog'
import {
  BCTC_QUARTERS,
  headerQuote,
  peerRows,
  planOf,
  rowQuote,
  splitLead,
  viewClosedAt,
  type StockPageData,
} from './stock-view'

/* ------------------------------------------------------------------ page */

type CompanyTab = 'fin' | 'flow' | 'holders' | 'actions'

export function StockDetailPage({ initial }: { initial: StockPageData }) {
  const { t, lang } = useI18n()
  const { live, watch, toggleWatch, upgrade } = useHm()
  const app = useApp()
  const router = useRouter()
  // Tier comes from the loader (server session); retry re-runs the loader.
  const tier = initial.tier
  const retry = () => void router.invalidate()
  const s = initial.stock.data
  const missing = initial.stock.meta.missing
  const pro = tierAtLeast(tier, 'pro')
  // Free quota (VN30 + 5 mã/ngày) is counted on the server; a spent quota arrives as a teaser.
  const quota = initial.quota
  const leadLocked = !!quota?.locked
  const plan = planOf(s)
  const lead = splitLead(s.lead.points)
  const lv = headerQuote(initial.stock, live[s.symbol])
  // A db (Gateway) view carries its own freshness and closing date; snapshot views use the app's.
  const closedAt = viewClosedAt(initial.stock.meta)
  const fresh = closedAt ? initial.stock.meta.freshness : undefined
  const starred = watch.includes(s.symbol)
  const [tab, setTab] = useState<CompanyTab>('fin')
  const [alertOpen, setAlertOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const capital = app.data.settings.capital > 0 ? app.data.settings.capital : 1_000_000_000
  const conflict = useMemo(() => {
    if (!s.lead.conflict) return null
    const i = s.lead.conflict.indexOf(':')
    return i > 0
      ? { who: s.lead.conflict.slice(0, i), text: s.lead.conflict.slice(i + 1).trim() }
      : { who: t('Bất đồng'), text: s.lead.conflict }
  }, [s.lead.conflict, t])
  const priceDelta = Math.round((lv.p - lv.p / (1 + lv.c / 100)) * 1000)

  return (
    <>
      {/* ---- header ---- */}
      <div className="mb-6 flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <div className="min-w-0">
          <Link
            to="/dashboard/analysis"
            className="f-mono mb-3 inline-flex items-center gap-1 text-micro c-subtle hv-lime"
          >
            <ChevronLeft size={12} aria-hidden /> {t('Bàn phân tích')}
          </Link>
          <div className="flex flex-wrap items-end gap-4">
            <h1 className="f-head text-[56px] leading-[0.85] tracking-[-0.04em] md:text-[76px]">
              {s.symbol}
            </h1>
            <TickerLogo symbol={s.symbol} size="lg" className="mb-1.5" />
            <div className="min-w-0 pb-1.5">
              <div className="text-[14px]">{s.name}</div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Pill size="sm">{s.exchange}</Pill>
                <Pill size="sm">{t(s.sector)}</Pill>
                <PhasePill p={s.phase} size="sm" />
                {s.stage && <StagePill s={s.stage} size="sm" />}
                {s.vn30 && (
                  <Pill size="sm" color="var(--sky)">
                    VN30
                  </Pill>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-3 lg:items-end">
          <div className="flex items-end gap-4">
            <Flash
              value={lv.p}
              className="num px-1 text-[44px] leading-none tracking-[-0.04em] md:text-[52px]"
            >
              {fmtP(lv.p)}
            </Flash>
            <div className="pb-1">
              <Pct v={lv.c} className="block text-[16px]" />
              <span className="num text-micro c-subtle">{fmtSigned(priceDelta, ' ₫')}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Freshness small state={fresh} closedAt={closedAt} />
            <span className="num text-micro c-subtle">
              {!leadLocked && `${t('KL')} ${s.volX.toFixed(2)}× ${t('TB20')} · `}
              {t('nghìn ₫')}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline' }), starred && 'c-lime')}
              onClick={() => toggleWatch(s.symbol)}
              aria-pressed={starred}
            >
              <Star size={13} aria-hidden style={{ fill: starred ? 'var(--lime)' : 'none' }} />
              {starred ? t('Đang theo dõi') : 'Watchlist'}
            </button>
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline' }))}
              onClick={() => setAlertOpen(true)}
            >
              <BellRing size={13} aria-hidden /> {t('Đặt cảnh báo')}
            </button>
            <Link
              to="/dashboard/ask-ai"
              search={{ q: lang === 'en' ? `Analyze ${s.symbol}` : `Phân tích ${s.symbol}` }}
              className={cn(buttonVariants({ variant: 'outline' }))}
            >
              <Sparkles size={13} aria-hidden /> {t('Hỏi AI')}
            </Link>
            <Link
              to="/dashboard/compare"
              search={{ ma: [s.symbol, ...s.peers.map((p) => p.symbol)].slice(0, 3).join(',') }}
              className={cn(buttonVariants({ variant: 'outline' }))}
            >
              <GitCompareArrows size={13} aria-hidden /> {t('So sánh')}
            </Link>
            <button type="button" className={cn(buttonVariants())} onClick={() => setLogOpen(true)}>
              <Plus size={13} aria-hidden /> {t('Ghi giao dịch')}
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-3">
        {/* ---- 01 lead ---- */}
        <Panel
          glow
          className="col-span-12 xl:col-span-7"
          title={t('Kết luận của trưởng phân tích')}
          right={<Freshness small state={fresh} closedAt={closedAt} />}
        >
          {quota && !quota.locked && (
            <p className="f-mono mb-4 text-micro c-gold">
              {t('Gói Free · còn {n} lượt xem mã ngoài VN30 hôm nay').replace(
                '{n}',
                String(quota.remaining),
              )}
            </p>
          )}
          {missing.includes('lead') ? (
            <ErrorState text={t('Chưa tải được kết luận')} lines={5} />
          ) : leadLocked ? (
            <Locked
              rows={3}
              cols={3}
              minH={360}
              benefit={t(
                'Gói Free xem chi tiết cho 30 mã VN30 và {n} mã ngoài VN30 mỗi ngày, hôm nay bạn đã dùng hết. Gói Pro mở kết luận, luận điểm và bất đồng cho {s} cùng toàn bộ mã niêm yết.',
              )
                .replace('{n}', String(quota?.limit ?? FREE_DAILY_NON_VN30))
                .replace('{s}', s.symbol)}
            />
          ) : (
            <div className="grid gap-6 md:grid-cols-[1fr_260px]">
              <div className="min-w-0">
                <div className="f-mono text-micro tracking-[0.12em] c-subtle">{t('KẾT LUẬN')}</div>
                <div
                  className="f-head mt-1 text-[44px] leading-none tracking-[-0.04em] md:text-[54px]"
                  style={{ color: VERDICTS[s.verdict].color }}
                >
                  {t(VERDICTS[s.verdict].label)}
                </div>
                <p className="mt-4 text-[14px] leading-relaxed">{s.lead.title}</p>
                {lead.thesis.length > 0 && (
                  <>
                    <div className="f-mono mb-2 mt-6 text-micro tracking-[0.12em] c-subtle">
                      {lead.thesis.length} {t('LUẬN ĐIỂM')}
                    </div>
                    <ol className="space-y-2">
                      {lead.thesis.map((th, i) => (
                        <li key={i} className="grid grid-cols-[24px_1fr] text-[13px]">
                          <span className="num pt-0.5 text-micro c-lime" aria-hidden>
                            {String(i + 1).padStart(2, '0')}
                          </span>
                          <span className="c-muted">{th}</span>
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </div>
              <div>
                <RadarScore scores={s.scores} center={s.convergence} missing={s.missingScores} />
                {conflict && (
                  <div className="mt-4">
                    <div className="f-mono mb-2 inline-flex items-center gap-1.5 text-micro tracking-[0.12em] c-gold">
                      <AlertTriangle size={11} aria-hidden /> {t('BẤT ĐỒNG')}
                    </div>
                    <p
                      className="bd p-2.5 text-[12px] leading-relaxed c-muted"
                      style={{ borderColor: mix('var(--gold)', 25) }}
                    >
                      <span className="f-mono mb-0.5 block text-micro c-gold">{conflict.who}</span>
                      {conflict.text}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </Panel>

        {/* ---- 02 plan ---- */}
        <Panel
          className="col-span-12 xl:col-span-5"
          eyebrow={t('02 / KẾ HOẠCH GIAO DỊCH')}
          title={t('Mua ở đâu, sai thì thoát ở đâu')}
          right={
            plan.state === 'open' && (
              <span className="f-mono text-micro c-subtle">{t('nghìn ₫')}</span>
            )
          }
        >
          {missing.includes('plan') ? (
            <ErrorState text={t('Chưa tải được kế hoạch giao dịch')} onRetry={retry} lines={5} />
          ) : plan.state === 'locked' ? (
            <Locked
              rows={2}
              cols={3}
              minH={300}
              benefit={t(
                'Gói Pro hiện vùng mua, dừng lỗ, 2 mục tiêu và tỷ trọng gợi ý cho từng mã, tính lại mỗi khi giá đổi.',
              )}
            />
          ) : plan.state === 'none' ? (
            <>
              <EmptyState
                title={t('Chưa có kế hoạch')}
                desc={t(
                  '{s} đang ở giai đoạn {stage}. Kế hoạch chỉ được lập khi giá ở một trong 4 giai đoạn: {stages}.',
                )
                  .replace('{s}', s.symbol)
                  .replace('{stage}', t(s.stage))
                  .replace('{stages}', PLAN_STAGES.map((x) => t(x)).join(', '))}
              />
              {s.guidance && (
                <div className="bd p-3">
                  <div className="f-mono text-micro tracking-[0.12em] c-subtle">
                    {t('HƯỚNG DẪN')}
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed">{s.guidance}</p>
                </div>
              )}
            </>
          ) : (
            <>
              <PlanGrid plan={plan.plan} pivot={s.pivot} />
              <p className="mt-4 text-[13px] leading-relaxed">
                {t('Chia 2 lần giải ngân trong vùng mua; không đuổi giá khi vượt')}{' '}
                <span className="num c-lime">{fmtP(plan.plan.zoneHi)}</span>.{' '}
                {plan.plan.size != null && (
                  <>
                    {app.data.settings.capital > 0 ? t('Với vốn của bạn ') : t('Với vốn ')}
                    <span className="num">{fmtVND(capital)}</span>
                    {lang === 'en'
                      ? `, a ${plan.plan.size}% position is about `
                      : `, tỷ trọng ${plan.plan.size}% tương đương `}
                    <span className="num">
                      {fmtVND(Math.round((capital * plan.plan.size) / 100))}
                    </span>
                    .
                  </>
                )}
              </p>
              {s.guidance && (
                <p className="mt-2 text-[13px] leading-relaxed c-muted">{s.guidance}</p>
              )}
              {lead.invalid && (
                <div
                  className="bd mt-4 p-3"
                  style={{
                    borderColor: mix('var(--coral)', 35),
                    background: mix('var(--coral)', 5),
                  }}
                >
                  <div className="f-mono text-micro tracking-[0.12em] c-coral">
                    {t('LUẬN ĐIỂM SAI NẾU…')}
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed">{lead.invalid}</p>
                </div>
              )}
            </>
          )}
          <Disclaimer className="mt-3" />
        </Panel>

        {/* ---- 03 chart ---- */}
        <Panel
          className="col-span-12"
          eyebrow={t('03 / BIỂU ĐỒ GIÁ')}
          title={t('Nền giá, điểm pivot và vùng hành động')}
        >
          {initial.bars.meta.missing.includes('bars') ? (
            <ErrorState text={t('Chưa tải được dữ liệu giá')} onRetry={retry} lines={6} />
          ) : (
            <CandleChart
              symbol={s.symbol}
              bars={initial.bars.data}
              pivot={s.pivot}
              tier={tier}
              plan={plan.state === 'open' ? plan.plan : null}
              planState={plan.state}
              loadIntraday={() => getBars({ data: { symbol: s.symbol, tf: '1m' } })}
            />
          )}
        </Panel>

        {/* ---- 04 analysts ---- */}
        <section className="col-span-12" aria-labelledby="analysts-h">
          <div className="mb-3 mt-2 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="eyebrow">{sectionLabel('04 / SÁU NHÀ PHÂN TÍCH', t)}</div>
              <h2 id="analysts-h" className="f-head mt-1.5 text-[20px]">
                {t('Mỗi điểm số đều có lý do')}
              </h2>
            </div>
            {!leadLocked && s.scores.length > 0 && (
              <HeatStrip scores={s.scores} missing={s.missingScores} />
            )}
          </div>
          {leadLocked ? (
            <div className="hm-panel p-4">
              <Locked
                rows={2}
                cols={3}
                benefit={t(
                  'Điểm và nhận định của sáu nhà phân tích mở lại vào ngày mai, hoặc ngay với gói Pro.',
                )}
              />
            </div>
          ) : missing.includes('analysts') ? (
            <div className="hm-panel p-5">
              <ErrorState text={t('Chưa tải được phần phân tích')} />
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {ANALYSTS.map((a, i) =>
                s.analysts[i] ? (
                  <AnalystCard
                    key={a.key}
                    idx={i}
                    analyst={s.analysts[i]}
                    locked={!pro || leadLocked}
                  />
                ) : null,
              )}
            </div>
          )}
        </section>

        {/* ---- 05 company ---- */}
        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow={t('05 / DỮ LIỆU DOANH NGHIỆP')}
          title={t('Tài chính & sở hữu')}
          bodyClass="!pt-2"
        >
          <Tabs
            label={t('Dữ liệu doanh nghiệp')}
            value={tab}
            onChange={setTab}
            tabs={[
              { v: 'fin', l: t('Tài chính') },
              { v: 'flow', l: t('Khối ngoại & tự doanh') },
              { v: 'holders', l: t('Cổ đông lớn') },
              { v: 'actions', l: t('Sự kiện') },
            ]}
          />
          <div className="pt-4" role="tabpanel" aria-label={t('Dữ liệu doanh nghiệp')}>
            {tab === 'flow' ? (
              missing.includes('flows') ? (
                <ErrorState text={t('Chưa tải được dữ liệu khối ngoại')} />
              ) : (
                <FlowsTab flows={s.flows} />
              )
            ) : tab === 'fin' && missing.includes('financials') ? (
              <ErrorState text={t('Chưa tải được báo cáo tài chính')} />
            ) : tab !== 'fin' && missing.includes('company') ? (
              <ErrorState text={t('Chưa tải được dữ liệu doanh nghiệp')} />
            ) : !s.company ? (
              <EmptyState
                kind="bars"
                title={t('Chưa có dữ liệu doanh nghiệp cho mã này')}
                desc={t(
                  'BCTC, cổ đông lớn và sự kiện sẽ hiện ở đây khi nguồn dữ liệu được kết nối.',
                )}
              />
            ) : tab === 'fin' ? (
              <>
                {s.company.profile?.overview && (
                  <p className="mb-4 text-[13px] leading-relaxed c-muted">
                    {s.company.profile.overview}
                    {s.company.profile.established &&
                      ` · ${t('Thành lập')} ${s.company.profile.established}`}
                    {s.company.profile.employees > 0 &&
                      ` · ${fmtInt(s.company.profile.employees)} ${t('nhân sự')}`}
                  </p>
                )}
                {s.company.financials.quarters.length || s.company.financials.ratios.length ? (
                  <FinTab company={s.company} tier={tier} onUpgrade={upgrade} />
                ) : (
                  <EmptyState kind="bars" title={t('Chưa có báo cáo tài chính cho mã này')} />
                )}
              </>
            ) : tab === 'holders' ? (
              <HoldersTab holders={s.company.holders} />
            ) : (
              <ActionsTab actions={s.company.actions} />
            )}
          </div>
        </Panel>

        {/* ---- 06 news ---- */}
        <NewsPanel
          className="col-span-12 xl:col-span-4"
          items={s.news.slice(0, 4)}
          eyebrow={t('06 / TIN LIÊN QUAN')}
          title={`${t('Tin về')} ${s.symbol}`}
          error={missing.includes('news')}
          onRetry={retry}
        />

        {/* ---- 07 peers ---- */}
        <Panel
          className="col-span-12"
          eyebrow={t('07 / SO SÁNH CÙNG NGÀNH')}
          title={t('{s} đứng ở đâu trong nhóm {sector}')
            .replace('{s}', s.symbol)
            .replace('{sector}', t(s.sector))}
          noPad
        >
          {missing.includes('peers') ? (
            <div className="p-4">
              <ErrorState text={t('Chưa tải được nhóm cùng ngành')} onRetry={retry} />
            </div>
          ) : (
            <PeerTable
              self={s}
              peers={s.peers}
              locked={s.peersLocked ?? 0}
              quotaLocked={leadLocked}
              source={initial.stock.meta.source}
            />
          )}
        </Panel>
      </div>

      <AlertDialog
        open={alertOpen}
        onClose={() => setAlertOpen(false)}
        symbol={s.symbol}
        refPrice={s.pivot ?? s.price}
      />
      <TradeLogDialog
        open={logOpen}
        onClose={() => setLogOpen(false)}
        symbol={s.symbol}
        price={lv.p}
      />
    </>
  )
}

/* ------------------------------------------------------------- company tabs */

function FinTab({
  company,
  tier,
  onUpgrade,
}: {
  company: CompanyData
  tier: Tier
  onUpgrade: (t: Tier) => void
}) {
  const t = useT()
  const f = company.financials
  const num = (v: number | null | undefined) => (v == null ? '—' : fmtInt(v))
  const finMax = Math.max(...f.revenue.map((v) => v ?? 0), ...f.profit.map((v) => v ?? 0), 1)
  const n = f.quarters.length
  const summary = f.quarters
    .map(
      (q, i) =>
        `${q}: ${t('doanh thu')} ${num(f.revenue[i])} ${t('tỷ')}, ${t('LNST')} ${num(f.profit[i])} ${t('tỷ')}`,
    )
    .join('; ')
  return (
    <>
      <div
        className="bd grid grid-cols-2 gap-px md:grid-cols-4"
        style={{ background: 'var(--line)' }}
      >
        {f.ratios.map((r) => (
          <div key={r.k} className="bg-panel p-3">
            <div className="f-mono text-micro uppercase tracking-[0.08em] c-subtle">{t(r.k)}</div>
            <div
              className="num mt-1 text-[20px]"
              style={{ color: r.tone ? 'var(--lime)' : undefined }}
            >
              {r.v}
            </div>
            <div className="f-mono text-micro c-subtle">{r.note && t(r.note)}</div>
          </div>
        ))}
      </div>
      {n > 0 && (
        <>
          <div
            className="mt-5 flex h-[110px] items-end gap-[6px]"
            role="img"
            aria-label={`${t('Doanh thu và lợi nhuận {n} quý.').replace('{n}', String(n))} ${summary}.`}
          >
            {f.quarters.map((q, i) => (
              <div key={q} className="flex h-full flex-1 items-end gap-[2px]">
                <span
                  className="flex-1"
                  style={{
                    height: `${(Math.max(0, f.revenue[i] ?? 0) / finMax) * 100}%`,
                    background: 'var(--sky)',
                    opacity: 0.45,
                  }}
                />
                <span
                  className="flex-1"
                  style={{
                    height: `${(Math.max(0, f.profit[i] ?? 0) / finMax) * 100}%`,
                    background: 'var(--lime)',
                    opacity: 0.85,
                  }}
                />
              </div>
            ))}
          </div>
          <div className="f-mono mt-2 flex gap-4 text-micro c-subtle">
            <span>
              <span className="c-sky" aria-hidden>
                ■
              </span>{' '}
              {t('Doanh thu')}
            </span>
            <span>
              <span className="c-lime" aria-hidden>
                ■
              </span>{' '}
              {t('LNST')}
            </span>
          </div>
          <div className="scroll-thin mt-4 overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Tỷ ₫')}</th>
                  {f.quarters.map((q) => (
                    <th key={q} className="r">
                      {q}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="c-muted">{t('Doanh thu')}</td>
                  {f.revenue.map((v, i) => (
                    <td key={i} className="r num">
                      {num(v)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="c-muted">{t('LNST')}</td>
                  {f.profit.map((v, i) => (
                    <td key={i} className="r num">
                      {num(v)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="c-muted">{t('Biên LN')}</td>
                  {f.profit.map((v, i) => (
                    <td key={i} className="r num c-muted">
                      {v != null && f.revenue[i]
                        ? `${((v / f.revenue[i]!) * 100).toFixed(1)}%`
                        : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="c-muted">{t('LNST YoY')}</td>
                  {f.profit.map((v, i) => (
                    <td key={i} className="r">
                      {i < 4 || v == null || !f.profit[i - 4] || f.profit[i - 4]! < 0 ? (
                        <span className="num c-subtle">—</span>
                      ) : (
                        <Pct v={(v / f.profit[i - 4]! - 1) * 100} />
                      )}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
      {tier !== 'max' && (
        <p className="f-mono mt-3 text-micro c-subtle">
          {t('Gói {plan} xem {n} quý BCTC gần nhất.')
            .replace('{plan}', tier === 'free' ? 'Free' : 'Pro')
            .replace('{n}', String(BCTC_QUARTERS[tier]))}{' '}
          <button
            type="button"
            className="c-lime hover:underline"
            onClick={() => onUpgrade(tier === 'free' ? 'pro' : 'max')}
          >
            {tier === 'free'
              ? t('Pro mở {n} quý').replace('{n}', String(BCTC_QUARTERS.pro))
              : t('Max mở {n} quý và xuất Excel').replace('{n}', String(BCTC_QUARTERS.max))}
          </button>
        </p>
      )}
    </>
  )
}

function FlowsTab({ flows }: { flows: FlowDay[] }) {
  const t = useT()
  if (!flows.length)
    return (
      <EmptyState
        kind="bars"
        title={t('Chưa có dữ liệu khối ngoại')}
        desc={t('Giao dịch của khối ngoại và tự doanh sẽ hiện ở đây sau phiên.')}
      />
    )
  const n = flows.length
  return (
    <>
      <div className="grid gap-6 sm:grid-cols-2">
        {(['foreign', 'prop'] as const).map((k) => {
          const name = k === 'foreign' ? t('Khối ngoại') : t('Tự doanh')
          const sum = flows.reduce((a, b) => a + b[k], 0)
          const mx = Math.max(...flows.map((x) => Math.abs(x[k]))) || 1
          return (
            <div key={k}>
              <div className="flex items-baseline justify-between">
                <span className="f-mono text-micro tracking-[0.08em] c-subtle">
                  {name.toUpperCase()} · {n} {t('PHIÊN')}
                </span>
                <span className="num text-[14px]" style={{ color: toneColor(sum) }}>
                  {fmtSigned(sum, ' ' + t('tỷ'))}
                </span>
              </div>
              <div
                className="relative mt-3 flex h-[96px] items-center gap-[2px]"
                role="img"
                aria-label={`${name} ${n} ${t('phiên, tổng')} ${fmtSigned(sum, ' ' + t('tỷ'))}. ${t('Phiên gần nhất')} ${flows[n - 1].d}: ${fmtSigned(flows[n - 1][k], ' ' + t('tỷ'))}.`}
              >
                <span
                  aria-hidden
                  className="absolute left-0 right-0 top-1/2 h-px"
                  style={{ background: 'rgba(var(--hl),.18)' }}
                />
                {flows.map((d, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className="relative h-full flex-1"
                    title={`${d.d}: ${fmtSigned(d[k], ' ' + t('tỷ'))}`}
                  >
                    <span
                      className="absolute left-0 right-0"
                      style={{
                        background: d[k] >= 0 ? 'var(--lime)' : 'var(--coral)',
                        opacity: 0.8,
                        height: `${(Math.abs(d[k]) / mx) * 48}%`,
                        [d[k] >= 0 ? 'bottom' : 'top']: '50%',
                      }}
                    />
                  </span>
                ))}
              </div>
              <div className="num mt-1 flex justify-between text-micro c-subtle" aria-hidden>
                <span>{flows[0].d}</span>
                <span>{flows[n - 1].d}</span>
              </div>
            </div>
          )
        })}
      </div>
      <div className="scroll-thin mt-5 overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>{t('Phiên')}</th>
              <th className="r">{t('Khối ngoại')}</th>
              <th className="r">{t('Tự doanh')}</th>
              <th className="r">{t('Tổng')}</th>
            </tr>
          </thead>
          <tbody>
            {flows
              .slice(-6)
              .reverse()
              .map((d) => (
                <tr key={d.d}>
                  <td className="num c-muted">{d.d}</td>
                  <td className="r num" style={{ color: toneColor(d.foreign) }}>
                    {fmtSigned(d.foreign)}
                  </td>
                  <td className="r num" style={{ color: toneColor(d.prop) }}>
                    {fmtSigned(d.prop)}
                  </td>
                  <td className="r num" style={{ color: toneColor(d.foreign + d.prop) }}>
                    {fmtSigned(d.foreign + d.prop)}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="f-mono mt-2 text-micro c-subtle">{t('Đơn vị: tỷ ₫, giá trị mua ròng.')}</p>
    </>
  )
}

function HoldersTab({ holders }: { holders: CompanyData['holders'] }) {
  const t = useT()
  if (!holders.length) return <EmptyState kind="bars" title={t('Chưa có dữ liệu cổ đông lớn')} />
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th>{t('Cổ đông')}</th>
            <th>{t('Loại')}</th>
            <th className="r">{t('Sở hữu')}</th>
            <th className="r">{t('Δ quý')}</th>
            <th className="w-[30%]">
              <span className="sr-only">{t('Tỷ lệ')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {holders.map((h) => (
            <tr key={h.name}>
              <td>{h.name}</td>
              <td className="text-[12px] c-muted">{t(h.type)}</td>
              <td className="r num">{h.pct.toFixed(1)}%</td>
              <td className="r num" style={{ color: toneColor(h.chg) }}>
                {h.chg === 0 ? '±0.0' : (h.chg > 0 ? '+' : MINUS) + Math.abs(h.chg).toFixed(1)}
              </td>
              <td>
                <span
                  className="block h-[6px] bg-panel2"
                  role="meter"
                  aria-valuenow={h.pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${h.name} ${t('sở hữu')} ${h.pct.toFixed(1)}%`}
                >
                  <span
                    className="block h-full"
                    style={{ width: `${h.pct}%`, background: 'var(--sky)', opacity: 0.7 }}
                  />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ActionsTab({ actions }: { actions: CompanyData['actions'] }) {
  const t = useT()
  if (!actions.length) return <EmptyState title={t('Chưa có sự kiện doanh nghiệp')} />
  return (
    <ul>
      {actions.map((a) => (
        <li
          key={a.date + a.type}
          className="bd-b grid grid-cols-[84px_1fr_auto] items-center gap-3 py-3 last:border-0 sm:grid-cols-[96px_1fr_auto]"
        >
          <span className="num text-[12px] c-muted">{a.date}</span>
          <span className="min-w-0">
            <span className="block text-[14px]">{a.type}</span>
            <span className="text-[12px] c-muted">{a.detail}</span>
          </span>
          <Pill
            size="sm"
            color={
              a.status === 'Sắp tới'
                ? 'var(--gold)'
                : a.status === 'Hoàn tất'
                  ? 'var(--muted-foreground)'
                  : 'var(--sky)'
            }
          >
            {t(a.status)}
          </Pill>
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ peers */

/** Small local table (does not depend on features/analysis/StockTable). */
function PeerTable({
  self,
  peers,
  locked,
  quotaLocked,
  source,
}: {
  self: StockView
  peers: StockRow[]
  /** Peers the tier may not see (Gateway lockedRest). */
  locked: number
  /** The page's own analysis is quota-locked: no scores to rank it by. */
  quotaLocked: boolean
  /** meta.source of the page: 'db' rows ignore the client demo ticker. */
  source: string
}) {
  const t = useT()
  const { live } = useHm()
  const navigate = useNavigate()
  const rows = peerRows(self as StockRow, peers, quotaLocked)
  const lockedRow =
    locked > 0 ? (
      <div className="px-4 pb-4 md:px-5">
        <Locked
          rows={1}
          cols={4}
          benefit={t('Còn {n} mã cùng ngành ngoài VN30. Gói Pro mở toàn bộ nhóm ngành.').replace(
            '{n}',
            String(locked),
          )}
        />
      </div>
    ) : null
  if (!peers.length && lockedRow) return lockedRow
  if (!peers.length)
    return (
      <div className="px-4 pb-4 md:px-5">
        <EmptyState
          title={t('Chưa có mã cùng ngành')}
          desc={t('Hiện chưa có mã nào khác trong nhóm {sector} để so sánh.').replace(
            '{sector}',
            t(self.sector),
          )}
        />
      </div>
    )
  const go = (sym: string) =>
    void navigate({ to: '/dashboard/stocks/$symbol', params: { symbol: sym.toLowerCase() } })
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th>{t('Mã')}</th>
            <th className="r">{t('Giá')}</th>
            <th className="r">+/−</th>
            <th>{t('Giai đoạn')}</th>
            <th>{t('Kết luận')}</th>
            <th>{t('Hội tụ')}</th>
            <th className="r">Early</th>
            <th className="r">KL/TB20</th>
            <th>{t('6 nhà phân tích')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const isSelf = p.symbol === self.symbol
            const q = rowQuote(p, live[p.symbol], source)
            return (
              <tr
                key={p.symbol}
                className={cx(!isSelf && 'row-h cursor-pointer')}
                onClick={isSelf ? undefined : () => go(p.symbol)}
                aria-current={isSelf ? 'page' : undefined}
                style={isSelf ? { background: 'var(--sidebar-accent)' } : undefined}
              >
                <td>
                  {isSelf ? (
                    <span className="f-mono c-lime">{p.symbol}</span>
                  ) : (
                    <Link
                      to="/dashboard/stocks/$symbol"
                      params={{ symbol: p.symbol.toLowerCase() }}
                      className="f-mono hv-lime"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {p.symbol}
                    </Link>
                  )}{' '}
                  <TickerLogo symbol={p.symbol} />{' '}
                  <span className="f-mono text-micro c-subtle">{p.exchange}</span>
                </td>
                <td className="r num">{fmtP(q.p)}</td>
                <td className="r">
                  <Pct v={q.c} />
                </td>
                <td>
                  <StagePill s={p.stage} size="sm" />
                </td>
                <td>
                  <VerdictPill v={p.verdict} size="sm" />
                </td>
                <td>
                  <ScoreBar
                    value={p.convergence}
                    size="sm"
                    label={`${t('Điểm hội tụ')} ${p.symbol}`}
                  />
                </td>
                <td className="r num" style={{ color: scoreColor(p.early) }}>
                  {p.early}
                </td>
                <td className="r num c-muted">{p.volX.toFixed(2)}×</td>
                <td>
                  <HeatStrip scores={p.scores} missing={p.missingScores} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {lockedRow}
    </div>
  )
}
