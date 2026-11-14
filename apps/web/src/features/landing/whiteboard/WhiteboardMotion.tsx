/**
 * Whiteboard motion for the Method section: a collaborative board that walks the four-step
 * chain (sóng ngành → dẫn dắt → điểm mua → kỷ luật) with analyst cursors, sticky-note
 * reveals, hand-drawn annotations and connector arrows, built from the landing data.
 *
 * Every frame is a pure function of `t` (seconds), so the layout stays fixed and each
 * keyframe below is plain data that can be edited. Autoplays (looping) while ≥35% visible;
 * prefers-reduced-motion shows the settled board; the viewer can pause at any time.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pause, Play } from 'lucide-react'
import { PHASES, VERDICTS } from '../../../lib/domain'
import { clamp, fmtInt, fmtP } from '../../../lib/format'
import { useI18n } from '../../../lib/i18n'
import { showcaseSector, type LandingData } from '../data'
import { ease, seg, useReducedMotion } from '../primitives'

const W = 1280
const H = 720
/** Everything is placed by this time; the board then holds until LOOP and restarts. */
const SETTLED = 17
const LOOP = 21

/* Fixed board palette: the board is a light "paper" surface in both site themes. */
const C = {
  paper: '#f3f6ee',
  dot: '#d5dccb',
  card: '#ffffff',
  line: '#dfe5d6',
  ink: '#07110d',
  muted: '#5b6a5f',
  lime: '#d4f45a',
  yellow: '#fbe77a',
  sky: '#c4e2ff',
  peach: '#ffcfc2',
  coral: '#e0502c',
  green: '#3a7a14',
  blue: '#2a6fd0',
  gold: '#b98000',
}
const HEAD = { fontFamily: "var(--font-app-heading, 'Space Grotesk'), sans-serif" }
const MONO = { fontFamily: "var(--font-app-mono, 'IBM Plex Mono'), monospace" }
const SANS = { fontFamily: "var(--font-app-sans, 'Be Vietnam Pro'), sans-serif" }
/** "Handwritten" ink: italic sans (full Vietnamese coverage) set at a slight tilt. */
const HAND = { ...SANS, fontStyle: 'italic', fontWeight: 600 } as const

const k = (t: number, a: number, b: number) => ease(seg(t, a, b))
/** Back-out pop for sticky reveals. */
const pop = (x: number) =>
  x <= 0 ? 0 : x >= 1 ? 1 : 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2)

/* ---------------------------------------------------------------- keyframes */

type Key = [t: number, x: number, y: number]
/** [t, centre x, centre y, zoom]: guides attention without moving anything on the board. */
const CAMERA: [number, number, number, number][] = [
  [0, 640, 360, 1],
  [1.8, 640, 360, 1],
  [2.5, 330, 250, 1.3],
  [3.6, 430, 300, 1.25],
  [4.3, 640, 340, 1.15],
  [5.0, 960, 240, 1.3],
  [6.2, 960, 260, 1.3],
  [6.9, 300, 470, 1.3],
  [8.4, 300, 470, 1.3],
  [9.1, 980, 470, 1.3],
  [10.0, 980, 470, 1.3],
  [10.6, 700, 400, 1.3],
  [12.0, 760, 420, 1.2],
  [12.8, 640, 580, 1.2],
  [14.4, 640, 560, 1.2],
  [15.0, 640, 250, 1.25],
  [15.8, 640, 250, 1.25],
  [16.8, 640, 360, 1],
]

interface CursorDef {
  name: string
  color: string
  text: string
  keys: Key[]
  clicks: number[]
}
/** Drag of the showcase card: grabbed at DRAG[0], dropped at DRAG[1]. */
const DRAG = [10.4, 11.8] as const

