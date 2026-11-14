/**
 * 30-second motion film (prototype §8.3). Rendered as a pure function of time, so it is
 * scrubbable by chapter / arrow keys. Autoplays when ≥35% visible unless the viewer
 * paused it. prefers-reduced-motion: no autoplay; chapters show settled static frames
 * (the viewer may still press play explicitly).
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Captions, Pause, Play, RotateCcw } from 'lucide-react'
import { clamp, cx } from '../../../lib/format'
import { useI18n } from '../../../lib/i18n'
import type { LandingData } from '../data'
import { useReducedMotion } from '../primitives'
import { FH, FW, SCENE_LEN, buildFilm, buildFilmCtx } from './model'
import { SCENES } from './scenes'

/** Scene progress used for the static (reduced-motion) frame of each chapter. */
const STATIC_P = [0.9, 0.97, 0.95, 0.97, 0.84]
const fmtTime = (s: number) => `00:${String(Math.floor(s)).padStart(2, '0')}`

export function MotionFilm({ data, playSignal }: { data: LandingData; playSignal: number }) {
  const ctx = useMemo(() => buildFilmCtx(data), [data])
  const { t: tr, lang } = useI18n()
  const film = useMemo(() => buildFilm(ctx, lang === 'en'), [ctx, lang])
  const FILM_LEN = film.length * SCENE_LEN
  const staticT = (i: number) => i * SCENE_LEN + SCENE_LEN * STATIC_P[i]
  const reduced = useReducedMotion()
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [cc, setCc] = useState(true)
  const wrap = useRef<HTMLDivElement>(null)
  const tRef = useRef(0)
  const userPaused = useRef(false)
  tRef.current = t

  // reduced motion: start on a meaningful settled frame instead of a blank t=0
  useEffect(() => {
    if (reduced && tRef.current === 0) setT(STATIC_P[0] * SCENE_LEN)
  }, [reduced])

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      const nt = clamp(tRef.current + Math.max(0, now - last) / 1000, 0, FILM_LEN)
      last = now
      tRef.current = nt
      setT(nt)
      if (nt >= FILM_LEN) {
        setPlaying(false)
        return
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing, FILM_LEN])

  // Autoplay when scrolled into view (restart if ended); pause when it leaves.
  useEffect(() => {
    const el = wrap.current
    if (!el || reduced || typeof IntersectionObserver === 'undefined') return
    let inView = false
    const update = (visibleNow: boolean) => {
      if (visibleNow === inView) return
      inView = visibleNow
      if (visibleNow && !userPaused.current) {
        if (tRef.current >= FILM_LEN) setT(0)
        setPlaying(true)
      }
      if (!visibleNow) setPlaying(false)
    }
    const measure = () => {
      const r = el.getBoundingClientRect()
      const vis = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0))
      update(vis / Math.max(1, Math.min(r.height, window.innerHeight)) >= 0.35)
    }
    const io = new IntersectionObserver(
      ([e]) =>
        update(
          e.intersectionRatio >= 0.35 ||
            (e.isIntersecting && e.intersectionRect.height >= window.innerHeight * 0.35),
        ),
      { threshold: [0, 0.35, 0.6] },
    )
    io.observe(el)
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    measure()
    return () => {
      io.disconnect()
      window.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [reduced, FILM_LEN])

  // "Xem phim 30 giây" buttons: an explicit request, so it plays even with reduced motion.
  useEffect(() => {
    if (!playSignal) return
    userPaused.current = false
    setT(0)
    setPlaying(true)
  }, [playSignal])

  const ended = t >= FILM_LEN
  const si = clamp(Math.floor(t / SCENE_LEN), 0, film.length - 1)
  const p = ended ? 1 : (t - si * SCENE_LEN) / SCENE_LEN
  const fade = playing
    ? Math.min(1, si === 0 ? 1 : p / 0.05, si === film.length - 1 ? 1 : (1 - p) / 0.05)
    : 1
  const toggle = () => {
    if (ended) setT(0)
    userPaused.current = playing && !ended
    setPlaying((x) => !x)
  }
  const seek = (v: number) => setT(clamp(v, 0, FILM_LEN - 0.01))
  const goChapter = (i: number) => {
    if (reduced) {
      setPlaying(false)
      userPaused.current = true
      seek(staticT(i))
      return
    }
    seek(i * SCENE_LEN + 0.3)
    userPaused.current = false
    setPlaying(true)
  }
  const Scene = SCENES[si]
  const caption = film[si].cap[p < 0.5 ? 0 : 1]
  const showOverlay = !playing && (!reduced || t === 0 || ended)
  return (
    <div
      ref={wrap}
      tabIndex={0}
      role="region"
      aria-label={tr(
        'Phim giới thiệu Horsemoon, 30 giây. Phím cách để phát hoặc dừng, mũi tên để tua.',
      )}
      data-playing={playing ? 'true' : 'false'}
      data-scene={film[si].id}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === ' ' || e.key === 'k') {
          e.preventDefault()
          toggle()
        }
        if (e.key === 'ArrowRight') seek(t + 3)
        if (e.key === 'ArrowLeft') seek(t - 3)
      }}
      className="bg-background relative"
    >
      <div className="relative" style={{ aspectRatio: '16 / 9' }}>
        <svg
          viewBox={`0 0 ${FW} ${FH}`}
          className="absolute inset-0 h-full w-full"
          role="img"
          aria-label={`${tr('Cảnh')} ${si + 1}/${film.length}: ${film[si].label}. ${caption}`}
        >
          <defs>
            <pattern id="filmgrid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M40 0H0V40" fill="none" stroke="rgba(var(--hl),.035)" />
            </pattern>
            <radialGradient id="filmglow" cx="0.8" cy="0.1" r="0.7">
              <stop offset="0" stopColor="var(--lime)" stopOpacity=".07" />
              <stop offset="1" stopColor="var(--lime)" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width={FW} height={FH} fill="var(--background)" />
          <rect width={FW} height={FH} fill="url(#filmgrid)" />
          <rect width={FW} height={FH} fill="url(#filmglow)" />
          <g opacity={fade}>
            <Scene p={p} t={t} ctx={ctx} />
          </g>
          <text
            x={FW - 72}
            y="96"
            textAnchor="end"
            className="f-mono"
            fontSize="13"
            letterSpacing="2"
            fill="var(--subtle)"
          >
            {`${String(si + 1).padStart(2, '0')} / ${String(film.length).padStart(2, '0')}`}
          </text>
        </svg>
        {cc && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4 sm:bottom-5"
            aria-live="polite"
          >
            <span
              className="max-w-[90%] px-3 py-1.5 text-center text-[12px] sm:text-[15px]"
              style={{ background: 'rgba(var(--bg-rgb),.86)', border: '1px solid var(--line)' }}
              data-film-caption
            >
              {caption}
            </span>
          </div>
        )}
        {showOverlay && (
          <button
            type="button"
            onClick={toggle}
            className="group absolute inset-0 flex items-center justify-center"
            aria-label={tr(ended ? 'Xem lại phim' : 'Phát phim')}
            style={{ background: t === 0 || ended ? 'rgba(var(--bg-rgb),.45)' : 'transparent' }}
          >
            <span className="bg-limefill c-ink flex h-16 w-16 items-center justify-center transition-transform group-hover:scale-105 sm:h-20 sm:w-20">
              {ended ? (
                <RotateCcw size={26} aria-hidden />
              ) : (
                <Play size={28} fill="currentColor" aria-hidden />
              )}
            </span>
          </button>
        )}
      </div>
      <div className="bd-t bg-side flex h-12 items-center gap-3 px-3 sm:px-4">
        <button
          type="button"
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
          onClick={toggle}
          aria-label={tr(playing ? 'Tạm dừng' : 'Phát')}
        >
          {playing ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
        </button>
        <span className="num c-muted shrink-0 text-micro whitespace-nowrap" data-film-time>
          {fmtTime(t)}
          <span className="hidden sm:inline"> / {fmtTime(FILM_LEN)}</span>
        </span>
        <div
          className="grid min-w-0 flex-1 gap-[3px]"
          style={{ gridTemplateColumns: `repeat(${film.length},minmax(0,1fr))` }}
        >
          {film.map((f, i) => {
            const fill = clamp((t - i * SCENE_LEN) / SCENE_LEN, 0, 1)
            return (
              <button
                type="button"
                key={f.id}
                onClick={() => goChapter(i)}
                className="group min-w-0 py-1 text-left"
                aria-label={`${tr('Chương')} ${i + 1}: ${f.label}`}
                aria-current={si === i ? 'step' : undefined}
              >
                <span
                  className="relative block h-[5px]"
                  style={{ background: 'rgba(var(--hl),.12)' }}
                >
                  <span
                    className="bg-lime absolute inset-y-0 left-0"
                    style={{ width: `${fill * 100}%` }}
                  />
                </span>
                <span
                  className={cx(
                    'f-mono mt-1 hidden truncate text-micro md:block',
                    si === i ? 'c-lime' : 'c-subtle ghv-fg',
                  )}
                >
                  {f.label}
                </span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2', cc && 'c-lime')}
          onClick={() => setCc((x) => !x)}
          aria-pressed={cc}
          aria-label={tr('Phụ đề')}
        >
          <Captions size={16} aria-hidden />
        </button>
      </div>
      <details className="bd-t c-muted px-4 py-2 text-[12.5px]">
        <summary className="f-mono c-subtle cursor-pointer text-micro">
          {tr('Bản ghi lời thoại')}
        </summary>
        <ol className="mt-2 space-y-1 pb-2">
          {film.map((f, i) => (
            <li key={f.id}>
              <span className="num c-subtle mr-2">{fmtTime(i * SCENE_LEN)}</span>
              {f.cap.join(' ')}
            </li>
          ))}
        </ol>
      </details>
    </div>
  )
}
