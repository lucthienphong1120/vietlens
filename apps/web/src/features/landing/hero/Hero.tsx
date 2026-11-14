/** First screen "the observatory": sky of sector tides, a pointer-aware moon, the headline. */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { ArrowDown, ArrowRight, Check, ShieldCheck } from 'lucide-react'
import { PHASES, PHASE_ORDER } from '../../../lib/domain'
import { useI18n } from '../../../lib/i18n'
import type { SectorWave, StockRow } from '../../../lib/market/types'
import type { LandingData } from '../data'
import { KineticLines } from '../motion/Kinetic'
import { clamp01, damp, easeOut, fmtCount, lerp } from '../motion/math'
import { MoonPhase, type MoonHandle } from '../motion/MoonPhase'
import { useInView, useScrub } from '../motion/useScrub'
import { StartLink, scrollToId, useReducedMotion } from '../primitives'
import { OrbCanvas } from './OrbCanvas'
import { SkyCanvas } from './SkyCanvas'

// The page opens on a young crescent; the story fills it and the finale completes it.
const PHASE0 = 0.04
const PHASE1 = 0.3
const INTRO = 1.6

const stagger = (i: number) => ({ '--i': i }) as CSSProperties
/** Stable empty list so the sky effect does not restart on every render without data. */
const NO_SECTORS: SectorWave[] = []
const NO_ROWS: StockRow[] = []