const CREW: CursorDef[] = [
  {
    name: 'Vĩ mô',
    color: C.gold,
    text: C.ink,
    keys: [
      [1.2, -40, 120],
      [2.0, 205, 170],
      [2.6, 250, 205],
      [3.4, 370, 262],
      [5.0, 210, 330],
      [12.6, 330, 560],
      [13.2, 455, 606],
      [SETTLED, 520, 660],
    ],
    clicks: [2.0, 13.2],
  },
  {
    name: 'Trưởng phân tích',
    color: C.ink,
    text: C.lime,
    keys: [
      [1.4, 1320, 60],
      [4.6, 1070, 150],
      [5.6, 1010, 285],
      [7.0, 720, 240],
      [10.2, 650, 410],
      [DRAG[0], 652, 412],
      [DRAG[1], 800, 412],
      [13.0, 735, 640],
      [13.6, 745, 642],
      [SETTLED, 700, 520],
    ],
    clicks: [4.6, DRAG[0], 13.6],
  },
  {
    name: 'Kỹ thuật',
    color: C.blue,
    text: '#ffffff',
    keys: [
      [1.6, -40, 700],
      [6.6, 165, 470],
      [7.4, 108, 500],
      [7.8, 190, 524],
      [8.2, 268, 496],
      [9.0, 360, 470],
      [12.6, 210, 634],
      [SETTLED, 330, 560],
    ],
    clicks: [6.6, 12.6],
  },
  {
    name: 'Rủi ro',
    color: C.coral,
    text: '#ffffff',
    keys: [
      [2.0, 1320, 700],
      [8.8, 1085, 470],
      [9.6, 1030, 512],
      [10.2, 1150, 520],
      [14.0, 930, 560],
      [14.4, 1050, 618],
      [SETTLED, 920, 540],
    ],
    clicks: [8.8, 14.4],
  },
]

function interp(keys: Key[], t: number): [number, number] {
  if (t <= keys[0][0]) return [keys[0][1], keys[0][2]]
  for (let i = 1; i < keys.length; i++) {
    const [t1, x1, y1] = keys[i]
    if (t <= t1) {
      const [t0, x0, y0] = keys[i - 1]
      const e = ease(seg(t, t0, t1))
      return [x0 + (x1 - x0) * e, y0 + (y1 - y0) * e]
    }
  }
  const last = keys[keys.length - 1]
  return [last[1], last[2]]
}

function camera(t: number) {
  let [, cx, cy, z] = CAMERA[CAMERA.length - 1]
  for (let i = 1; i < CAMERA.length; i++) {
    if (t <= CAMERA[i][0]) {
      const a = CAMERA[i - 1]
      const b = CAMERA[i]
      const e = ease(seg(t, a[0], b[0]))
      cx = a[1] + (b[1] - a[1]) * e
      cy = a[2] + (b[2] - a[2]) * e
      z = a[3] + (b[3] - a[3]) * e
      break
    }
  }
  // keep the view inside the board
  cx = clamp(cx, W / 2 / z, W - W / 2 / z)
  cy = clamp(cy, H / 2 / z, H - H / 2 / z)
  return `translate(${W / 2} ${H / 2}) scale(${z}) translate(${-cx} ${-cy})`
}

/* ---------------------------------------------------------------- pieces */

/** Line that draws itself; p 0–1. */
function Draw({ d, p, color, width = 3 }: { d: string; p: number; color: string; width?: number }) {
  if (p <= 0) return null
  return (
    <path
      d={d}
      pathLength={1}
      strokeDasharray="1 1"
      strokeDashoffset={1 - p}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  )
}

/** Cubic connector with an arrowhead that lands when the stroke arrives. */
function Arrow({ pts, p, color = C.ink }: { pts: number[]; p: number; color?: string }) {
  const [x0, y0, c1x, c1y, c2x, c2y, x1, y1] = pts
  const a = Math.atan2(y1 - c2y, x1 - c2x)
  const head = clamp((p - 0.85) / 0.15, 0, 1)
  return (
    <g>
      <Draw
        d={`M${x0} ${y0} C${c1x} ${c1y} ${c2x} ${c2y} ${x1} ${y1}`}
        p={p}
        color={color}
        width={2.5}
      />
      {head > 0 && (
        <path
          d="M0 0 L-11 -6 L-11 6 Z"
          fill={color}
          opacity={head}
          transform={`translate(${x1} ${y1}) rotate(${(a * 180) / Math.PI})`}
        />
      )}
    </g>
  )
}

