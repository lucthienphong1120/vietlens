/**
 * Motion film scenes (prototype §8.3). Each scene is a pure function of the scene
 * progress `p` (0–1) so the film is scrubbable and any frame can be shown statically.
 * Colours are CSS variables (both themes); brand mark uses BRAND.
 */
import { useMemo } from 'react'
import { ANALYSTS, PHASES, VERDICTS, phaseOf, type PhaseKey } from '../../../lib/domain'
import { clamp, fmtP, fmtPct, fmtSigned, hash, mix, scoreColor } from '../../../lib/format'
import { BRAND } from '../../../lib/theme'
import { useI18n } from '../../../lib/i18n'
import type { SectorWave } from '../../../lib/market/types'
import { CHAIN } from '../content'
import { HM_HORSE_PATH, ease, seg } from '../primitives'
import { FH, FW, type FilmCtx } from './model'

export interface SceneProps {
  p: number
  t: number
  ctx: FilmCtx
}

const HEAD = { className: 'f-head', fontWeight: 500 } as const
const MONO = { className: 'f-mono' } as const

function FilmTitle({
  step,
  title,
  sub,
  p,
}: {
  step: string
  title: string
  sub?: string
  p: number
}) {
  const { t } = useI18n()
  const a = ease(seg(p, 0.02, 0.18))
  return (
    <g opacity={a} transform={`translate(0 ${(1 - a) * 10})`}>
      <text x="72" y="96" {...MONO} fontSize="13" letterSpacing="3" fill="var(--lime-soft)">
        {t(step)}
      </text>
      <text x="72" y="146" {...HEAD} fontSize="46" fill="var(--foreground)">
        {t(title)}
      </text>
      {sub && (
        <text x="72" y="180" fontSize="17" fill="var(--muted-foreground)">
          {sub}
        </text>
      )}
    </g>
  )
}

export function SceneNoise({ p, t, ctx }: SceneProps) {
  const { t: tr, lang } = useI18n()
  const tick = Math.floor(t * 7)
  const calm = ease(seg(p, 0.5, 0.78))
  const cells = ctx.cells.map((s, i) => {
    const r = Math.floor(i / 8)
    const c = i % 8
    const h = hash(s.symbol + (p < 0.5 ? tick : 0))
    const isKeep = ctx.keep.includes(i)
    const lit = isKeep && calm > 0.5
    const v = lit ? s.change : (h % 900) / 100 - 4.2
    const col = lit
      ? 'var(--lime)'
      : v > 0
        ? 'var(--lime)'
        : v < -0.3
          ? 'var(--coral)'
          : 'var(--gold)'
    const flick = p < 0.5 ? 0.35 + (h % 60) / 100 : 1
    const op = isKeep ? 1 : 1 - calm * 0.88
    const x = 72 + c * 142
    const y = 250 + r * 92
    return (
      <g key={s.symbol} opacity={op}>
        <rect
          x={x}
          y={y}
          width="130"
          height="78"
          fill={lit ? mix('var(--lime)', 10) : 'var(--panel)'}
          stroke={lit ? mix('var(--lime)', 60) : 'var(--line)'}
        />
        <text x={x + 12} y={y + 30} {...MONO} fontSize="16" fill="var(--foreground)">
          {s.symbol}
        </text>
        <text x={x + 12} y={y + 58} {...MONO} fontSize="15" fill={col} opacity={flick}>
          {fmtPct(v)}
        </text>
      </g>
    )
  })
  const a1 = 1 - seg(p, 0.42, 0.52)
  const a2 = seg(p, 0.55, 0.68)
  return (
    <g>
      <text x="72" y="96" {...MONO} fontSize="13" letterSpacing="3" fill="var(--lime-soft)">
        HORSEMOON · {tr('PHIM 30 GIÂY')}
      </text>
      <text
        x="72"
        y="160"
        {...HEAD}
        fontSize="64"
        fill="var(--foreground)"
        opacity={a1 * ease(seg(p, 0.03, 0.15))}
      >
        {tr('Thị trường rất ồn.')}
      </text>
      <text x="72" y="160" {...HEAD} fontSize="64" fill="var(--lime)" opacity={a2}>
        {tr('Hãy nghe đúng nhịp.')}
      </text>
      <text x="72" y="204" fontSize="18" fill="var(--muted-foreground)" opacity={a2}>
        {lang === 'en'
          ? `The ${ctx.keep.length} tickers still lit are the ${ctx.keep.length} that qualify today.`
          : `${ctx.keep.length} mã còn sáng là ${ctx.keep.length} mã đủ điều kiện hôm nay.`}
      </text>
      {cells}
    </g>
  )
}

