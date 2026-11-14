/** The candle chart shared by the entry and plan scenes. */
import type { StoryModel } from '../model'
import { NS, hair, win } from './shared'

/** Frame, volume strip and candles. With `anim` it draws itself; otherwise it is simply there. */
export function Candles({ chart, anim }: { chart: StoryModel['chart']; anim: boolean }) {
  const { box, vol, candles } = chart
  return (
    <>
      <g className={anim ? 'tl tl-fade' : ''} style={anim ? win(0, 0.12) : undefined}>
        <rect x={box.x} y={box.y} width={box.w} height={box.h} style={hair} {...NS} />
        <line
          x1={vol.x}
          x2={vol.x + vol.w}
          y1={vol.y + vol.h}
          y2={vol.y + vol.h}
          style={{ stroke: 'var(--line)' }}
          {...NS}
        />
      </g>
      <g className={anim ? 'tl tl-wipe' : ''} style={anim ? win(0.08, 0.7) : undefined}>
        {candles.map((c, i) => {
          const col = c.up ? 'var(--lime)' : 'var(--coral)'
          return (
            <g key={i} style={{ fill: col, stroke: col }}>
              <line x1={c.x + c.w / 2} x2={c.x + c.w / 2} y1={c.yHi} y2={c.yLo} {...NS} />
              <rect
                x={c.x}
                y={c.yTop}
                width={c.w}
                height={c.yBot - c.yTop}
                style={c.up ? { fill: 'var(--panel)' } : undefined}
                {...NS}
              />
              <rect
                x={c.x}
                y={vol.y + vol.h - c.vH}
                width={c.w}
                height={c.vH}
                stroke="none"
                opacity={0.45}
              />
            </g>
          )
        })}
      </g>
    </>
  )
}