function Sticky({
  x,
  y,
  rot,
  color,
  at,
  t,
  children,
}: {
  x: number
  y: number
  rot: number
  color: string
  at: number
  t: number
  children: ReactNode
}) {
  const s = pop(seg(t, at, at + 0.55))
  if (s <= 0) return null
  return (
    <g
      opacity={seg(t, at, at + 0.15)}
      transform={`translate(${x + 100} ${y + 75}) rotate(${rot}) scale(${s}) translate(-100 -75)`}
    >
      <rect x="4" y="7" width="200" height="150" fill="rgba(7,17,13,.12)" rx="3" />
      <rect width="200" height="150" fill={color} rx="3" />
      <rect width="200" height="18" fill="rgba(255,255,255,.28)" rx="3" />
      {children}
    </g>
  )
}

function StickyText({
  label,
  head,
  lines,
  t,
  at,
  headSize = 30,
}: {
  label: string
  head: string
  lines: string[]
  t: number
  at: number
  headSize?: number
}) {
  return (
    <g fill={C.ink}>
      <text x="16" y="38" fontSize="11" letterSpacing="1.5" opacity={0.65} style={MONO}>
        {label}
      </text>
      <text
        x="16"
        y="76"
        fontSize={headSize}
        fontWeight={600}
        letterSpacing="-1"
        opacity={k(t, at + 0.25, at + 0.6)}
        style={HEAD}
      >
        {head}
      </text>
      {lines.map((l, i) => (
        <text
          key={i}
          x="16"
          y={104 + i * 22}
          fontSize="13"
          opacity={k(t, at + 0.4 + i * 0.12, at + 0.75 + i * 0.12)}
          style={SANS}
        >
          {l}
        </text>
      ))}
    </g>
  )
}

function Hand({
  x,
  y,
  rot = -3,
  color,
  p,
  size = 19,
  children,
}: {
  x: number
  y: number
  rot?: number
  color: string
  p: number
  size?: number
  children: ReactNode
}) {
  if (p <= 0) return null
  return (
    <text
      x={x}
      y={y}
      fill={color}
      fontSize={size}
      opacity={p}
      transform={`rotate(${rot} ${x} ${y}) translate(0 ${(1 - p) * 6})`}
      style={HAND}
    >
      {children}
    </text>
  )
}

function Cursor({ c, t }: { c: CursorDef; t: number }) {
  const { t: tr } = useI18n()
  const name = tr(c.name)
  const [x, y] = interp(c.keys, t)
  const wob = Math.sin(t * 2.1 + c.name.length) * 1.5
  const tagW = name.length * 7.4 + 18
  const click = c.clicks.find((ct) => t >= ct && t < ct + 0.55)
  return (
    <g transform={`translate(${x} ${y + wob})`} opacity={t < c.keys[0][0] ? 0 : 1}>
      {click != null && (
        <circle
          r={6 + seg(t, click, click + 0.55) * 22}
          fill="none"
          stroke={c.color}
          strokeWidth={2}
          opacity={1 - seg(t, click, click + 0.55)}
        />
      )}
      <path
        d="M0 0 L0 19 L5 14.5 L8.5 22 L11.5 20.6 L8 13.4 L14.5 13.4 Z"
        fill={c.color}
        stroke="#fff"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <rect x="13" y="20" width={tagW} height="22" rx="11" fill={c.color} />
      <text
        x={13 + tagW / 2}
        y="35"
        textAnchor="middle"
        fontSize="12"
        fill={c.text}
        style={SANS}
        fontWeight={600}
      >
        {name}
      </text>
    </g>
  )
}

/* ---------------------------------------------------------------- board */

