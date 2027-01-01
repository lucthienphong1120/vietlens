/**
 * Tổng quan (/dashboard), prototype §7.1 `Overview`: one row of index cards + 11 panels
 * (Regime · VNINDEX 6T · Thay đổi hôm nay · Top 10 tăng đột biến · Top 10 giảm mạnh · Heatmap · Độ rộng · Cơ hội · Khối ngoại/tự doanh · Market Brief · Tin).
 * Data: route loader → `getOverview()` server fn → Gateway /internal/v1/overview. A block listed in `meta.missing` renders
 * ErrorState with retry (router.invalidate) and the rest of the page keeps working.
 */
import type { ReactNode } from 'react'
import { getRouteApi, useRouter } from '@tanstack/react-router'
import {
  EmptyState,
  ErrorState,
  Freshness,
  PageTitle,
  Panel,
  Skeleton,
  SkeletonBlock,
} from '../../components/ui'
import { IndexChart } from '../../components/charts/IndexChart'
import { NewsPanel } from '../news/NewsPanel'
import { SESSIONS, type SessionKey } from '../../lib/domain'
import { useApp } from '../../lib/AppProvider'
import { translate, useI18n, useT, type Lang } from '../../lib/i18n'
import { useHm } from '../../lib/hm-state'
import { emptyWorkspace } from '../../lib/workspace'
import { fmtIdx, fmtPct, fmtSigned } from '../../lib/format'
import type { OverviewView } from '../../lib/market/types'
import { MoversPanel, moversCopy } from './Movers'
import { Opportunities } from './Opportunities'
import { ChangesPanel } from './Changes'
import {
  BreadthBody,
  BriefList,
  FlowsPanel,
  HeatmapLegend,
  IndexCard,
  RegimePanel,
  SectorHeatmap,
  breadthTitle,
} from './panels'

const route = getRouteApi('/dashboard/')

/** Static class names so Tailwind sees them. */
const INDEX_COLS: Record<number, string> = {
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-5',
  6: 'lg:grid-cols-6',
}

const WEEKDAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy']
const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
/** yyyy-mm-dd in Asia/Ho_Chi_Minh. */
function vnToday(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
}

/** "Thứ Năm, 05 tháng 11 · Đã đóng cửa" from meta.asOf (or today in session) + the live session (09 §2.2). */
function sessionEyebrow(asOf: string, session: SessionKey, lang: Lang) {
  // Any session but `closed` means today is a trading day: date the line today, not the last close.
  const day0 = session === 'closed' ? asOf : vnToday()
  const [y, m, d] = day0.slice(0, 10).split('-').map(Number)
  const wd = y && m && d ? new Date(Date.UTC(y, m - 1, d)).getUTCDay() : 0
  const dd = String(d).padStart(2, '0')
  const day =
    y && m && d
      ? translate(lang, '{wd}, {dd} tháng {m}')
          .replace('{wd}', translate(lang, WEEKDAYS[wd]))
          .replace('{dd}', dd)
          .replace('{m}', String(m))
          .replace('{mon}', MONTHS_EN[m - 1])
      : day0
  return `${day} · ${translate(lang, SESSIONS[session].label.replace('Đang giao dịch · ', ''))}`
}

/** D6: display name, or "Chào bạn" when empty (the workspace placeholder counts as empty). */
function useGreeting() {
  const app = useApp()
  const { lang } = useI18n()
  const raw = (app.profile?.name || app.data.settings.name || '').trim()
  const name = raw === emptyWorkspace().settings.name ? '' : translate(lang, raw)
  return name
    ? translate(lang, 'Chào {name}, bắt nhịp nhé.').replace('{name}', name)
    : translate(lang, 'Chào bạn, bắt nhịp nhé.')
}

