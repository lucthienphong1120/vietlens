import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EN } from '../../locales/en'
import type { VerdictPerfV } from '../../lib/market/factor-view'
import { VerdictPerf, fillPct } from './VerdictPerf'

vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ invalidate: () => {} }),
}))

const perf = (over: Partial<VerdictPerfV> = {}): VerdictPerfV => ({
  history: 'complete',
  computedAt: '2027-02-07T06:00:00+07:00',
  targetFrom: '2023-01-03',
  filledTo: '2025-11-19',
  scoresFrom: '2023-01-03',
  scoresTo: '2027-02-05',
  rows: [
    {
      verdict: 'early',
      trades: 640,
      winRate: 0.358,
      meanR: -0.12,
      meanSessions: 9.4,
      enough: true,
    },
    { verdict: 'entry', trades: 12, winRate: null, meanR: null, meanSessions: null, enough: false },
  ],
  ...over,
})
const html = (p: VerdictPerfV | null, down = false) =>
  renderToStaticMarkup(createElement(VerdictPerf, { perf: p, down }))

describe('VerdictPerf', () => {
  it('shows a losing verdict as it is and marks only the short sample', () => {
    const h = html(perf())
    expect(h).toContain('35.8%')
    expect(h).toContain('−0.12')
    expect(h.match(/>Chưa đủ dữ liệu để kết luận</g)).toHaveLength(1)
    expect(h).not.toContain('Chưa chấm lại đủ')
  })
  it('says the range is short when filling stopped', () => {
    expect(html(perf({ history: 'stalled' }))).toContain('Chưa chấm lại đủ các phiên cũ')
  })
  it('shows only progress while filling', () => {
    const h = html(perf({ history: 'filling', filledTo: '2024-01-03', scoresFrom: '2025-01-03' }))
    expect(h).toContain('03/01/2024')
    expect(h).toContain('aria-valuenow="50"')
    expect(h).not.toContain('35.8%')
  })
  it('tells an outage from "not computed yet"', () => {
    expect(html(null)).toContain('Chưa có kết quả')
    expect(html(null, true)).toContain('Chưa tải được kết quả của các kết luận')
  })
  it('progress stays within 0–100', () => {
    const p = (filledTo: string | null, scoresFrom = '2025-01-01') =>
      fillPct({ targetFrom: '2023-01-01', filledTo, scoresFrom })
    expect([p(null), p('2023-01-01'), p('2026-01-01'), p('2024-01-01', '2023-01-01')]).toEqual([
      0, 0, 100, 100,
    ])
  })
  it('table heads have an English entry', () => {
    expect(
      ['Số lệnh', 'Tỷ lệ thắng', 'R trung bình', 'Số phiên giữ'].filter((s) => !(s in EN)),
    ).toEqual([])
  })
})