function Board({ data, t }: { data: LandingData; t: number }) {
  const { t: tr } = useI18n()
  const sc = data.showcase
  const sector = showcaseSector(sc, data.sectors)
  const phase = sector ? PHASES[sector.phase] : null
  const plan = sc.plan
  const others = useMemo(
    () =>
      data.rows
        .filter((r) => r.symbol !== sc.symbol)
        .sort((a, b) => b.early - a.early)
        .slice(0, 4),
    [data.rows, sc.symbol],
  )

  // Kanban: [column, row]; the showcase card moves from "Đang phân tích" to "Đã có kết luận",
  // where cards show their real verdict.
  const slot = (c: number, r: number): [number, number] => [432 + c * 148, 344 + r * 48]
  const verdict = (v: keyof typeof VERDICTS) => tr(VERDICTS[v].label)
  const cards: { sym: string; sub: string; c: number; r: number }[] = [
    ...others.slice(0, 2).map((r, i) => ({ sym: r.symbol, sub: `Early ${r.early}`, c: 0, r: i })),
    ...(others[2] ? [{ sym: others[2].symbol, sub: `Early ${others[2].early}`, c: 1, r: 0 }] : []),
    ...(others[3] ? [{ sym: others[3].symbol, sub: verdict(others[3].verdict), c: 2, r: 0 }] : []),
  ]
  const lead = CREW[1]
  const dragP = seg(t, DRAG[0], DRAG[1])
  const [from, to] = [slot(1, 1), slot(2, 1)]
  let scPos: [number, number] = from
  if (t >= DRAG[1]) scPos = to
  else if (t >= DRAG[0]) {
    const [cx, cy] = interp(lead.keys, t)
    // keep the grab offset: the card follows the lead cursor
    scPos = [cx + from[0] - 652, cy + from[1] - 412]
  }
  const lifting = dragP > 0 && dragP < 1

  const kanbanIn = k(t, 3.2, 3.8)
  const pills = [
    {
      x: 150,
      y: 615,
      label: data.totalTickers ? `${fmtInt(data.totalTickers)} ${tr('mã')}` : tr('Thị trường'),
      bg: C.card,
      fg: C.ink,
      at: 12.6,
    },
    { x: 410, y: 590, label: sector?.short ?? sc.sector, bg: C.sky, fg: C.ink, at: 13.0 },
    { x: 690, y: 625, label: sc.symbol, bg: C.lime, fg: C.ink, at: 13.4 },
    { x: 960, y: 600, label: tr('Kế hoạch giao dịch'), bg: C.ink, fg: C.lime, at: 13.8 },
  ].map((p) => ({ ...p, w: p.label.length * 8.6 + 34 }))

  return (
    <>
      {/* stickies — the four steps */}
      <Sticky x={96} y={92} rot={-4} color={C.yellow} at={2.0} t={t}>
        <StickyText
          label={`01 · ${tr('SÓNG NGÀNH')}`}
          head={tr(sector?.short ?? sc.sector)}
          headSize={tr(sector?.short ?? sc.sector).length > 11 ? 22 : 28}
          lines={[
            phase ? tr(phase.label) : '—',
            sector ? `RS ${sector.rs.toFixed(1)} · Mom ${sector.mom.toFixed(1)}` : '',
          ]}
          t={t}
          at={2.0}
        />
      </Sticky>
      <Sticky x={984} y={92} rot={3} color={C.lime} at={4.6} t={t}>
        <StickyText
          label={`02 · ${tr('DẪN DẮT')}`}
          head={sc.symbol}
          headSize={40}
          lines={[tr(VERDICTS[sc.verdict].label), `${tr('Hội tụ')} ${sc.convergence}/100`]}
          t={t}
          at={4.6}
        />
      </Sticky>
      <Sticky x={96} y={400} rot={3} color={C.sky} at={6.6} t={t}>
        <StickyText
          label={`03 · ${tr('ĐIỂM MUA')}`}
          head={`${fmtP(sc.pivot)}`}
          lines={[
            `pivot · KL x${sc.volX.toFixed(1)}`,
            plan
              ? `${tr('Vùng mua')} ${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}`
              : tr('Chờ khối lượng xác nhận'),
          ]}
          t={t}
          at={6.6}
        />
        {/* hand-drawn circle around the pivot */}
        <Draw
          d="M12 60 C 20 38, 120 36, 150 52 C 176 66, 150 92, 90 92 C 40 92, 4 84, 10 62 C 14 50, 40 44, 60 44"
          p={k(t, 7.4, 8.2)}
          color={C.coral}
        />
      </Sticky>
      <Sticky x={984} y={400} rot={-3} color={C.peach} at={8.8} t={t}>
        <StickyText
          label={`04 · ${tr('KỶ LUẬT')}`}
          head={plan ? `R:R ${plan.rr.toFixed(1)}` : tr('Kế hoạch')}
          lines={
            plan
              ? [`${tr('Dừng lỗ')} ${fmtP(plan.stop)}`, `${tr('Mục tiêu')} ${fmtP(plan.t1)}`]
              : [tr('Dừng lỗ · mục tiêu'), tr('trước khi mua')]
          }
          t={t}
          at={8.8}
        />
        <Draw
          d="M16 110 q 12 -5 24 0 t 24 0 t 24 0 t 24 0 t 24 0"
          p={k(t, 9.6, 10.2)}
          color={C.coral}
          width={2.5}
        />
      </Sticky>

      {/* kanban card */}
      {kanbanIn > 0 && (
        <g opacity={kanbanIn} transform={`translate(0 ${(1 - kanbanIn) * 14})`}>
          <rect x="414" y="284" width="460" height="180" rx="10" fill="rgba(7,17,13,.08)" />
          <rect x="410" y="280" width="460" height="180" rx="10" fill={C.card} stroke={C.line} />
          <text x="428" y="306" fontSize="11" letterSpacing="1.5" fill={C.muted} style={MONO}>
            {`${tr('RỔ THEO DÕI')} · ${data.asOf}`}
          </text>
          {[tr('Cần xem'), tr('Đang phân tích'), tr('Đã có kết luận')].map((h, i) => (
            <g key={h}>
              <rect x={428 + i * 148} y="316" width="136" height="132" rx="6" fill={C.paper} />
              <text
                x={438 + i * 148}
                y="334"
                fontSize="12"
                fontWeight={600}
                fill={C.ink}
                style={SANS}
              >
                {h}
              </text>
            </g>
          ))}
          {cards.map((cd, i) => {
            const [x, y] = slot(cd.c, cd.r)
            return (
              <KanbanCard
                key={cd.sym}
                x={x}
                y={y + 0}
                sym={cd.sym}
                sub={cd.sub}
                p={k(t, 3.5 + i * 0.12, 3.9 + i * 0.12)}
              />
            )
          })}
          <KanbanCard
            x={scPos[0]}
            y={scPos[1]}
            sym={sc.symbol}
            sub={t >= DRAG[1] ? verdict(sc.verdict) : `${tr('Hội tụ')} ${sc.convergence}`}
            p={k(t, 3.98, 4.4)}
            accent
            lifted={lifting}
          />
        </g>
      )}

      {/* connectors */}
      <Arrow pts={[300, 214, 360, 222, 392, 252, 420, 290]} p={k(t, 3.0, 3.7)} />
      <Arrow pts={[982, 208, 930, 218, 900, 252, 878, 290]} p={k(t, 5.4, 6.0)} />
      <Arrow pts={[302, 470, 350, 470, 390, 456, 424, 440]} p={k(t, 8.2, 8.8)} />
      <Arrow pts={[874, 420, 920, 424, 950, 440, 978, 462]} p={k(t, 12.0, 12.6)} />

      {/* bottom flow: noisy market → sector → leader → plan */}
      {pills.map((p, i) => {
        const a = pop(seg(t, p.at, p.at + 0.45))
        return a > 0 ? (
          <g
            key={i}
            transform={`translate(${p.x + p.w / 2} ${p.y + 18}) scale(${a}) translate(${-p.w / 2} -18)`}
          >
            <rect
              width={p.w}
              height="36"
              rx="18"
              fill={p.bg}
              stroke={p.bg === C.card ? C.line : 'none'}
            />
            <text
              x={p.w / 2}
              y="23"
              textAnchor="middle"
              fontSize="14"
              fontWeight={600}
              fill={p.fg}
              style={SANS}
            >
              {p.label}
            </text>
          </g>
        ) : null
      })}
      {pills.slice(1).map((b, i) => {
        const a = pills[i]
        const x0 = a.x + a.w + 6
        const y0 = a.y + 18
        const x1 = b.x - 8
        const y1 = b.y + 18
        const mx = (x0 + x1) / 2
        return (
          <Arrow
            key={i}
            pts={[x0, y0, mx, y0, mx, y1, x1, y1]}
            p={k(t, b.at - 0.3, b.at + 0.05)}
            color={C.muted}
          />
        )
      })}

      {/* hand-written annotations */}
      <Draw d="M1036 266 l10 10 l20 -24" p={k(t, 5.4, 5.8)} color={C.green} width={3.5} />
      <Hand x={1074} y={276} color={C.green} p={k(t, 5.6, 6.1)} rot={-4}>
        {tr('6 phiếu độc lập')}
      </Hand>
      <Hand x={112} y={386} color={C.coral} p={k(t, 8.0, 8.5)} rot={-3}>
        {tr('chờ vượt pivot')} ↘
      </Hand>
      <Hand x={990} y={384} color={C.coral} p={k(t, 10.0, 10.5)} rot={-2}>
        {tr('biết trước khi nào mình sai')}
      </Hand>
      <Hand x={985} y={668} color={C.blue} p={k(t, 14.6, 15.1)} rot={-5} size={17}>
        {tr('kỷ luật > cảm xúc')}
      </Hand>
    </>
  )
}

