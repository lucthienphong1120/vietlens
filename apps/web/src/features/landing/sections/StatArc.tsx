/**
 * The manifesto's numbers as a curved wall of cards: each number counts up over a figure drawn
 * from the same session (one dot per ticker, one weekly line per sector, the showcase's six
 * scores, a flat zero). From 1024px the cards stand on a concave arc that opens with scroll and
 * leans to the pointer; below that it is a flat grid.
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { ANALYSTS, PHASES } from '../../../lib/domain'
import { cx } from '../../../lib/format'
import { useI18n } from '../../../lib/i18n'
import type { SectorWave } from '../../../lib/market/types'
import { usePalette } from '../../../lib/theme'
import type { LandingData } from '../data'
import { closedPath, polar, smoothPath, type Pt } from '../motion/curve'
import { CountUp, type CountHandle } from '../motion/Kinetic'
import { fmtCount } from '../motion/math'
import { useInView, useScrub, useTilt } from '../motion/useScrub'
import { showcaseRow } from '../story/model'

const FW = 240
const FH = 116
const tl = (a: number, b: number) => ({ '--a': a, '--b': b }) as CSSProperties

/** Exactly `n` dots: one per ticker scanned. */
function DotField({ n }: { n: number }) {
  const cv = useRef<HTMLCanvasElement>(null)
  const palette = usePalette()
  useEffect(() => {
    const canvas = cv.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const paint = () => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (!(w > 0 && h > 0)) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      // the grid that fits n cells into the box with the largest pitch
      const cols = Math.max(1, Math.ceil(Math.sqrt((n * w) / h)))
      const pitch = Math.min(w / cols, h / Math.ceil(n / cols))
      const x0 = (w - cols * pitch) / 2 + pitch / 2
      for (let i = 0; i < n; i++) {
        const col = i % cols
        const row = Math.floor(i / cols)
        // brighter toward the right, like the count running up
        ctx.globalAlpha = 0.3 + 0.7 * (col / cols)
        ctx.fillStyle = palette.lime
        ctx.beginPath()
        ctx.arc(x0 + col * pitch, pitch / 2 + row * pitch, pitch * 0.27, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    paint()
    const ro = new ResizeObserver(paint)
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [n, palette])
  return <canvas ref={cv} data-dots={n} className="arc-dots tl tl-wipe" style={tl(0, 0.7)} />
}

/** Sectors whose weekly series can be drawn: at least two weeks, every value a real index. */
const withSpark = (sectors: SectorWave[]) =>
  sectors.filter((s) => s.spark.length > 1 && s.spark.every((v) => Number.isFinite(v) && v > 0))

/** Each sector's weekly index, rebased to its first week: they leave one point and fan out. */
function SectorFan({ sectors }: { sectors: SectorWave[] }) {
  const rel = sectors.map((s) => ({ s, v: s.spark.map((x) => x / s.spark[0] - 1) }))
  const all = rel.flatMap((r) => r.v)
  const min = Math.min(0, ...all)
  const max = Math.max(0, ...all)
  const span = max - min || 1
  const y = (v: number) => 4 + (1 - (v - min) / span) * (FH - 8)
  return (
    <svg viewBox={`0 0 ${FW} ${FH}`} className="arc-svg" aria-hidden="true" focusable="false">
      <line x1="0" x2={FW} y1={y(0)} y2={y(0)} className="arc-axis" />
      {rel.map(({ s, v }, i) => (
        <path
          key={s.id}
          data-spark
          pathLength={1}
          className="arc-line tl tl-draw"
          style={{ ...tl(i * 0.02, 0.55 + i * 0.02), stroke: PHASES[s.phase].color }}
          d={smoothPath(v.map((x, j): Pt => [(j / (v.length - 1)) * FW, y(x)]))}
        />
      ))}
    </svg>
  )
}

/**
 * The showcase's analyst scores on six axes. An analyst without a score gets a dashed axis and
 * no dot, and the shape stays open: a placeholder 0 is never drawn as a score.
 */
function ScoreRadar({ data, missing }: { data: LandingData; missing: Set<number> }) {
  const R = 54
  const cx0 = FW / 2
  const cy0 = FH / 2
  const at = (i: number, k: number) => polar(cx0, cy0, R * k, i * 60)
  const pts = ANALYSTS.map((_, i) =>
    at(i, Math.max(0, Math.min(100, data.showcase.scores[i] ?? 0)) / 100),
  )
  const whole = missing.size === 0
  const ring = (k: number) =>
    `M${ANALYSTS.map((_, i) =>
      at(i, k)
        .map((v) => +v.toFixed(1))
        .join(' '),
    ).join('L')}Z`
  return (
    <svg viewBox={`0 0 ${FW} ${FH}`} className="arc-svg" aria-hidden="true" focusable="false">
      <path d={ring(1)} className="arc-axis" />
      <path d={ring(0.5)} className="arc-axis" />
      {ANALYSTS.map((a, i) => (
        <line
          key={a.key}
          data-axis
          x1={cx0}
          y1={cy0}
          x2={at(i, 1)[0]}
          y2={at(i, 1)[1]}
          className={cx('arc-axis', missing.has(i) && 'arc-axis-miss')}
        />
      ))}
      {whole && <path d={closedPath(pts)} className="arc-blob tl tl-pop" style={tl(0.15, 0.75)} />}
      {pts.map(([x, y], i) =>
        missing.has(i) ? null : (
          <circle
            key={ANALYSTS[i].key}
            cx={x}
            cy={y}
            r="2.6"
            className="arc-node tl tl-fade"
            style={tl(0.2 + i * 0.07, 0.5 + i * 0.07)}
          />
        ),
      )}
    </svg>
  )
}

/** Nothing happens here, on purpose: a level line at zero. */
function ZeroLine() {
  return (
    <svg viewBox={`0 0 ${FW} ${FH}`} className="arc-svg" aria-hidden="true" focusable="false">
      {[0.2, 0.45, 0.7].map((k) => (
        <line key={k} x1="0" x2={FW} y1={FH * k} y2={FH * k} className="arc-axis" />
      ))}
      <line
        x1="0"
        x2={FW - 5}
        y1={FH - 8}
        y2={FH - 8}
        pathLength={1}
        className="arc-line arc-zero tl tl-draw"
        style={tl(0.1, 0.8)}
      />
      <circle
        cx={FW - 5}
        cy={FH - 8}
        r="3.5"
        className="arc-node tl tl-fade"
        style={tl(0.7, 0.9)}
      />
    </svg>
  )
}

interface Stat {
  id: 'tickers' | 'sectors' | 'analysts' | 'orders'
  value: number
  label: string
  note: string
  figure: ReactNode
}

export function StatArc({ data }: { data: LandingData }) {
  const { t, lang } = useI18n()
  const en = lang === 'en'
  const ref = useRef<HTMLDivElement>(null)
  const counts = useRef<(CountHandle | null)[]>([])
  const seen = useInView(ref, { margin: '0px 0px -22% 0px' })
  useScrub(ref)
  useTilt(ref)
  useEffect(() => {
    if (!seen) return
    const timers = counts.current.map((c, i) => window.setTimeout(() => c?.play(), 150 + i * 160))
    return () => timers.forEach(clearTimeout)
  }, [seen])

  const fan = withSpark(data.sectors)
  const weeks = Math.max(0, ...fan.map((s) => s.spark.length))
  const nSectors = data.sectors.length
  // an analyst the row flags as having no data, or with no score at all, is not drawn
  const flagged = showcaseRow(data)?.missingScores ?? []
  const missing = new Set(
    ANALYSTS.map((_, i) => i).filter(
      (i) => flagged.includes(i) || !Number.isFinite(data.showcase.scores[i]),
    ),
  )
  const scored = ANALYSTS.length - missing.size
  // the same rule as the sentence above: without the session's totals, those two cards are left out
  const full = data.totalTickers > 0 && data.sectors.length > 0
  const stats: Stat[] = [
    ...(full
      ? ([
          {
            id: 'tickers',
            value: data.totalTickers,
            label: t('mã trên HOSE, HNX và UPCOM'),
            note: t('Mỗi chấm là một mã.'),
            figure: <DotField n={data.totalTickers} />,
          },
          {
            id: 'sectors',
            value: data.sectors.length,
            label: t('nhóm ngành'),
            // the note counts the lines actually drawn
            note:
              fan.length === nSectors
                ? en
                  ? `The last ${weeks} weeks, one line per sector.`
                  : `${weeks} tuần gần nhất, mỗi đường là một ngành.`
                : en
                  ? `The last ${weeks} weeks for ${fan.length} of ${nSectors} sectors.`
                  : `${weeks} tuần gần nhất của ${fan.length}/${nSectors} ngành.`,
            figure: <SectorFan sectors={fan} />,
          },
        ] satisfies Stat[])
      : []),
    {
      id: 'analysts',
      value: ANALYSTS.length,
      label: t('nhà phân tích chấm từng mã'),
      note: missing.size
        ? en
          ? `${scored} of ${ANALYSTS.length} scores of ${data.showcase.symbol}, ${data.asOf} session. The others have no data yet.`
          : `${scored}/${ANALYSTS.length} điểm của ${data.showcase.symbol}, phiên ${data.asOf}. Phần còn lại chưa có dữ liệu.`
        : en
          ? `The six scores of ${data.showcase.symbol}, ${data.asOf} session.`
          : `Sáu điểm của ${data.showcase.symbol}, phiên ${data.asOf}.`,
      figure: <ScoreRadar data={data} missing={missing} />,
    },
    {
      id: 'orders',
      value: 0,
      label: t('lệnh chúng tôi đặt thay bạn'),
      note: t('Bạn tự đặt lệnh ở công ty chứng khoán của mình.'),
      figure: <ZeroLine />,
    },
  ]

  return (
    <div
      ref={ref}
      data-stat-arc
      className={cx('arc', seen && 'in')}
      style={{ '--n': stats.length } as CSSProperties}
    >
      <div className="arc-ring">
        {stats.map((s, i) => (
          <article
            key={s.id}
            data-stat={s.id}
            className="arc-card hm-panel"
            style={{ '--k': i } as CSSProperties}
          >
            <div className="arc-fig">{s.figure}</div>
            <div className="arc-num f-head">
              <CountUp
                value={s.value}
                format={(v) => fmtCount(v, lang)}
                duration={1300}
                ref={(h) => {
                  counts.current[i] = h
                }}
              />
            </div>
            <p className="arc-label">{s.label}</p>
            <p className="arc-note f-mono c-muted">{s.note}</p>
          </article>
        ))}
      </div>
    </div>
  )
}
