/**
 * Section #method: one worked example in four chapters. Desktop pins the stage and lets the
 * scroll scrub the scenes (CSS reads --p); small or short screens and reduced motion stack the
 * chapters and each scene plays once when it comes into view. Layout is decided by CSS media
 * queries only (story.css), so server HTML and hydrated DOM never differ; this component asks
 * the CSS which mode it is in.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { PHASES, VERDICTS } from '../../../lib/domain'
import { fmtP, fmtPct } from '../../../lib/format'
import { useI18n } from '../../../lib/i18n'
import { STORY, type StoryStep } from '../content'
import type { LandingData } from '../data'
import { stepAt } from '../motion/math'
import { MoonPhase } from '../motion/MoonPhase'
import { useInView, useScrub } from '../motion/useScrub'
import { buildStory, planState, showcaseRow } from './model'
import { EntryScene, LeaderScene, PlanScene, SectorsScene } from './scenes'

const SCENES = { sectors: SectorsScene, leader: LeaderScene, entry: EntryScene, plan: PlanScene }
const N = STORY.length
/** The moon keeps waxing through the story: after the hero's crescent, before the finale's full. */
const chapterPhase = (i: number) => 0.35 + i * 0.1
const win = (a: number, b: number) => ({ '--a': a, '--b': b }) as CSSProperties