function KanbanCard({
  x,
  y,
  sym,
  sub,
  p,
  accent,
  lifted,
}: {
  x: number
  y: number
  sym: string
  sub: string
  p: number
  accent?: boolean
  lifted?: boolean
}) {
  if (p <= 0) return null
  return (
    <g opacity={p} transform={`translate(${x} ${y}) rotate(${lifted ? -3 : 0} 64 20)`}>
      {lifted && <rect x="4" y="8" width="128" height="40" rx="6" fill="rgba(7,17,13,.18)" />}
      <rect
        width="128"
        height="40"
        rx="6"
        fill={C.card}
        stroke={accent ? C.ink : C.line}
        strokeWidth={accent ? 1.5 : 1}
      />
      {accent && <rect width="5" height="40" rx="2" fill={C.lime} />}
      <text x="13" y="17" fontSize="13" fontWeight={700} fill={C.ink} style={SANS}>
        {sym}
      </text>
      <text x="13" y="32" fontSize="10.5" fill={C.muted} style={MONO}>
        {sub}
      </text>
    </g>
  )
}

/** App chrome around the board (always visible so t=0 is never a blank frame). */
function Chrome({ data }: { data: LandingData }) {
  const { t: tr } = useI18n()
  const tools = [
    'M-4 -6 L-4 6 L0 3 L3 8 L5 7 L2 2 L6 2 Z',
    'M-5 -6 H5 M0 -6 V7',
    'M-6 -6 H6 V6 H-6 Z',
    'M-6 6 L6 -6',
    'M0 -6 A6 6 0 1 1 -0.1 -6',
    'M-6 6 C -2 -6, 2 6, 6 -6',
  ]
  return (
    <g>
      <rect width={W} height="52" fill={C.card} />
      <line x1="0" y1="52" x2={W} y2="52" stroke={C.line} />
      <circle cx="30" cy="26" r="11" fill={C.lime} />
      <text x="50" y="31" fontSize="14" fill={C.muted} style={SANS}>
        Horsemoon /{' '}
        <tspan fill={C.ink} fontWeight={600}>
          {tr('Kế hoạch tuần')}
        </tspan>
      </text>
      {[C.gold, C.ink, C.blue, C.coral].map((c, i) => (
        <circle key={c} cx={1080 + i * 20} cy="26" r="12" fill={c} stroke="#fff" strokeWidth="2" />
      ))}
      <rect x="1176" y="13" width="88" height="26" rx="6" fill={C.ink} />
      <text
        x="1220"
        y="30"
        textAnchor="middle"
        fontSize="12"
        fontWeight={600}
        fill={C.lime}
        style={SANS}
      >
        {tr('Chia sẻ')}
      </text>
      <rect x="18" y="230" width="36" height="206" rx="10" fill={C.card} stroke={C.line} />
      {tools.map((d, i) => (
        <path
          key={i}
          d={d}
          transform={`translate(36 ${252 + i * 32})`}
          fill="none"
          stroke={i === 0 ? C.ink : C.muted}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ))}
      <text x="24" y="702" fontSize="11" fill={C.muted} style={MONO}>
        {`${tr('PHIÊN')} ${data.asOf} · ${tr('đã lưu mọi thay đổi')}`}
      </text>
      <rect x="1060" y="684" width="112" height="26" rx="13" fill={C.card} stroke={C.line} />
      <text x="1116" y="701" textAnchor="middle" fontSize="12" fill={C.ink} style={MONO}>
        − 100% +
      </text>
    </g>
  )
}