/** Interpolated tail position; k = 0 is the current week, larger = older. */
export function tailAt(s: SectorWave, k: number): [number, number] {
  const max = s.tail.length - 1
  const kk = clamp(k, 0, max)
  const k0 = Math.floor(kk)
  const k1 = Math.min(max, k0 + 1)
  const f = kk - k0
  return [
    s.tail[k0][0] + (s.tail[k1][0] - s.tail[k0][0]) * f,
    s.tail[k0][1] + (s.tail[k1][1] - s.tail[k0][1]) * f,
  ]
}

export function SceneRRG({ p, ctx }: SceneProps) {
  const { t: tr, lang } = useI18n()
  const en = lang === 'en'
  const box = { x: 600, y: 120, w: 560, h: 490 }
  const { lo, span } = ctx.rrg
  const sx = (v: number) => box.x + ((clamp(v, lo, lo + span) - lo) / span) * box.w
  const sy = (v: number) => box.y + (1 - (clamp(v, lo, lo + span) - lo) / span) * box.h
  const maxK = Math.min(12, ...ctx.sectors.map((s) => s.tail.length - 1))
  const k = maxK * (1 - ease(seg(p, 0.12, 0.82)))
  const qa = ease(seg(p, 0, 0.14))
  const hi = ease(seg(p, 0.82, 0.95))
  const focus = ctx.sector
  const fp = focus ? tailAt(focus, k) : null
  const top = ctx.sectors
    .slice()
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
  const quads: [PhaseKey, number, number][] = [
    ['improving', box.x, box.y],
    ['leading', sx(100), box.y],
    ['weakening', sx(100), sy(100)],
    ['lagging', box.x, sy(100)],
  ]
  const cardX = fp ? clamp(sx(fp[0]) - 290, box.x - 40, box.x + box.w - 270) : 0
  const cardY = fp ? clamp(sy(fp[1]) + 30, box.y, box.y + box.h - 56) : 0
  return (
    <g>
      <FilmTitle
        p={p}
        step="BƯỚC 01 / SÓNG NGÀNH"
        title="Dòng tiền đang đi đâu?"
        sub={
          en
            ? `Relative Rotation Graph · ${ctx.sectors.length} sectors · ${maxK} weeks`
            : `Relative Rotation Graph · ${ctx.sectors.length} ngành · ${maxK} tuần`
        }
      />
      <g opacity={qa}>
        {quads.map(([ph, x, y]) => (
          <g key={ph}>
            <rect
              x={x}
              y={y}
              width={box.w / 2}
              height={box.h / 2}
              fill={PHASES[ph].color}
              fillOpacity=".05"
              stroke="var(--line)"
            />
            <text
              x={x + 14}
              y={y + 26}
              {...MONO}
              fontSize="12"
              letterSpacing="2"
              fill={PHASES[ph].color}
            >
              {PHASES[ph].code}
            </text>
          </g>
        ))}
      </g>
      {ctx.sectors.map((s) => {
        const pts: [number, number][] = [tailAt(s, k)]
        for (let i = Math.ceil(k + 0.001); i <= Math.min(maxK, k + 5); i++) pts.push(s.tail[i])
        const pos = pts[0]
        const ph = phaseOf(pos[0], pos[1])
        const dim = hi > 0 && s.id !== focus?.id ? 1 - hi * 0.7 : 1
        return (
          <g key={s.id} opacity={qa * dim}>
            {pts.slice(1).map((q, i) => (
              <line
                key={i}
                x1={sx(pts[i][0])}
                y1={sy(pts[i][1])}
                x2={sx(q[0])}
                y2={sy(q[1])}
                stroke={PHASES[ph].color}
                strokeOpacity={Math.max(0.1, 0.7 - i * 0.12)}
                strokeWidth="2"
              />
            ))}
            <rect
              x={sx(pos[0]) - 7}
              y={sy(pos[1]) - 7}
              width="14"
              height="14"
              fill={PHASES[ph].color}
            />
            <text
              x={sx(pos[0]) + 12}
              y={sy(pos[1]) - 10}
              {...MONO}
              fontSize="13"
              fill="var(--foreground)"
            >
              {tr(s.short)}
            </text>
          </g>
        )
      })}
      {hi > 0 && focus && fp && (
        <g opacity={hi}>
          <rect
            x={sx(fp[0]) - 16}
            y={sy(fp[1]) - 16}
            width="32"
            height="32"
            fill="none"
            stroke="var(--lime)"
            strokeWidth="2"
          />
          <rect
            x={cardX}
            y={cardY}
            width="270"
            height="56"
            fill="var(--background)"
            stroke="var(--lime)"
          />
          <text
            x={cardX + 14}
            y={cardY + 24}
            {...MONO}
            fontSize="12"
            letterSpacing="2"
            fill="var(--lime)"
          >
            {`${tr(focus.short).toUpperCase()} · ${en ? tr(PHASES[focus.phase].label).toUpperCase() : PHASES[focus.phase].code}`}
          </text>
          <text x={cardX + 14} y={cardY + 46} {...MONO} fontSize="14" fill="var(--foreground)">
            {en
              ? `Score ${focus.score} · ${fmtSigned(focus.delta)} this week`
              : `Điểm ${focus.score} · ${fmtSigned(focus.delta)} tuần này`}
          </text>
        </g>
      )}
      <g opacity={ease(seg(p, 0.3, 0.5))}>
        <text x="72" y="300" {...MONO} fontSize="12" letterSpacing="2" fill="var(--subtle)">
          {tr('XẾP HẠNG TUẦN')}
        </text>
        {top.map((s, i) => (
          <g key={s.id} opacity={ease(seg(p, 0.32 + i * 0.06, 0.48 + i * 0.06))}>
            <text x="72" y={344 + i * 52} fontSize="20" fill="var(--foreground)">
              {tr(s.name)}
            </text>
            <rect
              x="72"
              y={356 + i * 52}
              width={(s.score / 100) * 380}
              height="6"
              fill={scoreColor(s.score)}
            />
            <text
              x="470"
              y={344 + i * 52}
              {...MONO}
              fontSize="18"
              textAnchor="end"
              fill={scoreColor(s.score)}
            >
              {s.score}
            </text>
          </g>
        ))}
      </g>
    </g>
  )
}