/** One-sentence market read composed from the data (no hard-coded copy). */
function marketSummary(o: OverviewView, lang: Lang, hasRegime: boolean): string | undefined {
  const vni = o.indices.find((i) => i.id === 'VNINDEX') ?? o.indices[0]
  if (!vni) return undefined
  const parts: string[] = []
  const byForeign = [...o.sectors].sort((a, b) => b.foreignNet - a.foreignNet)
  const top = byForeign.filter((s) => s.foreignNet > 0).slice(0, 2)
  const worst = byForeign[byForeign.length - 1]
  const move = hasRegime
    ? vni.change > 0
      ? '{index} tăng {pct} về {value} điểm, chế độ thị trường: {regime}.'
      : vni.change < 0
        ? '{index} giảm {pct} về {value} điểm, chế độ thị trường: {regime}.'
        : '{index} đứng giá {pct} về {value} điểm, chế độ thị trường: {regime}.'
    : vni.change > 0
      ? '{index} tăng {pct} về {value} điểm.'
      : vni.change < 0
        ? '{index} giảm {pct} về {value} điểm.'
        : '{index} đứng giá {pct} về {value} điểm.'
  parts.push(
    translate(lang, move)
      .replace('{index}', vni.id)
      .replace('{pct}', fmtPct(vni.change).replace(/^[+−±]/, ''))
      .replace('{value}', fmtIdx(vni.value))
      .replace('{regime}', translate(lang, o.regime.label)),
  )
  if (top.length) {
    const into =
      top.length > 1
        ? translate(lang, '{a} và {b}')
            .replace('{a}', translate(lang, top[0].name))
            .replace('{b}', translate(lang, top[1].name))
        : translate(lang, top[0].name)
    parts.push(
      worst && worst.foreignNet < 0
        ? translate(
            lang,
            'Dòng tiền dồn vào {sectors}, còn {sector} bị khối ngoại bán ròng {amount}.',
          )
            .replace('{sectors}', into)
            .replace('{sector}', translate(lang, worst.name))
            .replace('{amount}', fmtSigned(worst.foreignNet, translate(lang, ' tỷ')).slice(1))
        : translate(lang, 'Dòng tiền dồn vào {sectors}.').replace('{sectors}', into),
    )
  }
  return parts.join(' ')
}

function BlockError({
  title,
  eyebrow,
  className,
  lines = 4,
}: {
  title: ReactNode
  eyebrow: string
  className?: string
  lines?: number
}) {
  const router = useRouter()
  const t = useT()
  return (
    <Panel
      className={className}
      eyebrow={t(eyebrow)}
      title={typeof title === 'string' ? t(title) : title}
      right={<Freshness state="down" small />}
    >
      <ErrorState onRetry={() => void router.invalidate()} lines={lines} />
    </Panel>
  )
}

