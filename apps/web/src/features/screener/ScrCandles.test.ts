import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Bar } from '../../lib/market/types'
import { ScrCandles } from './ScrCandles'

const bar = (day: number, o: number, h: number, l: number, c: number, v: number): Bar => ({
  d: `${String(day).padStart(2, '0')}/03`,
  y: 2024,
  m: 3,
  o,
  h,
  l,
  c,
  v,
})

// 20 sessions: two thin outliers at the extremes (10-11 and 19-20), the rest heavy around 14-16.
const BARS: Bar[] = Array.from({ length: 20 }, (_, i) =>
  i === 0
    ? bar(1, 10.2, 11, 10, 10.8, 100)
    : i === 19
      ? bar(20, 19.2, 20, 19, 19.5, 100)
      : bar(i + 1, 14.8, 16, 14, 15.2, 1000),
)

const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(ScrCandles, { bars: BARS, n: 20, label: 'chart', ...props }))

const attrNum = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)
  return m ? Number(m[1]) : NaN
}
const attrStr = (tag: string, name: string) =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1]

/** Rects drawn in the profile strip: right of x = 640 - 96, candle bodies (`<g><line/><rect/></g>`) excluded. */
const profileRects = (svg: string) =>
  (
    svg.replace(/<g><line [^>]*><\/line><rect [^>]*><\/rect><\/g>/g, '').match(/<rect [^>]*>/g) ??
    []
  ).filter((t) => attrNum(t, 'x') >= 544)

describe('ScrCandles without profile', () => {
  it('draws the same SVG as before: full-width candles, no profile marks', () => {
    const svg = render()
    expect(svg).toContain('viewBox="0 0 640 172"')
    expect(svg).toContain('aria-label="chart"')
    // bw = 640 / 20 = 32, so the first wick sits at x = 16 and the last at x = 624.
    expect(svg).toMatch(/<line x1="16" x2="16"/)
    expect(svg).toMatch(/<line x1="624" x2="624"/)
    expect(svg.match(/<line /g)).toHaveLength(20)
    expect(svg.match(/<rect /g)).toHaveLength(20)
    expect(svg).not.toContain('POC')
    expect(profileRects(svg)).toHaveLength(0)
  })

  it('an undefined profile prop renders byte-identical markup to omitting it', () => {
    expect(render({ profile: undefined })).toBe(render())
  })

  it('keeps level lines and the box at full width', () => {
    const svg = render({
      box: { from: '2024-03-05', hh: 16, ll: 14, color: '#00ff00' },
      lines: [{ v: 15, l: 'R', c: '#ffffff' }],
    })
    expect(svg).toMatch(/<line x1="0" x2="640"/)
    // box starts at bar index 4 -> x = 4 * 32 and spans the remaining 16 bars.
    expect(svg).toMatch(/<rect x="128"[^>]*width="512"/)
  })
})

describe('ScrCandles with profile', () => {
  const profile = { from: '2024-03-01' }
  const svg = render({ profile })

  it('adds a profile strip right of the candles without producing NaN', () => {
    expect(svg).not.toMatch(/NaN|undefined|Infinity/)
    const rects = profileRects(svg)
    expect(rects.length).toBeGreaterThanOrEqual(3)
    for (const t of rects) {
      expect(attrNum(t, 'x') + attrNum(t, 'width')).toBeLessThanOrEqual(640)
      expect(attrNum(t, 'width')).toBeGreaterThan(0)
    }
  })

  it('rounds every profile coordinate to an integer', () => {
    expect(profileRects(svg).length).toBeGreaterThan(0)
    for (const t of profileRects(svg)) {
      for (const a of ['x', 'y', 'width', 'height']) {
        expect(Number.isInteger(attrNum(t, a)), `${a} in ${t}`).toBe(true)
      }
    }
  })

  it('shades the value area apart from the other bins and marks the POC', () => {
    const fills = new Set(profileRects(svg).map((t) => attrStr(t, 'fill')))
    expect(fills.size).toBeGreaterThanOrEqual(2)
    expect(svg).toContain('POC')
    // dashed POC line across the candles, at an integer y
    const poc = (svg.match(/<line [^>]*>/g) ?? []).find(
      (t) => attrStr(t, 'stroke-dasharray') != null && attrNum(t, 'x2') <= 640,
    )
    expect(poc).toBeDefined()
    expect(Number.isInteger(attrNum(poc!, 'y1'))).toBe(true)
  })

  it('squeezes candles into the width left of the strip', () => {
    // bw = (640 - 96) / 20 = 27.2, so the first wick sits at 13.6 instead of 16.
    expect(svg).toMatch(/<line x1="13\.6" x2="13\.6"/)
    expect(svg).not.toMatch(/<line x1="16" x2="16"/)
  })

  it('stops level lines and the box before the strip', () => {
    const s = render({
      profile,
      box: { from: '2024-03-05', hh: 16, ll: 14, color: '#00ff00' },
      lines: [{ v: 15, l: 'R', c: '#ffffff' }],
    })
    expect(s).not.toMatch(/<line x1="0" x2="640"/)
    expect(s).toMatch(/<line x1="0" x2="544"/)
  })

  it('draws no profile when the window start is not in the bars', () => {
    const s = render({ profile: { from: '2030-01-01' } })
    expect(profileRects(s)).toHaveLength(0)
    expect(s).not.toContain('POC')
  })
})

// Follow-up TS2/TS3/R2: POC figures as readable HTML under the chart, only when a profile is drawn.
describe('ScrCandles profile caption', () => {
  const profile = { from: '2024-03-01', estimateLabel: 'EST', closeLabel: 'Close' }
  const html = render({ profile })
  const svgPart = html.slice(0, html.indexOf('</svg>') + 6)
  const after = html.slice(html.indexOf('</svg>') + 6)

  it('keeps no POC text inside the SVG', () => {
    expect(svgPart).not.toMatch(/<text[^>]*>[^<]*POC/)
  })

  it('puts the estimate label, POC price and close vs POC in an HTML caption after the SVG', () => {
    expect(after).toMatch(/^<div[^>]*>/)
    expect(after).toContain('EST')
    expect(after).toMatch(/POC \d/)
    expect(after).toContain('Close')
  })

  it('renders no caption when no profile is drawn', () => {
    const s = render({ profile: { ...profile, from: '2030-01-01' } })
    expect(s.endsWith('</svg>')).toBe(true)
    expect(s).not.toContain('EST')
  })
})