export function SceneDesk({ p, ctx }: SceneProps) {
  const { t: tr } = useI18n()
  const sc = ctx.sc
  const cxr = 900
  const cyr = 380
  const R = 200
  const eR = ease(seg(p, 0.2, 0.62))
  const ang = (i: number) => -Math.PI / 2 + (i * Math.PI * 2) / 6
  const pt = (i: number, v: number) => [
    cxr + Math.cos(ang(i)) * R * (v / 100),
    cyr + Math.sin(ang(i)) * R * (v / 100),
  ]
  const score = Math.round(sc.convergence * ease(seg(p, 0.3, 0.72)))
  const stamp = ease(seg(p, 0.74, 0.86))
  const verdict = VERDICTS[sc.verdict]
  return (
    <g>
      <FilmTitle
        p={p}
        step="BƯỚC 02 / BÀN PHÂN TÍCH"
        title="Sáu góc nhìn, một kết luận."
        sub={`${sc.symbol} · ${sc.name} · ${sc.exchange}${sc.vn30 ? ' · VN30' : ''}`}
      />
      {ANALYSTS.map((a, i) => {
        const e = ease(seg(p, 0.06 + i * 0.06, 0.34 + i * 0.06))
        const v = sc.scores[i] ?? 0
        const col = scoreColor(v)
        return (
          <g key={a.key} opacity={Math.min(1, e * 2)}>
            <text x="72" y={268 + i * 64} fontSize="19" fill="var(--foreground)">
              {tr(a.name)}
            </text>
            <rect x="72" y={282 + i * 64} width="400" height="8" fill="rgba(var(--hl),.08)" />
            <rect x="72" y={282 + i * 64} width={400 * (v / 100) * e} height="8" fill={col} />
            <text x="520" y={290 + i * 64} {...MONO} fontSize="20" textAnchor="end" fill={col}>
              {Math.round(v * e)}
            </text>
          </g>
        )
      })}
      {[25, 50, 75, 100].map((lv) => (
        <polygon
          key={lv}
          points={ANALYSTS.map((_, i) => pt(i, lv).join(',')).join(' ')}
          fill="none"
          stroke="rgba(var(--hl),.1)"
          opacity={ease(seg(p, 0.1, 0.25))}
        />
      ))}
      <polygon
        points={ANALYSTS.map((_, i) => pt(i, (sc.scores[i] ?? 0) * eR).join(',')).join(' ')}
        fill="var(--lime)"
        fillOpacity=".14"
        stroke="var(--lime)"
        strokeWidth="2.5"
      />
      <rect
        x={cxr - 62}
        y={cyr - 44}
        width="124"
        height="88"
        fill="var(--background)"
        stroke={mix('var(--lime)', 50)}
      />
      <text x={cxr} y={cyr + 14} textAnchor="middle" {...HEAD} fontSize="54" fill="var(--lime)">
        {score}
      </text>
      <text
        x={cxr}
        y={cyr + 34}
        textAnchor="middle"
        {...MONO}
        fontSize="11"
        letterSpacing="2"
        fill="var(--subtle)"
      >
        {tr('HỘI TỤ')}
      </text>
      {stamp > 0 && (
        <g
          opacity={stamp}
          transform={`translate(${cxr + 120} ${cyr - 250}) scale(${1.25 - stamp * 0.25})`}
        >
          <rect x="0" y="0" width="200" height="56" fill={verdict.color} />
          <text x="100" y="37" textAnchor="middle" {...HEAD} fontSize="28" fill="var(--on-fill)">
            {tr(verdict.label)}
          </text>
        </g>
      )}
    </g>
  )
}