function Title({ t, asOf }: { t: number; asOf: string }) {
  const { t: tr } = useI18n()
  const a = k(t, 0.5, 1.2)
  const b = k(t, 0.8, 1.5)
  const hlW = tr('Cổ phiếu sau.').length * 21.5
  return (
    <g textAnchor="middle">
      <text
        x="640"
        y="112"
        fontSize="12"
        letterSpacing="2.5"
        fill={C.muted}
        opacity={a}
        style={MONO}
      >
        {`HORSEMOON · ${tr('PHIÊN')} ${asOf}`}
      </text>
      <text
        x="640"
        y="162"
        fontSize="46"
        fontWeight={600}
        letterSpacing="-2"
        fill={C.ink}
        opacity={a}
        style={HEAD}
      >
        {tr('Sóng ngành trước.')}
      </text>
      {/* marker highlight, sized from the line length (~0.47em per glyph at 46px) */}
      <rect
        width={hlW * k(t, 1.3, 1.9)}
        height="30"
        fill={C.lime}
        opacity={0.9}
        transform={`translate(${640 - hlW / 2} 186) skewX(-8)`}
      />
      <text
        x="640"
        y="212"
        fontSize="46"
        fontWeight={600}
        letterSpacing="-2"
        fill={C.ink}
        opacity={b}
        style={HEAD}
      >
        {tr('Cổ phiếu sau.')}
      </text>
      <Draw
        d="M560 262 q 10 -6 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0 t 20 0"
        p={k(t, 15.0, 15.6)}
        color={C.coral}
        width={2.5}
      />
      <Hand x={640} y={250} color={C.coral} p={k(t, 15.2, 15.7)} rot={-2}>
        {tr('đừng mua đuổi giá')}
      </Hand>
    </g>
  )
}