export function OverviewPage() {
  const { data: o, meta } = route.useLoaderData()
  const { session } = useHm()
  const router = useRouter()
  const greeting = useGreeting()
  const { lang, t } = useI18n()
  const miss = new Set(meta.missing)
  const retry = () => void router.invalidate()

  // % change of the chart's own last session: the series is daily closes, the index card is live.
  const [prevClose, lastClose] = o.vnindex.slice(-2).map((p) => p.v)
  const seriesChange =
    lastClose != null && prevClose ? (lastClose / prevClose - 1) * 100 : undefined
  const ftd = o.ftdIndex >= 0 ? o.vnindex[o.ftdIndex] : undefined
  const lastV = o.vnindex[o.vnindex.length - 1]
  const sinceFtd = ftd && lastV ? (lastV.v / ftd.v - 1) * 100 : null
  const closedAt = `${meta.asOf.slice(8, 10)}/${meta.asOf.slice(5, 7)}`

  return (
    <>
      <PageTitle
        eyebrow={sessionEyebrow(meta.asOf, session, lang)}
        title={greeting}
        desc={marketSummary(o, lang, !miss.has('regime'))}
      />
      {miss.has('stale') && (
        <p role="status" className="hm-panel mb-3 px-4 py-3 text-[13px] c-gold">
          {t(
            'Dữ liệu cuối ngày chưa cập nhật phiên gần nhất. Các số liệu bên dưới có thể là của phiên trước.',
          )}
        </p>
      )}
      <div className="grid grid-cols-12 gap-3">
        {miss.has('indices') ? (
          <div className="hm-panel col-span-12 p-4">
            <ErrorState text={t('Chưa tải được chỉ số')} onRetry={retry} lines={2} />
          </div>
        ) : (
          // One row for every index the Gateway sends (5 today), whatever the count.
          <div
            className={`col-span-12 grid grid-cols-2 gap-3 sm:grid-cols-3 ${INDEX_COLS[o.indices.length] ?? 'lg:grid-cols-5'} [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1`}
          >
            {o.indices.map((ix) => (
              <IndexCard key={ix.id} ix={ix} />
            ))}
          </div>
        )}

        {miss.has('regime') ? (
          <BlockError
            className="col-span-12 lg:col-span-5"
            eyebrow="01 / CHẾ ĐỘ THỊ TRƯỜNG"
            title="Chế độ thị trường"
            lines={6}
          />
        ) : (
          <RegimePanel r={o.regime} closedAt={closedAt} className="col-span-12 lg:col-span-5" />
        )}

        {miss.has('vnindex') ? (
          <BlockError
            className="col-span-12 lg:col-span-7"
            eyebrow="02 / VNINDEX 6 THÁNG"
            title="Diễn biến VNINDEX"
            lines={6}
          />
        ) : (
          <Panel
            className="col-span-12 lg:col-span-7"
            eyebrow={t('02 / VNINDEX 6 THÁNG')}
            title={
              ftd
                ? `${t('Nhịp điều chỉnh đã kết thúc vào')} ${ftd.d}`
                : t('Diễn biến VNINDEX 6 tháng')
            }
            right={<Freshness small closedAt={closedAt} />}
          >
            {o.vnindex.length > 1 ? (
              <IndexChart
                data={o.vnindex}
                marker={o.ftdIndex}
                height={290}
                asOf={meta.asOf}
                change={seriesChange}
              />
            ) : (
              <EmptyState
                title={t('Chưa có dữ liệu chỉ số')}
                desc={t('Chuỗi giá VNINDEX sẽ hiển thị sau phiên giao dịch đầu tiên.')}
              />
            )}
            {ftd && sinceFtd != null && (
              <p className="mt-3 text-[13px] leading-relaxed c-muted">
                {t(
                  'Follow-through day là phiên tăng mạnh với khối lượng lớn, xuất hiện từ ngày thứ 4 của nỗ lực hồi phục, tín hiệu xác nhận xu hướng tăng mới.',
                )}{' '}
                {t(sinceFtd >= 0 ? 'Kể từ {d} chỉ số tăng' : 'Kể từ {d} chỉ số giảm').replace(
                  '{d}',
                  ftd.d,
                )}{' '}
                <span
                  className="num"
                  style={{ color: sinceFtd >= 0 ? 'var(--lime)' : 'var(--coral)' }}
                >
                  {fmtPct(sinceFtd, 1)}
                </span>
                .
              </p>
            )}
          </Panel>
        )}

        {miss.has('changes') || !o.changes ? (
          <BlockError
            className="col-span-12"
            eyebrow="ĐỔI KẾT LUẬN & BREAKOUT"
            title="Thay đổi hôm nay"
            lines={5}
          />
        ) : (
          <ChangesPanel
            changes={o.changes}
            isToday={o.changes.d === vnToday()}
            className="col-span-12"
          />
        )}

        {/* Movers come from the same universe load as Cơ hội, so they share its missing flag. */}
        {(['up', 'down'] as const).map((kind) =>
          miss.has('opportunities') ? (
            <BlockError
              key={kind}
              className="col-span-12 lg:col-span-6"
              eyebrow={moversCopy(kind).eyebrow}
              title={moversCopy(kind).title}
              lines={6}
            />
          ) : (
            <MoversPanel
              key={kind}
              kind={kind}
              rows={kind === 'up' ? o.gainers : o.losers}
              closedAt={closedAt}
              className="col-span-12 lg:col-span-6"
            />
          ),
        )}

        {miss.has('sectors') ? (
          <BlockError
            className="col-span-12"
            eyebrow="03 / BẢN ĐỒ NHIỆT NGÀNH"
            title="Dòng tiền đang ở đâu"
            lines={5}
          />
        ) : (
          <Panel
            className="col-span-12"
            eyebrow={t('03 / BẢN ĐỒ NHIỆT NGÀNH')}
            title={t('Dòng tiền đang ở đâu')}
            right={
              <span className="f-mono hidden text-micro c-subtle sm:inline">
                {t('Bấm ô để mở Sóng ngành')}
              </span>
            }
          >
            {o.sectors.length ? (
              <>
                <SectorHeatmap sectors={o.sectors} />
                <HeatmapLegend />
              </>
            ) : (
              <EmptyState
                title={t('Chưa có điểm ngành')}
                desc={t('Điểm sóng ngành được tính lại sau mỗi phiên.')}
              />
            )}
          </Panel>
        )}

        {miss.has('breadth') ? (
          <BlockError
            className="col-span-12 lg:col-span-4"
            eyebrow="04 / ĐỘ RỘNG THỊ TRƯỜNG"
            title="Độ rộng thị trường"
            lines={5}
          />
        ) : (
          <Panel
            className="col-span-12 lg:col-span-4"
            eyebrow={t('04 / ĐỘ RỘNG THỊ TRƯỜNG')}
            title={t(breadthTitle(o.breadth))}
          >
            <BreadthBody b={o.breadth} />
          </Panel>
        )}

        {miss.has('opportunities') ? (
          <BlockError
            className="col-span-12 lg:col-span-8"
            eyebrow="05 / CƠ HỘI CÓ KẾ HOẠCH"
            title="Cơ hội hôm nay"
            lines={6}
          />
        ) : (
          <Opportunities rows={o.opportunities} className="col-span-12 lg:col-span-8" />
        )}

        {miss.has('sectors') || miss.has('flows') ? (
          <BlockError
            className="col-span-12"
            eyebrow="06 / DÒNG TIỀN KHỐI NGOẠI & TỰ DOANH"
            title="Tổ chức đang mua gì"
            lines={6}
          />
        ) : (
          <FlowsPanel sectors={o.sectors} className="col-span-12" />
        )}

        {miss.has('brief') ? (
          <BlockError
            className="col-span-12 lg:col-span-5"
            eyebrow="07 / MARKET BRIEF 08:15"
            title="Điều cần biết trước giờ mở cửa"
            lines={5}
          />
        ) : (
          <Panel
            className="col-span-12 lg:col-span-5"
            eyebrow={t('07 / MARKET BRIEF 08:15')}
            title={
              o.brief.length
                ? `${o.brief.length} ${t('điều cần biết trước giờ mở cửa')}`
                : t('Điều cần biết trước giờ mở cửa')
            }
          >
            {o.brief.length ? (
              <BriefList items={o.brief} />
            ) : (
              <EmptyState
                title={t('Market Brief chưa phát hành')}
                desc={t('Bản tóm tắt được gửi lúc 08:15 mỗi ngày giao dịch.')}
              />
            )}
          </Panel>
        )}

        <NewsPanel
          className="col-span-12 lg:col-span-7"
          items={o.news}
          error={miss.has('news')}
          closedAt={closedAt}
          onRetry={retry}
        />
      </div>
    </>
  )
}