export function SceneChart({ p, ctx }: SceneProps) {
  const sc = ctx.sc
  const rows = sc.bars
  const plan = sc.plan
  const { t: tr, lang } = useI18n()
  const en = lang === 'en'
  const geo = useMemo(() => {
    const lo = Math.min(...rows.map((r) => r.l), plan?.stop ?? Infinity) * 0.99
    const hi = Math.max(...rows.map((r) => r.h), plan?.zoneHi ?? -Infinity) * 1.01
    const vmax = Math.max(...rows.map((r) => r.v), 1)
    return { lo, hi, vmax }
  }, [rows, plan])
  if (!rows.length)
    return <FilmTitle p={p} step="BƯỚC 03 / ĐIỂM MUA" title="Mua ở chỗ rủi ro thấp nhất." />
  const box = { x: 72, y: 230, w: 1060, h: 360 }
  const y = (v: number) => box.y + (1 - (v - geo.lo) / (geo.hi - geo.lo)) * box.h
  const step = box.w / rows.length
  const shown = Math.ceil(rows.length * ease(seg(p, 0.02, 0.7)))
  const pv = ease(seg(p, 0.3, 0.5))
  const bo = ease(seg(p, 0.72, 0.84))
  const zone = plan ? ease(seg(p, 0.8, 0.94)) : 0
  const last = rows.length - 1
  const lastBar = rows[last]
  const xLast = box.x + last * step + step / 2
  const breakout = sc.pivot != null && sc.price > sc.pivot
  return (
    <g>
      <FilmTitle
        p={p}
        step="BƯỚC 03 / ĐIỂM MUA"
        title="Mua ở chỗ rủi ro thấp nhất."
        sub={
          sc.pivot != null
            ? en
              ? `Base · pivot ${fmtP(sc.pivot)} · confirming volume`
              : `Nền giá · pivot ${fmtP(sc.pivot)} · khối lượng xác nhận`
            : tr('Nền giá · khối lượng xác nhận')
        }
      />
      {zone > 0 && plan && (
        <rect
          x={xLast - step * 12}
          y={y(plan.zoneHi)}
          width={step * 12 + 40}
          height={y(plan.zoneLo) - y(plan.zoneHi)}
          fill="var(--lime)"
          fillOpacity={0.12 * zone}
        />
      )}
      {sc.pivot != null && (
        <>
          <line
            x1={box.x}
            x2={box.x + box.w * pv}
            y1={y(sc.pivot)}
            y2={y(sc.pivot)}
            stroke="var(--gold)"
            strokeWidth="2"
            strokeDasharray="8 6"
          />
          {pv > 0.9 && (
            <text
              x={box.x + box.w + 8}
              y={y(sc.pivot) + 5}
              {...MONO}
              fontSize="14"
              fill="var(--gold)"
            >
              {fmtP(sc.pivot)}
            </text>
          )}
        </>
      )}
      {rows.slice(0, shown).map((r, i) => {
        const up = r.c >= r.o
        const col = up ? 'var(--lime)' : 'var(--coral)'
        const x = box.x + i * step + step / 2
        const isLast = i === last
        const vh = (r.v / geo.vmax) * 60
        return (
          <g key={i} opacity={isLast ? 0.4 + bo * 0.6 : 1}>
            <line x1={x} x2={x} y1={y(r.h)} y2={y(r.l)} stroke={col} strokeWidth="1.5" />
            <rect
              x={x - step * 0.32}
              y={y(Math.max(r.o, r.c))}
              width={step * 0.64}
              height={Math.max(2, Math.abs(y(r.o) - y(r.c)))}
              fill={up ? col : 'var(--background)'}
              stroke={col}
              strokeWidth="1.5"
            />
            <rect
              x={x - step * 0.32}
              y={box.y + box.h + 70 - vh}
              width={step * 0.64}
              height={vh}
              fill={col}
              opacity={isLast ? 0.95 : 0.35}
            />
          </g>
        )
      })}
      {bo > 0 && (
        <g opacity={bo}>
          <rect
            x={xLast - 300}
            y={y(lastBar.h) - 70}
            width="270"
            height="54"
            fill="var(--background)"
            stroke="var(--lime)"
          />
          <text
            x={xLast - 286}
            y={y(lastBar.h) - 46}
            {...MONO}
            fontSize="13"
            letterSpacing="2"
            fill="var(--lime)"
          >
            {`${breakout ? 'BREAKOUT' : tr('PHIÊN CUỐI')} · ${fmtPct(sc.change)}`}
          </text>
          <text
            x={xLast - 286}
            y={y(lastBar.h) - 26}
            {...MONO}
            fontSize="13"
            fill="var(--foreground)"
          >
            {en
              ? `Volume ${sc.volX.toFixed(2)}× 20D avg`
              : `Khối lượng ${sc.volX.toFixed(2)}× TB20`}
          </text>
          <line
            x1={xLast - 30}
            y1={y(lastBar.h) - 43}
            x2={xLast - 6}
            y2={y(lastBar.h) - 6}
            stroke="var(--lime)"
          />
        </g>
      )}
      {zone > 0 && plan && (
        <text
          x={xLast - step * 12}
          y={y(plan.zoneHi) - 8}
          {...MONO}
          fontSize="13"
          letterSpacing="2"
          fill="var(--lime)"
          opacity={zone}
        >
          {`${tr('VÙNG MUA')} ${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}`}
        </text>
      )}
    </g>
  )
}

