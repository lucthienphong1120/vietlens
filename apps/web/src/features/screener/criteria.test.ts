import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { CRIT_MAP, SCR_CRIT, SCR_LIMIT } from './criteria'

const yaml = readFileSync(
  new URL('../../../../../packages/contracts/entitlements.yaml', import.meta.url),
  'utf8',
)
/** `screener.saved: N` under each tier of `entitlements:` (flat lookup, no YAML dependency). */
function saved(tier: string) {
  const ent = '\n' + yaml.split('\nentitlements:\n')[1]
  const block = ent.split(new RegExp(`\\n  ${tier}:\\n`))[1]
  return Number(/\n?\s+screener\.saved:\s*(-?\d+)/.exec(block)![1])
}

describe('screener criteria', () => {
  it('saved-screen limits mirror entitlements.yaml screener.saved', () => {
    for (const tier of ['free', 'pro', 'max'] as const) expect(SCR_LIMIT[tier]).toBe(saved(tier))
  })

  it('criteria are metadata only: the server runs them (no test predicate on the client)', () => {
    for (const c of SCR_CRIT) expect('test' in c).toBe(false)
    expect(Object.keys(CRIT_MAP).sort()).toEqual(
      ['conv', 'epsg', 'flow', 'pe', 'phase', 'pivot', 'roe', 'rs', 'trend', 'vol'].sort(),
    )
  })

  it('show() renders the server values and — for unknown fundamentals', () => {
    const row = {
      pe: null,
      roe: 18.24,
      epsG: null,
      sectorForeignNet: null,
      pivotDist: null,
    } as never
    expect(CRIT_MAP.pe.show(row)).toBe('—')
    expect(CRIT_MAP.roe.show(row)).toBe('18.2%')
    expect(CRIT_MAP.pivot.show(row)).toBe('—')
    expect(CRIT_MAP.flow.show(row)).toBe('—')
  })
})
