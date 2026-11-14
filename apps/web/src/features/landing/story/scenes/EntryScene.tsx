/** Chapter 3: the chart draws itself up to the pivot. */
import type { ReactNode } from 'react'
import { fmtP, fmtPct, toneColor } from '../../../../lib/format'
import { Candles } from './Candles'
import { NS, Ov, Readout, Stage, hair, useL, win, type SceneProps } from './shared'

export function EntryScene({ data, m }: SceneProps) {
  const { t, L } = useL()
  const sc = data.showcase
  const { box, vol, candles, pivotY, lastY } = m.chart
  const last = candles[candles.length - 1]
  const gx = box.x + box.w + 8
  // keep the last-price tag clear of the pivot tag
  const lastTagY =
    lastY == null
      ? 0
      : pivotY == null
        ? lastY
        : lastY >= pivotY
          ? Math.max(lastY, pivotY + 26)
          : Math.min(lastY, pivotY - 26)
  return (
    <>
      <Stage
        label={L(
          `Biểu đồ nến ${candles.length} phiên của ${sc.symbol}` +
            (sc.pivot != null ? `, pivot ${fmtP(sc.pivot)}` : '') +
            `, giá gần nhất ${fmtP(sc.price)}.`,
          `${candles.length}-session candles of ${sc.symbol}` +
            (sc.pivot != null ? `, pivot ${fmtP(sc.pivot)}` : '') +
            `, last price ${fmtP(sc.price)}.`,
        )}
        overlays={
          <>
            {pivotY != null && sc.pivot != null && (
              <Ov x={gx} y={pivotY} a={0.7} b={0.85} cls="tl-rise" anchor="0, -50%" hideXs>
                <span className="story-tag" style={{ color: 'var(--gold)' }}>
                  PIVOT {fmtP(sc.pivot)}
                </span>
              </Ov>
            )}
            {last && lastY != null && (
              <>
                <Ov x={gx} y={lastTagY} a={0.84} b={1} cls="tl-rise" anchor="0, -50%">
                  <span className="story-tag num">
                    {fmtP(sc.price)}{' '}
                    <span className="hidden sm:inline" style={{ color: toneColor(sc.change) }}>
                      {fmtPct(sc.change)}
                    </span>
                  </span>
                </Ov>
                <Ov
                  x={last.x + last.w / 2}
                  y={vol.y + vol.h - last.vH - 6}
                  a={0.84}
                  b={1}
                  cls="tl-rise"
                  anchor="-100%, -100%"
                >
                  <span className="story-tag num">
                    {t('KL')} {sc.volX.toFixed(2)}×
                  </span>
                </Ov>
              </>
            )}
          </>
        }
      >
        <Candles chart={m.chart} anim />
        {pivotY != null && (
          <g className="tl tl-wipe" style={win(0.62, 0.85)}>
            <line
              x1={box.x}
              x2={box.x + box.w}
              y1={pivotY}
              y2={pivotY}
              strokeDasharray="6 5"
              strokeWidth={1.25}
              style={{ stroke: 'var(--gold)' }}
              {...NS}
            />
            <rect x={box.x} y={pivotY - 4} width={box.w} height={8} fill="none" />
          </g>
        )}
        {last && lastY != null && (
          <circle
            cx={last.x + last.w / 2}
            cy={lastY}
            r={7}
            className="tl tl-pop"
            style={{ ...win(0.8, 0.92), ...hair, stroke: 'var(--foreground)' }}
            {...NS}
          />
        )}
      </Stage>
      <Readout
        items={[
          [L('Giá', 'Price'), fmtP(sc.price)],
          [L('Biến động', 'Change'), fmtPct(sc.change), toneColor(sc.change)],
          ...(sc.pivot != null
            ? ([['Pivot', fmtP(sc.pivot), 'var(--gold)']] as [string, ReactNode, string][])
            : []),
          [`${t('KL')} / 20`, `${sc.volX.toFixed(2)}×`],
        ]}
      />
    </>
  )
}
