import { describe, expect, it } from 'vitest'
import { NAV, NAV_FLAT, activeNavId, parentOf, routeMeta } from './nav'

const CHILDREN = [
  ['scr-perf', 'Hiệu suất', '/dashboard/screener/performance'],
  ['scr-acc', 'Tích lũy', '/dashboard/screener/accumulation'],
  ['scr-bounce', 'Hồi & Điều chỉnh', '/dashboard/screener/pullback'],
  ['screener', 'Bộ lọc của bạn', '/dashboard/screener/custom'],
] as const

describe('Bộ lọc nav group', () => {
  it('activeNavId picks the screener child by longest prefix', () => {
    for (const [id, , to] of CHILDREN) {
      expect(activeNavId(to)).toBe(id)
      expect(activeNavId(to + '/')).toBe(id)
    }
    // the builder is its own child, not a Hiệu suất sibling match
    expect(activeNavId('/dashboard/screener/custom')).toBe('screener')
    // other sections are unaffected
    expect(activeNavId('/dashboard/analysis')).toBe('desk')
  })

  it('routeMeta gives CƠ HỘI and the child label', () => {
    expect(routeMeta('/dashboard/screener/pullback')).toEqual({
      section: 'CƠ HỘI',
      path: '/dashboard/screener/pullback',
      label: 'Hồi & Điều chỉnh',
    })
    expect(routeMeta('/dashboard/screener/custom').label).toBe('Bộ lọc của bạn')
    expect(routeMeta('/dashboard/screener/accumulation').section).toBe('CƠ HỘI')
  })

  it('NAV_FLAT holds the 4 children with parent label and not the parent', () => {
    expect(NAV_FLAT.find((n) => n.id === ('scr' as never))).toBeUndefined()
    for (const [id, label, to] of CHILDREN) {
      const it = NAV_FLAT.find((n) => n.id === id)
      expect(it, id).toBeDefined()
      expect(it).toMatchObject({ label, to, parent: 'Bộ lọc' })
    }
    expect(NAV_FLAT.filter((n) => n.parent === 'Bộ lọc')).toHaveLength(4)
    expect(NAV_FLAT.find((n) => n.id === 'desk')!.parent).toBeUndefined()
  })

  it('the CƠ HỘI group has one "Bộ lọc" parent with the 4 children in order', () => {
    const group = NAV.find((g) => g.group === 'CƠ HỘI')!
    const parent = group.items.find((i) => i.id === ('scr' as never))!
    expect(parent.label).toBe('Bộ lọc')
    expect(parent.children!.map((c) => c.id)).toEqual(CHILDREN.map(([id]) => id))
    expect(group.items.some((i) => i.id === 'screener')).toBe(false)
  })

  it('parentOf returns scr for scr-acc', () => {
    expect(parentOf('scr-acc')).toBe('scr')
    expect(parentOf('screener')).toBe('scr')
    expect(parentOf('desk')).toBeNull()
  })

  it('Biểu đồ nav item routes to /dashboard/chart', () => {
    const it = NAV_FLAT.find((n) => n.id === ('chart' as never))
    expect(it).toMatchObject({ label: 'Biểu đồ', to: '/dashboard/chart' })
    expect(activeNavId('/dashboard/chart')).toBe('chart')
  })
})

describe('Factor Lab and signal-performance nav items', () => {
  it('Factor Lab and Hiệu suất tín hiệu sit in CƠ HỘI with their routes', () => {
    const group = NAV.find((g) => g.group === 'CƠ HỘI')!
    const ids = group.items.map((i) => i.id as string)
    // after Biểu đồ, in this order
    expect(ids.indexOf('factor-lab')).toBe(ids.indexOf('chart') + 1)
    expect(ids.indexOf('signal-perf')).toBe(ids.indexOf('factor-lab') + 1)
    const lab = NAV_FLAT.find((n) => n.id === ('factor-lab' as never))
    const perf = NAV_FLAT.find((n) => n.id === ('signal-perf' as never))
    expect(lab).toMatchObject({ label: 'Factor Lab', to: '/dashboard/factor-lab' })
    expect(perf).toMatchObject({ label: 'Hiệu suất tín hiệu', to: '/dashboard/hieu-suat-tin-hieu' })
    expect(activeNavId('/dashboard/factor-lab')).toBe('factor-lab')
    expect(activeNavId('/dashboard/hieu-suat-tin-hieu')).toBe('signal-perf')
    expect(routeMeta('/dashboard/factor-lab')).toMatchObject({
      section: 'CƠ HỘI',
      label: 'Factor Lab',
    })
    expect(routeMeta('/dashboard/hieu-suat-tin-hieu').label).toBe('Hiệu suất tín hiệu')
  })
})