export function Hero({ data }: { data: LandingData | null }) {
  const { t, lang } = useI18n()
  const reduced = useReducedMotion()
  const ref = useRef<HTMLElement>(null)
  const moonBox = useRef<HTMLDivElement>(null)
  const moon = useRef<MoonHandle>(null)
  const calm = useRef(0)
  /** x of the moon's centre in sky pixels: the tides swell under it. */
  const moonX = useRef<number | null>(null)
  const live = useInView(ref, { once: false, margin: '0px' })

  useScrub(ref, {
    mode: 'exit',
    damping: 10,
    onUpdate: (p) => {
      calm.current = clamp01(p / 0.55)
    },
  })

  // Moon: grows from a crescent on load; a fine pointer slides the lit side. One rAF loop.
  useEffect(() => {
    const hero = ref.current
    const box = moonBox.current
    if (!hero || !box) return
    // measured on resize only; the pointer shift is added arithmetically per frame
    let restX: number | null = null
    let shift = 0
    const place = () => {
      const h = hero.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      restX = b.width ? b.left - h.left + b.width / 2 - shift : null
      moonX.current = restX == null ? null : restX + shift
    }
    const ro = new ResizeObserver(place)
    ro.observe(hero)
    if (reduced) {
      // settled frame: the resting crescent, no parallax
      moon.current?.set(PHASE1)
      box.style.removeProperty('--mx')
      place()
      return () => ro.disconnect()
    }
    const fine = !!window.matchMedia?.('(pointer: fine)').matches
    let raf = 0
    let last = 0
    let age = 0
    let off = 0
    let target = 0
    const render = () => {
      const base = lerp(PHASE0, PHASE1, easeOut(age / INTRO))
      moon.current?.set(base + off)
      shift = -off * 70
      box.style.setProperty('--mx', `${shift.toFixed(2)}px`)
      if (restX != null) moonX.current = restX + shift
    }
    const frame = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60
      last = now
      age += dt
      off = damp(off, target, 5, dt)
      render()
      if (age < INTRO || off !== target) raf = requestAnimationFrame(frame)
      else raf = last = 0
    }
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }
    const move = (e: PointerEvent) => {
      const r = hero.getBoundingClientRect()
      target = ((e.clientX - r.left) / r.width - 0.5) * 0.3
      kick()
    }
    const leave = () => {
      target = 0
      kick()
    }
    kick()
    if (fine) {
      hero.addEventListener('pointermove', move)
      hero.addEventListener('pointerleave', leave)
    }
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      hero.removeEventListener('pointermove', move)
      hero.removeEventListener('pointerleave', leave)
    }
  }, [reduced])

  // tickers inside the orb: the showcase, then the VN30 names people know, then the rest
  const orbRows = useMemo(() => {
    const rows = data?.rows ?? NO_ROWS
    return [...rows.slice(0, 1), ...rows.slice(1).filter((r) => r.vn30), ...rows.slice(1)]
  }, [data])
  const nSectors = data?.sectors.length ?? 0
  // exact match only: another sector is never presented as the showcase's
  const lead = data?.sectors.find((s) => s.id === data.showcase.sectorId)
  return (
    <section ref={ref} data-hero data-live={live || undefined} className="hero">
      <SkyCanvas
        sectors={data?.sectors ?? NO_SECTORS}
        showcaseId={lead?.id ?? null}
        calm={calm}
        pullX={moonX}
      />
      <div className="hero-inner mx-auto w-full max-w-[1320px] px-5 md:px-8">
        <div ref={moonBox} className="hero-moon" aria-hidden="true">
          <div className="hero-moon-in">
            <div className="hero-halo" />
            <svg className="hero-orbits" viewBox="-100 -100 200 200" focusable="false">
              <g className="hero-orbit a">
                <ellipse rx="92" ry="36" transform="rotate(-24)" />
                <circle cx="-84" cy="-12" r="1.6" transform="rotate(-24)" />
              </g>
              <g className="hero-orbit b">
                <ellipse rx="78" ry="62" strokeDasharray="1.5 3.5" transform="rotate(18)" />
                <circle cx="0" cy="62" r="1.4" transform="rotate(18)" />
              </g>
            </svg>
            <OrbCanvas rows={orbRows} />
            <MoonPhase ref={moon} phase={PHASE1} className="hero-disc" />
            <div className="hero-glass hm-dot" />
          </div>
        </div>

        <div className="hero-copy">
          <KineticLines
            as="h1"
            when="load"
            delay={120}
            className="lp-h1 f-head text-[48px] leading-[0.98] sm:text-[76px] xl:text-[96px]"
            lines={[
              t('Đọc thị trường'),
              <>
                <span className="c-lime">{t('trước khi')}</span> {t('nó chạy.')}
              </>,
            ]}
          />
          <p
            className="hero-in c-muted mt-7 max-w-[56ch] text-[16px] leading-relaxed sm:text-[18px]"
            style={stagger(0)}
          >
            {t(
              'Horsemoon là công cụ phân tích cổ phiếu Việt Nam. Nó xem tiền đang chảy về ngành nào, tìm cổ phiếu khỏe nhất trong ngành đó, rồi chỉ ra chỗ mua và chỗ phải dừng nếu bạn sai.',
            )}{' '}
            <span className="c-fg">{t('Kết luận nào cũng kèm lý do.')}</span>
          </p>
          <div className="hero-in mt-8 flex flex-wrap items-center gap-3" style={stagger(1)}>
            <StartLink className={cn(buttonVariants(), '!h-12 !px-5 !text-[13px]')}>
              {t('Bắt đầu miễn phí')} <ArrowRight size={14} aria-hidden />
            </StartLink>
            {/* the method section exists only with market data */}
            {data && (
              <button
                type="button"
                data-cta="how"
                className={cn(buttonVariants({ variant: 'outline' }), '!h-12 !px-5 !text-[13px]')}
                onClick={() => scrollToId('method')}
              >
                {t('Xem cách hoạt động')} <ArrowDown size={14} aria-hidden />
              </button>
            )}
          </div>
          <ul
            className="hero-in f-mono c-muted mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[12px]"
            style={stagger(2)}
          >
            <li className="flex items-center gap-2">
              <Check size={13} className="c-lime" aria-hidden />
              {t('Miễn phí để bắt đầu · không cần thẻ')}
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck size={13} className="c-lime" aria-hidden />
              {t('Không đặt lệnh, không giữ tiền')}
            </li>
          </ul>
        </div>

        {data && (
          <div className="hero-session f-mono c-muted text-[12px]">
            <div>
              {t('PHIÊN')} {data.asOf}
              {data.totalTickers > 0 && ` · ${fmtCount(data.totalTickers, lang)} ${t('mã')}`}
              {nSectors > 0 && ` · ${lang === 'en' ? `${nSectors} sectors` : `${nSectors} ngành`}`}
            </div>
            {nSectors > 0 && (
              <div className="mt-2 hidden flex-wrap items-center justify-end gap-x-4 gap-y-1 sm:flex">
                <span>
                  {t('Mỗi đường là một ngành')}
                  {lead &&
                    (lang === 'en'
                      ? `; the bold one is ${t(lead.short)}`
                      : `, đường đậm là ${t(lead.short)}`)}
                </span>
                {PHASE_ORDER.map((k) => (
                  <span key={k} className="inline-flex items-center gap-1.5">
                    <i className="hero-swatch" style={{ background: PHASES[k].color }} />
                    {t(PHASES[k].label)}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