/** One framed scene: instrument bar (session, symbol, chapter counter), the picture, readout. */
function Scene({
  id,
  i,
  active,
  bar,
  children,
}: {
  id: StoryStep['id']
  i: number
  active: boolean
  bar: string
  children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  const inView = useInView(ref)
  return (
    <figure
      ref={ref}
      className={`story-scene${inView ? ' in' : ''}`}
      data-story-scene={id}
      data-active={active}
      style={{ '--k': i } as CSSProperties}
    >
      <div className="story-bar f-mono" aria-hidden="true">
        <span>{bar}</span>
        <span className="num">{`0${i + 1} / 0${N}`}</span>
      </div>
      {['tl', 'tr', 'bl', 'br'].map((c) => (
        <i key={c} aria-hidden="true" className={`story-tick story-tick-${c}`} />
      ))}
      <div className="story-body">{children}</div>
    </figure>
  )
}

export function MethodStory({ data }: { data: LandingData }) {
  const { t, lang } = useI18n()
  const en = lang === 'en'
  const sc = data.showcase
  const m = useMemo(() => buildStory(data), [data])
  const ref = useRef<HTMLDivElement>(null)
  const pin = useRef<HTMLDivElement>(null)
  const seen = useRef(0)
  const [mode, setMode] = useState<'stacked' | 'pinned'>('stacked')
  const [step, setStep] = useState(0)
  const pinned = mode === 'pinned'

  // The stylesheet owns the breakpoint: the story is pinned exactly when its pane is sticky.
  useEffect(() => {
    const el = pin.current
    if (!el) return
    const sync = () => setMode(getComputedStyle(el).position === 'sticky' ? 'pinned' : 'stacked')
    sync()
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    window.addEventListener('resize', sync)
    mq.addEventListener('change', sync)
    return () => {
      window.removeEventListener('resize', sync)
      mq.removeEventListener('change', sync)
    }
  }, [])
  useEffect(() => {
    if (!pinned) {
      seen.current = 0
      setStep(0)
    }
  }, [pinned])
  // React hears about the chapter only when it changes, never per frame
  useScrub(ref, {
    mode: 'pin',
    steps: N,
    disabled: !pinned,
    onUpdate: (p) => {
      const s = stepAt(p, N)
      if (s === seen.current) return
      seen.current = s
      setStep(s)
    },
  })
  /** Scroll so chapter `i` is on stage and settled (rail buttons, keyboard focus). */
  const goTo = (i: number) => {
    const el = ref.current
    if (!el || !pinned) return
    const top = el.getBoundingClientRect().top + window.scrollY
    const range = el.offsetHeight - window.innerHeight
    window.scrollTo({ top: top + (range * (i + 0.62)) / N, behavior: 'smooth' })
  }

  // exact match only: another sector is never described as the showcase's
  const sector = data.sectors.find((s) => s.id === sc.sectorId)
  const plan = sc.plan
  const verdict = t(VERDICTS[sc.verdict].label)
  const state = planState(data)
  const stage = showcaseRow(data)?.stage
  const scored = m.desk.scored
  const strongSector = sector?.phase === 'leading' || sector?.phase === 'improving'
  const sentence: Record<StoryStep['id'], string> = {
    sectors: sector
      ? en
        ? `${t(sector.short)} is in the ${t(PHASES[sector.phase].label)} phase: RS ${sector.rs.toFixed(1)}, momentum ${sector.mom.toFixed(1)}.`
        : `${t(sector.short)} đang ở pha ${t(PHASES[sector.phase].label)}: RS ${sector.rs.toFixed(1)}, động lượng ${sector.mom.toFixed(1)}.`
      : '',
    leader:
      sc.verdict === 'out' && strongSector
        ? en
          ? `A strong sector does not make every stock in it strong. ${sc.symbol} converges on only ${sc.convergence}/100, and today's verdict is ${verdict}.`
          : `Ngành mạnh chưa chắc mã nào cũng mạnh. ${sc.symbol} chỉ hội tụ về ${sc.convergence}/100, kết luận hôm nay là ${verdict}.`
        : en
          ? `${sc.symbol}: ${scored} scores converge on ${sc.convergence}/100. Today's verdict: ${verdict}.`
          : `${sc.symbol}: ${scored} điểm số hội tụ về ${sc.convergence}/100. Kết luận hôm nay: ${verdict}.`,
    entry:
      sc.pivot != null
        ? en
          ? `Pivot ${fmtP(sc.pivot)}. The latest session's volume is ${sc.volX.toFixed(2)}× the 20-session average.`
          : `Pivot ${fmtP(sc.pivot)}. Phiên gần nhất khối lượng gấp ${sc.volX.toFixed(2)}× trung bình 20 phiên.`
        : en
          ? `No clear base to set a pivot yet. The latest session's volume is ${sc.volX.toFixed(2)}× the 20-session average.`
          : `Chưa có nền giá đủ rõ để đặt pivot. Khối lượng phiên gần nhất gấp ${sc.volX.toFixed(2)}× trung bình 20 phiên.`,
    plan: plan
      ? en
        ? `Buy zone ${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}, stop ${fmtP(plan.stop)} (${fmtPct(plan.stopPct)}), R:R 1:${plan.rr.toFixed(2)}.`
        : `Vùng mua ${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}, dừng lỗ ${fmtP(plan.stop)} (${fmtPct(plan.stopPct)}), R:R 1:${plan.rr.toFixed(2)}.`
      : state === 'none' && stage
        ? en
          ? `${sc.symbol} has no plan this session: it is in the ${t(stage)} stage. No plan, no order.`
          : `Phiên này ${sc.symbol} chưa có kế hoạch vì mã đang ở giai đoạn ${t(stage)}. Không có kế hoạch thì không vào lệnh.`
        : en
          ? `The plan for ${sc.symbol} is not shown on this page.`
          : `Kế hoạch của ${sc.symbol} không hiển thị trên trang này.`,
  }
  const open = (page: StoryStep['page']) => {
    const cls = 'story-link f-mono'
    const icon = <ArrowUpRight size={14} aria-hidden="true" />
    const stock = en ? `Open ${sc.symbol}` : `Mở ${sc.symbol}`
    if (page === 'sectors')
      return (
        <Link to="/dashboard/sectors" className={cls}>
          {t('Mở Sóng ngành')} {icon}
        </Link>
      )
    if (page === 'desk')
      return (
        <Link to="/dashboard/analysis" className={cls}>
          {t('Mở Bàn phân tích')} {icon}
        </Link>
      )
    return (
      <Link
        to="/dashboard/stocks/$symbol"
        params={{ symbol: sc.symbol.toLowerCase() }}
        className={cls}
      >
        {stock} {icon}
      </Link>
    )
  }

  return (
    <div ref={ref} className="story" data-story data-mode={mode} data-step={step}>
      <div ref={pin} className="story-pin" data-story-stage>
        {/* pinned only: where you are, and a way to jump (hidden by CSS when stacked) */}
        <nav className="story-rail" aria-label={t('Các bước của phương pháp')}>
          <span className="story-rail-track" aria-hidden="true" />
          <span className="story-rail-fill" aria-hidden="true" />
          {STORY.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className="story-rail-moon"
              data-on={i <= step}
              aria-label={`${s.n} ${t(s.k)}`}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => goTo(i)}
            >
              <MoonPhase phase={chapterPhase(i)} tilt={0} />
            </button>
          ))}
        </nav>
        {STORY.map((s, i) => {
          const Body = SCENES[s.id]
          // The stylesheet hides inactive chapters only while pinned, so this flag is safe to
          // render on the server.
          const active = i === step
          return (
            <section
              key={s.id}
              className="story-ch"
              // a keyboard or screen-reader user reaching a chapter brings it on stage
              onFocusCapture={() => {
                if (pinned && i !== seen.current) goTo(i)
              }}
            >
              <article className="story-copy" data-story-step style={{ '--k': i } as CSSProperties}>
                <p className="story-num f-mono c-muted">
                  <span className="story-glyph">
                    <MoonPhase phase={chapterPhase(i)} tilt={0} />
                  </span>
                  {s.n}
                </p>
                <h3 className="lp-h2 f-head story-k">{t(s.k)}</h3>
                <p className="c-fg story-lead">{t(s.t)}</p>
                <p className="c-muted story-desc">{t(s.d)}</p>
                {sentence[s.id] && (
                  <p className="f-mono story-data tl tl-fade" style={win(0.72, 0.92)}>
                    {sentence[s.id]}
                  </p>
                )}
                {open(s.page)}
              </article>
              <Scene
                id={s.id}
                i={i}
                active={active}
                bar={`HORSEMOON · ${t('PHIÊN')} ${data.asOf} · ${sc.symbol}`}
              >
                <Body data={data} m={m} />
              </Scene>
            </section>
          )
        })}
      </div>
    </div>
  )
}