/** Route pendingComponent: same grid, skeleton blocks. */
export function OverviewSkeleton() {
  const t = useT()
  const block = (className: string, lines: number) => (
    <div className={`hm-panel p-4 md:p-5 ${className}`}>
      <Skeleton h={10} w={120} className="mb-3" />
      <SkeletonBlock lines={lines} />
    </div>
  )
  return (
    <div aria-busy="true" aria-label={t('Đang tải Tổng quan')}>
      <div className="mb-6 md:mb-8">
        <Skeleton h={10} w={220} />
        <Skeleton h={44} w="60%" className="mt-4" />
        <Skeleton h={14} w="70%" className="mt-4" />
      </div>
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-12 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="hm-panel p-4">
              <Skeleton h={10} w={70} />
              <Skeleton h={24} w="60%" className="mt-3" />
              <Skeleton h={10} w="80%" className="mt-3" />
            </div>
          ))}
        </div>
        {block('col-span-12 lg:col-span-5', 8)}
        {block('col-span-12 lg:col-span-7', 8)}
        {block('col-span-12', 6)}
        {block('col-span-12 lg:col-span-6', 6)}
        {block('col-span-12 lg:col-span-6', 6)}
        {block('col-span-12', 6)}
        {block('col-span-12 lg:col-span-4', 5)}
        {block('col-span-12 lg:col-span-8', 6)}
        {block('col-span-12', 6)}
        {block('col-span-12 lg:col-span-5', 5)}
        {block('col-span-12 lg:col-span-7', 6)}
      </div>
    </div>
  )
}
