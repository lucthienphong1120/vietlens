/**
 * Hero 3D desk (prototype TraderDesk3D). Lazy-loaded by ../HeroDesk so `three` is not in
 * the landing's critical path. Falls back to the 2D HeroCard if WebGL fails or the
 * context is lost.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useHm } from '../../../lib/hm-state'
import { useI18n } from '../../../lib/i18n'
import { prefersReducedMotion, usePalette } from '../../../lib/theme'
import { cx } from '../../../lib/format'
import { DESK_HEIGHT, DeskFrame, HeroCard } from '../HeroCard'
import { showcaseSector, type LandingData } from '../data'
import { rrgDomain } from '../film/model'
import { BEAT_COUNT, buildDeskScene, type DeskSceneApi } from './deskScene'
import type { PaintEnv } from './painters'

const NO_LIVE: Record<string, { p: number; c: number }> = {}

function fontStack(varName: string, fallback: string, generic: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(varName).trim()
  return `${v || fallback}, ${generic}`
}

export default function TraderDesk3D({ data }: { data: LandingData }) {
  // Live quotes only while streaming; otherwise the Gateway's close is the price.
  const { live: liveAll, freshEff } = useHm()
  const live = freshEff === 'realtime' ? liveAll : NO_LIVE
  const { t, lang } = useI18n()
  const pal = usePalette()
  // Client-only component (mounted after hydration), so reading the media query directly is safe.
  const [reduced] = useState(prefersReducedMotion)
  const sc = data.showcase
  const beats = useMemo(
    () =>
      lang === 'en'
        ? [
            {
              short: 'RRG',
              cap: `Read the RRG: ${t(showcaseSector(sc, data.sectors)?.name ?? 'ngành dẫn dắt')} is leading the wave`,
            },
            {
              short: 'Chart',
              cap:
                sc.pivot != null
                  ? `Check the ${sc.symbol} chart: pivot ${sc.pivot.toFixed(2)}, volume ${sc.volX.toFixed(2)}×`
                  : `Check the ${sc.symbol} chart: volume ${sc.volX.toFixed(2)}×`,
            },
            {
              short: 'Analysis desk',
              cap: `Read the Analysis desk: convergence ${sc.convergence}`,
            },
            { short: 'MacBook', cap: 'Wrap up on the MacBook: add to watchlist, set an alert' },
          ]
        : [
            {
              short: 'RRG',
              cap: `Nhìn RRG: ${showcaseSector(sc, data.sectors)?.name ?? 'ngành dẫn dắt'} đang dẫn sóng`,
            },
            {
              short: 'Biểu đồ',
              cap:
                sc.pivot != null
                  ? `Soi biểu đồ ${sc.symbol}: pivot ${sc.pivot.toFixed(2)}, khối lượng ${sc.volX.toFixed(2)}×`
                  : `Soi biểu đồ ${sc.symbol}: khối lượng ${sc.volX.toFixed(2)}×`,
            },
            { short: 'Bàn phân tích', cap: `Đọc Bàn phân tích: hội tụ ${sc.convergence}` },
            { short: 'MacBook', cap: 'Chốt trên MacBook: thêm watchlist, đặt cảnh báo' },
          ],
    [sc, lang],
  )
  const staticEnv = useMemo(() => {
    const watch = [
      ...data.rows.filter((r) => r.symbol === sc.symbol),
      ...data.rows
        .filter((r) => r.symbol !== sc.symbol && r.verdict === 'early')
        .sort((a, b) => b.early - a.early)
        .slice(0, 5),
    ]
    return {
      sc,
      sectors: data.sectors,
      focusSector: showcaseSector(sc, data.sectors)?.id,
      rrg: rrgDomain(data.sectors),
      watch,
      asOf: data.asOf,
    }
  }, [sc, data.asOf, data.rows, data.sectors])
  const mount = useRef<HTMLDivElement>(null)
  const api = useRef<DeskSceneApi | null>(null)
  const env = useRef<PaintEnv | null>(null)
  const fonts = useRef({ mono: 'monospace', head: 'sans-serif' })
  env.current = { ...staticEnv, pal, live, en: lang === 'en', ...fonts.current }
  const [beat, setBeat] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = mount.current
    if (!el) return
    fonts.current = {
      mono: fontStack('--font-app-mono', "'IBM Plex Mono'", 'ui-monospace, monospace'),
      head: fontStack('--font-app-heading', "'Space Grotesk'", 'sans-serif'),
    }
    try {
      api.current = buildDeskScene(el, {
        getEnv: () => ({ ...env.current!, ...fonts.current }),
        onBeat: setBeat,
        onLost: () => setFailed(true),
        reduced,
      })
    } catch {
      setFailed(true)
    }
    return () => {
      api.current?.dispose()
      api.current = null
    }
  }, [reduced])

  // theme change → repaint screens
  useEffect(() => {
    api.current?.invalidate()
  }, [pal, lang])

  if (failed) return <HeroCard data={data} />
  return (
    <DeskFrame asOf={data.asOf} label="BÀN LÀM VIỆC">
      <div
        ref={mount}
        className={cx('relative', DESK_HEIGHT, !reduced && 'cursor-crosshair')}
        role="img"
        aria-label={
          lang === 'en'
            ? `3D illustration: the Horsemoon horse in a suit sits before three monitors and a MacBook, looking in turn at the sector wave map, the ${sc.symbol} candlestick chart, the Analysis desk and the watchlist.`
            : `Minh hoạ 3D: chú ngựa Horsemoon mặc vest ngồi trước ba màn hình và một MacBook, lần lượt nhìn bản đồ sóng ngành, biểu đồ nến ${sc.symbol}, Bàn phân tích và watchlist.`
        }
        data-desk3d
      />
      <div className="pointer-events-none absolute bottom-3 left-3 z-[1] max-w-[calc(100%-24px)] sm:bottom-4 sm:left-4">
        <p
          key={beat}
          className="view-in bd text-[12px] sm:text-[13px]"
          style={{
            background: 'rgba(var(--bg-rgb),.86)',
            backdropFilter: 'blur(6px)',
            padding: '8px 12px',
          }}
          aria-live="polite"
        >
          <span className="num c-lime mr-2">{`${String(beat + 1).padStart(2, '0')}/${String(BEAT_COUNT).padStart(2, '0')}`}</span>
          {beats[beat]?.cap}
        </p>
      </div>
      {reduced && (
        <div
          className="absolute top-12 right-3 z-[1] flex gap-1"
          role="group"
          aria-label={t('Chọn màn hình')}
        >
          {beats.map((b, i) => (
            <button
              type="button"
              key={b.short}
              onClick={() => api.current?.setBeat(i)}
              aria-pressed={beat === i}
              className={cn(
                buttonVariants({ variant: beat === i ? 'default' : 'outline', size: 'sm' }),
                'f-mono !px-2 text-micro',
              )}
            >
              {b.short}
            </button>
          ))}
        </div>
      )}
    </DeskFrame>
  )
}
