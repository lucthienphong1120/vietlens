import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESETS, loadColors, saveColors } from './chart-theme'

const store = new Map<string, string>()
const ls = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
}

afterEach(() => {
  store.clear()
  vi.unstubAllGlobals()
})

describe('chart colour themes', () => {
  it('has the four presets with every colour as hex', () => {
    expect(Object.keys(PRESETS)).toEqual(['tradingview', 'horsemoon', 'vnboard', 'mono'])
    for (const p of Object.values(PRESETS))
      for (const v of Object.values(p.colors)) expect(v).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('load falls back to preset on bad storage', () => {
    vi.stubGlobal('localStorage', ls)
    store.set('hm-chart-colors', '{not json')
    expect(loadColors()).toEqual({ preset: 'tradingview', colors: PRESETS.tradingview.colors })
    store.set(
      'hm-chart-colors',
      JSON.stringify({ preset: 'mono', colors: { up: 'red', down: '#123456', junk: '#000000' } }),
    )
    const r = loadColors()
    expect(r.preset).toBe('mono')
    expect(r.colors.up).toBe(PRESETS.mono.colors.up) // invalid hex ignored
    expect(r.colors.down).toBe('#123456')
    expect('junk' in r.colors).toBe(false)
  })

  it('works without localStorage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    expect(loadColors().preset).toBe('tradingview')
    expect(() => saveColors({ preset: 'mono', colors: PRESETS.mono.colors })).not.toThrow()
  })

  it('save/load round-trips', () => {
    vi.stubGlobal('localStorage', ls)
    const v = { preset: 'vnboard' as const, colors: { ...PRESETS.vnboard.colors, bg: '#101010' } }
    saveColors(v)
    expect(loadColors()).toEqual(v)
  })
})