export function planTiles(ctx: FilmCtx): [string, string, string][] {
  const P = ctx.sc.plan
  if (!P)
    return [
      ['VÙNG MUA', '—', 'var(--lime)'],
      ['DỪNG LỖ', '—', 'var(--coral)'],
      ['MỤC TIÊU 1', '—', 'var(--foreground)'],
      ['MỤC TIÊU 2', '—', 'var(--foreground)'],
      ['R:R', '—', 'var(--mint)'],
      ['TỶ TRỌNG', '—', 'var(--gold)'],
    ]
  return [
    ['VÙNG MUA', `${fmtP(P.zoneLo)}–${fmtP(P.zoneHi)}`, 'var(--lime)'],
    ['DỪNG LỖ', `${fmtP(P.stop)} · ${fmtPct(P.stopPct, 1)}`, 'var(--coral)'],
    ['MỤC TIÊU 1', `${fmtP(P.t1)} · ${fmtPct(P.t1Pct, 1)}`, 'var(--foreground)'],
    ['MỤC TIÊU 2', `${fmtP(P.t2)} · ${fmtPct(P.t2Pct, 1)}`, 'var(--foreground)'],
    ['R:R', `1:${P.rr.toFixed(2)}`, 'var(--mint)'],
    // size is null (WS-E) or NaN (older parsePlan) when the plan has no suggested weight
    ['TỶ TRỌNG', P.size == null || Number.isNaN(P.size) ? '—' : `${P.size}% vốn`, 'var(--gold)'],
  ]
}