/* ---------------------------------------------------------------- player */

export function WhiteboardMotion({ data }: { data: LandingData }) {
  const { t: tr } = useI18n()
  const reduced = useReducedMotion()
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [userPaused, setUserPaused] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const inView = useRef(false)
  const tRef = useRef(0)
  tRef.current = t

  useEffect(() => {
    if (reduced) {
      setPlaying(false)
      setT(SETTLED)
    }
  }, [reduced])

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      let nt = tRef.current + Math.min(0.1, Math.max(0, now - last) / 1000)
      last = now
      if (nt >= LOOP) nt = 0
      tRef.current = nt
      setT(nt)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  useEffect(() => {
    const el = wrap.current
    if (!el || reduced || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      ([e]) => {
        inView.current = e.intersectionRatio >= 0.35
        setPlaying(inView.current && !userPaused)
      },
      { threshold: [0, 0.35, 0.6] },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [reduced, userPaused])

  const toggle = () => {
    if (playing) {
      setUserPaused(true)
      setPlaying(false)
    } else {
      setUserPaused(false)
      if (tRef.current >= SETTLED && reduced) setT(0)
      setPlaying(true)
    }
  }

  const fade = 1 - seg(t, LOOP - 0.5, LOOP)
  const sc = data.showcase
  const label = tr(
    'Bảng trắng động: các nhà phân tích cùng dựng chuỗi bốn bước sóng ngành, cổ phiếu dẫn dắt, điểm mua và kỷ luật.',
  )

  return (
    <div ref={wrap} className="relative" data-whiteboard>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
        role="img"
        aria-label={`${label} ${sc.symbol}, ${data.asOf}.`}
      >
        <defs>
          <pattern id="hm-wb-dots" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.3" fill={C.dot} />
          </pattern>
          <clipPath id="hm-wb-clip">
            <rect y="52" width={W} height={H - 52} />
          </clipPath>
        </defs>
        <rect width={W} height={H} fill={C.paper} />
        <g clipPath="url(#hm-wb-clip)">
          <g transform={reduced ? undefined : camera(t)}>
            <rect width={W} height={H} fill="url(#hm-wb-dots)" />
            <g opacity={fade}>
              <Title t={t} asOf={data.asOf} />
              <Board data={data} t={t} />
              {CREW.map((c) => (
                <Cursor key={c.name} c={c} t={t} />
              ))}
            </g>
          </g>
        </g>
        <Chrome data={data} />
      </svg>
      <button
        type="button"
        onClick={toggle}
        className={cn(
          buttonVariants({ variant: 'outline', size: 'sm' }),
          'absolute right-3 bottom-3 !px-2 sm:right-4 sm:bottom-4',
        )}
        aria-label={tr(playing ? 'Tạm dừng' : 'Phát')}
      >
        {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
      </button>
    </div>
  )
}
