/**
 * Hero preview card (prototype HeroCard): shown when WebGL is unavailable or the 3D
 * scene fails / loses its context. Numbers come from the landing loader + live quotes.
 */
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Disclaimer, Freshness, Pct, ScoreBar, VerdictPill } from '../../components/ui'
import { fmtIdx } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import type { LandingData } from './data'

const NO_LIVE: Record<string, { p: number; c: number }> = {}

/** Panel chrome shared by the 3D desk, its loading shell and the 2D card. */
export function DeskFrame({
  asOf,
  label,
  children,
}: {
  asOf: string
  label: string
  children: ReactNode
}) {
  const t = useT()
  return (
    <div className="hm-panel view-in relative overflow-hidden">
      <div className="bd-b bg-panel relative z-[1] flex h-10 items-center justify-between px-4">
        <span className="f-mono c-subtle text-micro tracking-[0.15em] whitespace-nowrap">
          {`${t('PHIÊN')} ${asOf}`}
          <span className="hidden sm:inline">{` · ${t(label)}`}</span>
        </span>
        <Freshness small closedAt={asOf} />
      </div>
      {children}
    </div>
  )
}

/** Same footprint as the 3D canvas so swapping in the scene causes no layout shift. */
export const DESK_HEIGHT = 'h-[320px] sm:h-[400px] xl:h-[460px]'

export function HeroCard({ data }: { data: LandingData }) {
  // Live quotes only while streaming; otherwise the Gateway's close is the price.
  const { live: liveAll, freshEff } = useHm()
  const live = freshEff === 'realtime' ? liveAll : NO_LIVE
  const t = useT()
  const vni = data.indices.find((x) => x.id === 'VNINDEX') ?? data.indices[0]
  // the showcase + the next strongest "Mua sớm" names
  const picks = [
    data.rows.find((r) => r.symbol === data.showcase.symbol),
    ...data.rows
      .filter((r) => r.symbol !== data.showcase.symbol && r.verdict === 'early')
      .sort((a, b) => b.early - a.early)
      .slice(0, 2),
  ].filter((r): r is NonNullable<typeof r> => !!r)
  return (
    <DeskFrame asOf={data.asOf} label="BẢN XEM TRƯỚC">
      <div className="grid grid-cols-2 gap-px p-4" style={{ background: 'var(--line)' }}>
        <div className="bg-panel p-3">
          <div className="f-mono c-subtle text-micro">{vni?.id ?? 'VNINDEX'}</div>
          <div className="num mt-1 text-[22px]">{vni ? fmtIdx(vni.value) : '—'}</div>
          {vni && <Pct v={vni.change} className="text-[11.5px]" />}
        </div>
        <div className="bg-panel p-3">
          <div className="f-mono c-subtle text-micro">{t('CHẾ ĐỘ THỊ TRƯỜNG')}</div>
          <div className="f-head c-lime mt-1 text-[19px] leading-tight">
            {data.regime ? t(data.regime.label) : '—'}
          </div>
          {!data.regime ? (
            <div className="num c-subtle mt-2 text-micro">
              {t('Chưa có dữ liệu chế độ thị trường')}
            </div>
          ) : data.regime.exposureLock ? (
            <div className="num c-subtle mt-2 text-micro">{t('Tỷ trọng cổ phiếu gợi ý')}</div>
          ) : (
            <>
              <div
                className="bg-panel2 mt-2 h-1.5"
                role="meter"
                aria-valuenow={data.regime.exposure}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${t('Tỷ trọng cổ phiếu gợi ý')}: ${data.regime.exposure}%`}
              >
                <div className="bg-lime h-full" style={{ width: `${data.regime.exposure}%` }} />
              </div>
              <div className="num c-subtle mt-1 text-micro">{`${t('Tỷ trọng')} ${data.regime.exposure}%`}</div>
            </>
          )}
        </div>
      </div>
      <div className="px-4 pb-2">
        <div className="f-mono c-subtle mb-1 text-micro tracking-[0.12em]">
          {t('CƠ HỘI CÓ KẾ HOẠCH')}
        </div>
        {picks.map((s) => (
          <Link
            key={s.symbol}
            to="/dashboard/stocks/$symbol"
            params={{ symbol: s.symbol.toLowerCase() }}
            className="bd-b row-h grid h-11 w-full grid-cols-[52px_1fr_auto_auto] items-center gap-3 text-left last:border-0"
          >
            <span className="f-mono text-[13px]">{s.symbol}</span>
            <span>
              <VerdictPill v={s.verdict} size="sm" />
            </span>
            <ScoreBar value={s.convergence} size="sm" label={`${t('Hội tụ')} ${s.symbol}`} />
            <Pct v={live[s.symbol]?.c ?? s.change} className="w-[56px] text-right text-[11.5px]" />
          </Link>
        ))}
      </div>
      <div className="bd-t flex h-10 items-center justify-between px-4">
        <Disclaimer />
        <span className="f-mono c-subtle text-micro">{t('Dữ liệu minh hoạ')}</span>
      </div>
    </DeskFrame>
  )
}
