/** Chapter 4: the plan levels on the same chart, or the honest no-plan state. */
import type { ReactNode } from 'react'
import { VERDICTS, stageColor } from '../../../../lib/domain'
import { fmtP, fmtPct } from '../../../../lib/format'
import { planState, showcaseRow } from '../model'
import { Candles } from './Candles'
import { NS, Ov, Readout, Stage, hair, useL, win, type SceneProps } from './shared'

const LEVEL_STYLE = {
  t2: { color: 'var(--mint)' },
  t1: { color: 'var(--mint)' },
  zone: { color: 'var(--lime)' },
  stop: { color: 'var(--coral)' },
} as const

export function PlanScene({ data, m }: SceneProps) {
  const { t, L } = useL()
  const sc = data.showcase
  const { box, pivotY } = m.chart
  const plan = m.plan
  const right = box.x + box.w
  // 'none' = certain there is no plan (the stage carries none); 'hidden' = the loader gave no
  // plan for another reason, so the page must not claim there is none (model.ts planState).
  const state = planState(data)
  const stage = showcaseRow(data)?.stage
  const facts: [string, ReactNode, string?][] = [
    ...(state === 'none' && stage
      ? ([[L('Giai đoạn giá', 'Price stage'), t(stage), stageColor(stage)]] as [
          string,
          ReactNode,
          string,
        ][])
      : []),
    ...(data.regime
      ? ([[L('Chế độ thị trường', 'Market regime'), t(data.regime.label)]] as [string, ReactNode][])
      : []),
    [
      L('Kết luận', 'Verdict'),
      `${t(VERDICTS[sc.verdict].label)} · ${sc.convergence}/100`,
      VERDICTS[sc.verdict].color,
    ],
    ...(sc.pivot != null
      ? ([
          [
            L('Giá / pivot', 'Price / pivot'),
            `${fmtP(sc.price)} / ${fmtP(sc.pivot)}`,
            sc.price >= sc.pivot ? 'var(--lime)' : 'var(--coral)',
          ],
        ] as [string, ReactNode, string][])
      : []),
  ]
  const name = (k: keyof typeof LEVEL_STYLE) =>
    k === 't2'
      ? t('MỤC TIÊU 2')
      : k === 't1'
        ? t('MỤC TIÊU 1')
        : k === 'zone'
          ? t('VÙNG MUA')
          : t('DỪNG LỖ')
  const lv = (k: keyof typeof LEVEL_STYLE) => plan?.levels.find((l) => l.key === k)
  const t1 = lv('t1')
  const stop = lv('stop')
  const zone = lv('zone')
  const t2 = lv('t2')
  const bx = box.x + 16
  return (
    <>
      <Stage
        label={
          plan
            ? L(
                `Kế hoạch giao dịch ${sc.symbol}: vùng mua ${fmtP(plan.levels[2].price2)} đến ${fmtP(plan.levels[2].price)}, dừng lỗ ${fmtP(plan.levels[3].price)}, R:R 1:${plan.rr.toFixed(2)}.`,
                `Trade plan for ${sc.symbol}: buy zone ${fmtP(plan.levels[2].price2)} to ${fmtP(plan.levels[2].price)}, stop ${fmtP(plan.levels[3].price)}, R:R 1:${plan.rr.toFixed(2)}.`,
              )
            : state === 'none'
              ? L(`${sc.symbol} chưa có kế hoạch giao dịch.`, `${sc.symbol} has no trade plan.`)
              : L(
                  `Kế hoạch giao dịch của ${sc.symbol} không hiển thị trên trang này.`,
                  `The trade plan for ${sc.symbol} is not shown on this page.`,
                )
        }
        overlays={
          plan ? (
            <>
              {plan.levels.map((l, i) => {
                const a = 0.1 + i * 0.15
                const s = LEVEL_STYLE[l.key]
                return (
                  <Ov
                    key={l.key}
                    x={right - 8}
                    y={l.y - 4}
                    a={a + 0.1}
                    b={a + 0.25}
                    cls="tl-rise"
                    anchor="-100%, -100%"
                  >
                    <span className="story-tag num" style={{ color: s.color }}>
                      <span className="f-mono hidden sm:inline">{name(l.key)} </span>
                      {l.price2 != null ? (
                        <>
                          <span className="hidden sm:inline">{fmtP(l.price2)}–</span>
                          {fmtP(l.price)}
                        </>
                      ) : (
                        fmtP(l.price)
                      )}
                      {l.pct != null && <span className="hidden sm:inline"> {fmtPct(l.pct)}</span>}
                    </span>
                  </Ov>
                )
              })}
              {t1 && stop && (
                <Ov
                  x={bx + 10}
                  y={(t1.y + stop.y) / 2}
                  a={0.88}
                  b={1}
                  cls="tl-pop"
                  anchor="0, -50%"
                >
                  <span className="story-tag num">R:R 1:{plan.rr.toFixed(2)}</span>
                </Ov>
              )}
            </>
          ) : state === 'hidden' ? (
            <Ov x={box.x + 28} y={box.y + 28} a={0.16} b={0.34} cls="tl-rise" anchor="0, 0">
              <div className="story-card">
                <p className="f-head text-[16px] leading-tight sm:text-[24px]">
                  {L(
                    `Kế hoạch của ${sc.symbol} không hiển thị trên trang này.`,
                    `The plan for ${sc.symbol} is not shown on this page.`,
                  )}
                </p>
                <p className="c-muted mt-3 text-[12px] sm:text-[14px]">
                  {L('Mở mã trong ứng dụng để xem.', 'Open the stock in the app to see it.')}
                </p>
              </div>
            </Ov>
          ) : (
            // The honest state: no plan today. Said as the scene's statement, with the facts
            // behind it arriving one by one.
            <Ov x={box.x + 28} y={box.y + 28} a={0.16} b={0.34} cls="tl-rise" anchor="0, 0">
              <div className="story-card">
                <p className="f-head text-[16px] leading-tight sm:text-[24px]">
                  {L(
                    `Phiên này ${sc.symbol} chưa có kế hoạch.`,
                    `No plan for ${sc.symbol} this session.`,
                  )}
                </p>
                <dl className="story-facts">
                  {facts.map(([k, v, color], i) => (
                    <div
                      key={k}
                      className="tl tl-rise"
                      style={win(0.34 + i * 0.12, 0.5 + i * 0.12)}
                    >
                      <dt className="c-subtle">{k}</dt>
                      <dd className="num" style={{ color: color ?? 'var(--foreground)' }}>
                        {v}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p
                  className="tl tl-fade mt-3 text-[12px] sm:text-[14px]"
                  style={win(0.34 + facts.length * 0.12, 0.5 + facts.length * 0.12)}
                >
                  {L('Không có kế hoạch thì không vào lệnh.', 'No plan, no order.')}
                </p>
              </div>
            </Ov>
          )
        }
      >
        <g opacity={plan ? 0.45 : 0.32}>
          <Candles chart={m.chart} anim={false} />
        </g>
        {!plan && pivotY != null && (
          <line
            x1={box.x}
            x2={right}
            y1={pivotY}
            y2={pivotY}
            strokeDasharray="6 5"
            strokeWidth={1.25}
            style={{ stroke: 'var(--gold)' }}
            {...NS}
          />
        )}
        {plan && (
          <>
            {zone && zone.y2 != null && (
              <rect
                x={box.x}
                y={zone.y}
                width={box.w}
                height={zone.y2 - zone.y}
                className="tl tl-fade"
                style={{ ...win(0.4, 0.6), fill: 'rgba(var(--lime-rgb), .14)' }}
              />
            )}
            {plan.levels.map((l, i) => {
              const a = 0.1 + i * 0.15
              return (
                <line
                  key={l.key}
                  x1={right}
                  x2={box.x}
                  y1={l.y}
                  y2={l.y}
                  pathLength={1}
                  className="tl tl-draw"
                  style={{ ...win(a, a + 0.25), stroke: LEVEL_STYLE[l.key].color }}
                  strokeWidth={1.5}
                  {...NS}
                />
              )
            })}
            {t1 && stop && (
              <path
                d={`M${bx + 6} ${t1.y}H${bx}V${stop.y}H${bx + 6}`}
                pathLength={1}
                className="tl tl-draw"
                style={{ ...win(0.8, 0.95), ...hair, stroke: 'var(--foreground)' }}
                {...NS}
              />
            )}
          </>
        )}
      </Stage>
      <Readout
        items={
          plan && zone && stop && t1 && t2
            ? [
                [t('VÙNG MUA'), `${fmtP(zone.price2)}–${fmtP(zone.price)}`, 'var(--lime)'],
                [t('DỪNG LỖ'), `${fmtP(stop.price)} (${fmtPct(stop.pct ?? 0)})`, 'var(--coral)'],
                [t('MỤC TIÊU 1'), fmtP(t1.price), 'var(--mint)'],
                [t('MỤC TIÊU 2'), fmtP(t2.price), 'var(--mint)'],
                ['R:R', `1:${plan.rr.toFixed(2)}`],
                ...(plan.size != null
                  ? ([[t('TỶ TRỌNG'), `${plan.size}%`]] as [string, ReactNode][])
                  : []),
              ]
            : facts
        }
      />
    </>
  )
}
