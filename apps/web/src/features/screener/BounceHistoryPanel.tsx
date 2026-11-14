/**
 * Under the map: what this stock did 10 and 20 sessions after its past dips of a similar depth,
 * and the volume of the current move. Measurements of the past only (docs/14 §3, §6).
 */
import { useMemo } from 'react'
import { ErrorState, Panel } from '../../components/ui'
import { MINUS } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { bounceHistory, histBins, type Stats } from './bounceHistory'
import { fmtR } from './quick'
import { useDailyBars } from './useQuick'

const LIM = 0.2
const NBINS = 15 // odd, so one bin is centred on 0 and stays neutral
const W = 340
const H = 120
const PB = 18
const PT = 6
const MONO = { fontFamily: 'IBM Plex Mono, monospace' }

const pct = (v: number | null) => (v == null ? '—' : fmtR(v * 100))

/** Histogram of forward returns, bins clamped to ±20%; the bin centred on zero is neutral. */
function Hist({ xs, label }: { xs: number[]; label: string }) {
  const t = useT()
  const { bins, up, down } = histBins(xs, -LIM, LIM, NBINS)
  const max = Math.max(1, ...bins.map((b) => b.count))
  const bw = W / NBINS
  const zero = W / 2
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`${label}: N = ${xs.length}, ${up} ${t('tăng')}, ${down} ${t('giảm')}`}
      className="block h-auto w-full"
    >
      <line x1={0} x2={W} y1={H - PB} y2={H - PB} stroke="var(--line)" />
      <line x1={zero} x2={zero} y1={PT} y2={H - PB} stroke="var(--line)" strokeDasharray="3 3" />
      {bins.map(({ count: c, sign }, i) => {
        const h = (c / max) * (H - PB - PT)
        return (
          c > 0 && (
            <rect
              key={i}
              x={i * bw + 1}
              y={H - PB - h}
              width={bw - 2}
              height={h}
              fill={sign > 0 ? 'var(--lime)' : sign < 0 ? 'var(--coral)' : 'var(--subtle)'}
              opacity={0.85}
            />
          )
        )
      })}
      {[-LIM, 0, LIM].map((v) => (
        <text
          key={v}
          x={zero + (v / LIM) * (W / 2)}
          y={H - 4}
          fontSize={12}
          textAnchor={v < 0 ? 'start' : v > 0 ? 'end' : 'middle'}
          fill="var(--subtle)"
          style={MONO}
        >
          {v ? `${v < 0 ? MINUS : '+'}${LIM * 100}%` : '0'}
        </text>
      ))}
    </svg>
  )
}

function StatCol({ title, xs, stats }: { title: string; xs: number[]; stats: Stats }) {
  const t = useT()
  const rows: [string, string][] = [
    [t('TB'), pct(stats.avg)],
    [t('Trung vị'), pct(stats.median)],
    [t('% dương'), stats.pos == null ? '—' : `${Math.round(stats.pos * 100)}%`],
  ]
  return (
    <div>
      <div className="f-mono text-micro uppercase tracking-[0.08em] c-subtle mb-1">{title}</div>
      <Hist xs={xs} label={`${t('Phân bố')} ${title}`} />
      <dl className="mt-2 grid grid-cols-3 gap-2">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="f-mono text-micro uppercase tracking-[0.08em] c-subtle">{k}</dt>
            <dd className="num text-[15px]">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function BounceHistory({ symbol }: { symbol: string | null }) {
  const t = useT()
  const { bars, loading, failed } = useDailyBars(symbol)
  const h = useMemo(() => (bars ? bounceHistory(bars) : null), [bars])
  const n = h?.episodes.length ?? 0
  return (
    <Panel
      className="mb-3"
      eyebrow={t('LỊCH SỬ')}
      title={symbol ? `${symbol} · ${t('Các lần giảm sâu tương tự trước đây')}` : undefined}
      right={
        h && (
          <span className="f-mono text-micro c-subtle">
            {t('Đang giảm')} <span className="num text-[13px] c-fg">{pct(h.depth)}</span>
          </span>
        )
      }
    >
      {failed ? (
        <ErrorState text={t('Chưa tải được nến')} />
      ) : loading ? (
        <div className="f-mono py-6 text-center text-micro c-subtle">…</div>
      ) : !symbol || !h ? (
        <div className="py-6 text-center text-[12px] c-subtle">
          {t(symbol ? 'Chưa có nến cho mã này' : 'Chưa có mã nào để xem lịch sử')}
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="num text-[28px] c-fg">N = {n}</span>
            <span className="text-[12px] c-subtle">{t('lần có đủ 20 phiên sau đó')}</span>
            {n < 5 && (
              <span className="text-[12px]" style={{ color: 'var(--gold)' }}>
                {t('Ít mẫu (N < 5), số đo không đáng tin')}
              </span>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <StatCol
              title={t('Sau 10 phiên')}
              xs={h.episodes.map((e) => e.r10)}
              stats={h.stats10}
            />
            <StatCol
              title={t('Sau 20 phiên')}
              xs={h.episodes.map((e) => e.r20)}
              stats={h.stats20}
            />
          </div>
          <div className="bd-t mt-3 pt-3 text-[13px]">
            <span className="c-subtle">{t('KL hồi / KL giảm')}: </span>
            <span className="num">
              {h.vol.ratio == null ? '—' : `${h.vol.ratio.toFixed(2).replace('.', ',')}×`}
            </span>
            {h.vol.ratio != null && h.vol.rebound != null && (
              <span className="c-subtle">
                {' '}
                ({Math.round(h.vol.rebound).toLocaleString('vi-VN')} /{' '}
                {Math.round(h.vol.decline ?? 0).toLocaleString('vi-VN')})
              </span>
            )}
          </div>
          <p className="mt-2 text-[12px] c-subtle">
            {t(
              'Số đo quá khứ của chính mã này, không phải khuyến nghị. Lần giảm tương tự: độ sâu 21 phiên lệch ≤ 3 điểm %, mỗi đợt tính một lần, bỏ đợt có biến động giá một phiên > 15%.',
            )}
            {h.skipped > 0 &&
              ` ${t('Đã bỏ {n} đợt nghi sai giá điều chỉnh.').replace('{n}', String(h.skipped))}`}
          </p>
        </>
      )}
    </Panel>
  )
}
