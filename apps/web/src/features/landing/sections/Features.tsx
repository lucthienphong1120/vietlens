/**
 * Three live screens the story did not show: the early-buy radar, the market regime and the
 * alerts. (The sector map lives in the story above; the real chart is one link away.)
 */
import { useRef, type CSSProperties, type ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { Pct, ScoreBar } from '../../../components/ui'
import { ALL_CHANNELS, PHASES } from '../../../lib/domain'
import { ChannelIcon } from '../../alerts/ChannelIcon'
import { cx, fmtIdx, fmtP } from '../../../lib/format'
import { useI18n } from '../../../lib/i18n'
import type { LandingData } from '../data'
import { SectionTitle } from '../motion/Kinetic'
import { useInView, usePointerVars, useTilt } from '../motion/useScrub'
import { DIAL_ORDER, RegimeDial } from './RegimeDial'

/** Example alerts derived from the landing data (no mock list). */
function exampleAlerts(data: LandingData, t: (vi: string) => string, en: boolean) {
  const sc = data.showcase
  const out: { title: string; body: string; tone: string }[] = []
  if (sc.pivot != null && sc.price > sc.pivot)
    out.push({
      title: `${sc.symbol} ${t('vượt pivot')} ${fmtP(sc.pivot)}`,
      body: en
        ? `Volume ${sc.volX.toFixed(2)}×: the "Volume breakout" condition is met.`
        : `Khối lượng ${sc.volX.toFixed(2)}×: điều kiện "Breakout có khối lượng" đã thoả.`,
      tone: 'lime',
    })
  const improving = data.sectors.find((s) => s.phase === 'improving')
  if (improving)
    out.push({
      title: `${t(improving.name)} ${t('chuyển pha')} ${t(PHASES.improving.label)}`,
      body: t('RS-Momentum vượt 100, sức mạnh tương đối đang cải thiện.'),
      tone: 'gold',
    })
  const weak = data.rows.find((r) => r.verdict === 'out')
  if (weak)
    out.push({
      title: `${weak.symbol} ${t('chuyển sang')} ${t(weak.stage)}`,
      body: t('Mã trong watchlist của bạn: xem lại luận điểm.'),
      tone: 'coral',
    })
  return out
}

/**
 * Panel with a pointer-following light that also leans toward the pointer; gets `in` once
 * visible so inner motion can start.
 */
function SpotTile({
  title,
  className,
  children,
}: {
  title: string
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  usePointerVars(ref)
  useTilt(ref)
  const seen = useInView(ref)
  return (
    <article
      ref={ref}
      data-spot
      className={cx(
        'spot hm-panel relative flex min-w-0 flex-col p-5 md:p-7',
        seen && 'in',
        className,
      )}
    >
      <h3 className="f-head text-[21px] leading-tight tracking-[-0.035em] md:text-[24px]">
        {title}
      </h3>
      <div className="mt-5 min-w-0 flex-1">{children}</div>
    </article>
  )
}

export function Features({ data }: { data: LandingData }) {
  const { t, lang } = useI18n()
  const en = lang === 'en'
  const radarTop = data.rows
    .slice()
    .sort((a, b) => b.early - a.early)
    .slice(0, 5)
  const alerts = exampleAlerts(data, t, en)
  const regime = data.regime
  // VNINDEX leads by name; the order the Gateway sends the indices in is not a contract
  const lead = data.indices.find((ix) => ix.id === 'VNINDEX') ?? data.indices[0]
  const others = data.indices.filter((ix) => ix !== lead)

  return (
    <section
      id="features"
      className="bd-t mx-auto max-w-[1320px] scroll-mt-20 px-5 py-20 md:px-8 md:py-28"
    >
      <SectionTitle
        title={t('Bên trong Horsemoon.')}
        desc={
          en
            ? `The three screens below are running on figures from the ${data.asOf} session.`
            : `Ba màn hình dưới đây đang chạy bằng số liệu phiên ${data.asOf}.`
        }
      />
      <div className="mt-12 grid grid-cols-12 gap-3">
        <SpotTile
          title={t('Radar mua sớm: năm mã điểm Early cao nhất')}
          className="col-span-12 lg:col-span-7"
        >
          <div
            className="scroll-thin overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label={t('Radar mua sớm: năm mã điểm Early cao nhất')}
          >
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">{t('Mã')}</th>
                  <th scope="col" className="r">
                    {t('Cách pivot')}
                  </th>
                  <th scope="col" className="r">
                    {t('KL')}
                  </th>
                  <th scope="col">Early</th>
                </tr>
              </thead>
              <tbody>
                {radarTop.map((s, i) => (
                  <tr key={s.symbol} className="casc" style={{ '--i': i } as CSSProperties}>
                    <td className="f-mono">{s.symbol}</td>
                    <td className="r">{s.pivotDist != null && <Pct v={s.pivotDist} />}</td>
                    <td className="r num c-muted">{`${s.volX.toFixed(2)}×`}</td>
                    <td>
                      <ScoreBar value={s.early} size="sm" label={`Early ${s.symbol}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="c-muted mt-5 max-w-[60ch] text-[13.5px] leading-relaxed">
            {t(
              'Cách pivot là khoảng cách từ giá hiện tại tới pivot. KL là khối lượng phiên gần nhất so với trung bình 20 phiên.',
            )}
          </p>
        </SpotTile>

        {/* a strip under the two tiles: the regime on a dial, the index, what it allows and why */}
        <SpotTile title={t('Thị trường cho phép bao nhiêu?')} className="col-span-12 lg:order-last">
          <div className="rg grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center">
            {regime ? (
              <div className="rg-dial">
                {DIAL_ORDER.includes(regime.key) && <RegimeDial regime={regime.key} />}
                <div className="f-head mt-3 text-[34px] leading-none tracking-[-0.04em]">
                  {t(regime.label)}
                </div>
                <div className="f-mono c-muted mt-2 text-[11.5px]">
                  {t('Chế độ thị trường hôm nay')}
                </div>
              </div>
            ) : (
              <p className="c-muted text-[13.5px]">{t('Chưa có dữ liệu chế độ thị trường')}</p>
            )}
            {lead && (
              <div className="rg-index">
                <div className="f-mono c-muted text-[11.5px] tracking-[0.1em]">{lead.id}</div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-4">
                  <span data-index={lead.id} className="rg-value f-head">
                    {fmtIdx(lead.value)}
                  </span>
                  <Pct v={lead.change} className="text-[17px]" />
                </div>
                {others.length > 0 && (
                  <ul
                    className="bd-t mt-5 space-y-1.5 pt-4 text-[12.5px]"
                    aria-label={t('Các chỉ số khác')}
                  >
                    {others.map((ix) => (
                      <li key={ix.id} className="flex items-baseline justify-between gap-3">
                        <span className="f-mono c-muted">{ix.id}</span>
                        <span className="num">
                          {fmtIdx(ix.value)} <Pct v={ix.change} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {regime && (
              <div className="rg-allow">
                {regime.exposureLock ? (
                  <p className="c-muted flex items-start gap-2.5 text-[13.5px] leading-relaxed">
                    <Lock size={14} className="c-lime mt-[3px] shrink-0" aria-hidden />
                    {t('Tỷ trọng cổ phiếu gợi ý')}
                  </p>
                ) : (
                  <div>
                    <div
                      className="bg-panel2 bd h-2.5"
                      role="meter"
                      aria-valuenow={regime.exposure}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${t('Tỷ trọng cổ phiếu gợi ý')}: ${regime.exposure}%`}
                    >
                      <div
                        className="bg-lime ft-meter h-full"
                        style={{ width: `${regime.exposure}%` }}
                      />
                    </div>
                    <div className="num c-muted mt-2 flex justify-between text-[12px]">
                      <span>{t('Tỷ trọng cổ phiếu')}</span>
                      <span className="c-lime">{`${regime.exposure}%`}</span>
                    </div>
                  </div>
                )}
                {regime.reasons.length > 0 && (
                  <ul className="mt-5 space-y-1.5 text-[12.5px]">
                    {regime.reasons.slice(0, 5).map((r) => (
                      <li key={r.k} className="flex justify-between gap-3">
                        <span className="c-muted">{t(r.k)}</span>
                        <span className="num">{r.v}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </SpotTile>

        <SpotTile title={t('Cảnh báo khi có thay đổi')} className="col-span-12 lg:col-span-5">
          <p className="c-muted max-w-[44ch] text-[13.5px] leading-relaxed">
            {en
              ? `These alerts come from the ${data.asOf} session data. You pick the channel.`
              : `Các cảnh báo này lấy từ dữ liệu phiên ${data.asOf}. Bạn chọn kênh nhận.`}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {ALL_CHANNELS.map((c) => (
              <ChannelIcon key={c} channel={c} />
            ))}
          </div>
          {alerts.length > 0 && (
            <ul className="bd-t mt-5">
              {alerts.map((a, i) => (
                <li
                  key={a.title}
                  className="alr bd-b flex items-start gap-3 py-3.5 last:border-0"
                  style={{ '--i': i } as CSSProperties}
                >
                  <span
                    aria-hidden
                    className="mt-[7px] h-2 w-2 shrink-0"
                    style={{ background: `var(--${a.tone})` }}
                  />
                  <div className="min-w-0">
                    <div className="text-[13.5px]">{a.title}</div>
                    <div className="c-muted mt-0.5 text-[13px]">{a.body}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SpotTile>
      </div>
    </section>
  )
}