export function ScenePlan({ p, ctx }: SceneProps) {
  const tiles = planTiles(ctx)
  const { t: tr, lang } = useI18n()
  const chainA = seg(p, 0.5, 0.82)
  const end = ease(seg(p, 0.86, 0.97))
  return (
    <g>
      <g opacity={1 - end}>
        <FilmTitle
          p={p}
          step="BƯỚC 04 / KỶ LUẬT"
          title="Biết trước khi nào mình sai."
          sub={
            ctx.sc.plan
              ? lang === 'en'
                ? `${ctx.sc.symbol} trade plan · recalculated whenever price moves`
                : `Kế hoạch giao dịch ${ctx.sc.symbol} · tính lại mỗi khi giá đổi`
              : `${ctx.sc.symbol} · ${tr('chưa có kế hoạch')}`
          }
        />
        {tiles.map(([k, v, c], i) => {
          const e = ease(seg(p, 0.05 + i * 0.05, 0.22 + i * 0.05))
          const x = 72 + (i % 3) * 372
          const yy = 240 + Math.floor(i / 3) * 132
          return (
            <g key={k} opacity={e} transform={`translate(0 ${(1 - e) * 14})`}>
              <rect
                x={x}
                y={yy}
                width="356"
                height="116"
                fill="var(--panel)"
                stroke="var(--line)"
              />
              <text
                x={x + 20}
                y={yy + 34}
                {...MONO}
                fontSize="12"
                letterSpacing="2"
                fill="var(--subtle)"
              >
                {tr(k)}
              </text>
              <text x={x + 20} y={yy + 84} {...MONO} fontSize="32" fill={c}>
                {lang === 'en' ? v.replace(' vốn', ' of capital') : v}
              </text>
            </g>
          )
        })}
        {CHAIN.map((c, i) => {
          const on = chainA * 4 > i
          const x = 72 + i * 280
          return (
            <g key={c.n} opacity={on ? 1 : 0.25}>
              <text
                x={x}
                y="560"
                {...MONO}
                fontSize="12"
                letterSpacing="2"
                fill={on ? 'var(--lime)' : 'var(--subtle)'}
              >
                {c.n}
              </text>
              <text
                x={x}
                y="592"
                {...HEAD}
                fontSize="26"
                fill={on ? 'var(--foreground)' : 'var(--subtle)'}
              >
                {tr(c.k)}
              </text>
              {i < 3 && (
                <text x={x + 236} y="592" fontSize="24" fill={on ? 'var(--lime)' : 'var(--subtle)'}>
                  →
                </text>
              )}
            </g>
          )
        })}
      </g>
      {end > 0 && (
        <g opacity={end}>
          <g transform={`translate(${FW / 2 - 186} ${FH / 2 - 54}) scale(1.25)`}>
            <circle cx="32" cy="32" r="31" fill={BRAND.lime} />
            <path d={HM_HORSE_PATH} fill={BRAND.ink} />
            <circle cx="34.6" cy="20.4" r="2" fill={BRAND.lime} />
          </g>
          <text
            x={FW / 2 - 92}
            y={FH / 2 + 4}
            className="f-head"
            fontWeight="600"
            fontSize="60"
            fill="var(--foreground)"
          >
            horse<tspan fill="var(--lime)">moon</tspan>
          </text>
          <text
            x={FW / 2}
            y={FH / 2 + 52}
            textAnchor="middle"
            fontSize="20"
            fill="var(--muted-foreground)"
          >
            {tr('Thấy con sóng trước đám đông.')}
          </text>
          <text
            x={FW / 2}
            y={FH / 2 + 92}
            textAnchor="middle"
            {...MONO}
            fontSize="12"
            letterSpacing="1.5"
            fill="var(--subtle)"
          >
            {tr('KHÔNG PHẢI KHUYẾN NGHỊ ĐẦU TƯ')}
          </text>
        </g>
      )}
    </g>
  )
}

export const SCENES = [SceneNoise, SceneRRG, SceneDesk, SceneChart, ScenePlan]
