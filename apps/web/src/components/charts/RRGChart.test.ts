// Follow-up TS-4: ticker RRG points are not buttons when nothing can be selected.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RRGChart, type RRGPoint } from './RRGChart'

const pts: RRGPoint[] = [
  {
    id: 'VCB',
    name: 'Vietcombank',
    short: 'VCB',
    phase: 'leading',
    rs: 104,
    mom: 103,
    tail: [
      [104, 103],
      [102, 101],
    ],
  },
  {
    id: 'FPT',
    name: 'FPT Corp',
    short: 'FPT',
    phase: 'lagging',
    rs: 97,
    mom: 98,
    tail: [
      [97, 98],
      [98, 99],
    ],
  },
]
const render = (props: Partial<Parameters<typeof RRGChart>[0]> = {}) =>
  renderToStaticMarkup(createElement(RRGChart, { sectors: pts, ...props }))

describe('RRGChart interactivity', () => {
  it('no button role without onSelect', () => {
    const html = render()
    expect(html).not.toContain('role="button"')
    expect(html).not.toContain('tabindex')
    expect(html).not.toContain('aria-pressed')
    // the points are still drawn and named
    expect(html).toContain('VCB')
    expect(html).toContain('FPT')
  })

  it('custom label prop replaces the sector aria-label', () => {
    const html = render({ label: 'Biểu đồ xoay vòng cổ phiếu' })
    expect(html).toContain('aria-label="Biểu đồ xoay vòng cổ phiếu"')
    expect(html).not.toContain('Biểu đồ xoay vòng ngành (RRG)')
  })

  it('with onSelect points stay role=button', () => {
    const html = render({ onSelect: () => {} })
    expect(html.match(/role="button"/g)).toHaveLength(2)
    expect(html.match(/tabindex="0"/g)).toHaveLength(2)
    expect(html).toContain('aria-pressed="false"')
  })
})
