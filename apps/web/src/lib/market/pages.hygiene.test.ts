/**
 * Workstream D (docs/13-mvp-plan.md §5.1): the market pages' run path reads the
 * Gateway only. No snapshot, src/data, legacy lib/market.ts, feature fixtures or
 * synthetic data generators in these modules (tests excepted). RED until T4–T7 land.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('../../', import.meta.url))
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  )
// A folder that does not exist yet yields no modules (the dedicated test below pins it).
const sources = (dir: string) =>
  (existsSync(join(SRC, dir)) ? walk(join(SRC, dir)) : []).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  )

const RUN_PATH = [
  ...['overview', 'strategy', 'sectors', 'macro', 'news', 'landing', 'factors'].flatMap((f) =>
    sources(`features/${f}`),
  ),
  ...[
    'routes/index.tsx',
    'routes/dashboard.index.tsx',
    'routes/dashboard.strategy.tsx',
    'routes/dashboard.sectors.tsx',
    'routes/dashboard.macro.tsx',
    'routes/dashboard.news.index.tsx',
    'routes/dashboard.news.$slug.tsx',
    'routes/dashboard.hieu-suat-tin-hieu.tsx',
    'routes/dashboard.factor-lab.tsx',
    'lib/market/factor-view.ts',
    'lib/market/factors.ts',
    'lib/market/factors.server.ts',
    'lib/market/context.ts',
    'lib/market/pages.ts',
    'lib/market/pages.server.ts',
  ].map((f) => join(SRC, f)),
]

const BANNED: [string, RegExp][] = [
  ['snapshot', /lib\/market\/snapshot['"]|from '\.\/snapshot'/],
  ['src/data', /\/data\/[\w-]+\.json['"]/],
  ['legacy lib/market.ts', /from '(\.\.\/)+lib\/market'|from '\.\.\/market'/],
  ['MarketSource (snapshot)', /lib\/market\/source['"]|from '\.\/source'/],
  ['fixtures', /from '\.\/fixtures'|\/fixtures['"]/],
  ['synthetic data', /\b(pathSeries|candlesFor|flowsFor|rrgTail|tailHistory|tradingDates)\b/],
]

describe('market pages read the Gateway only', () => {
  it('every run-path module exists', () => {
    expect(RUN_PATH.filter((f) => !existsSync(f)).map((f) => relative(SRC, f))).toEqual([])
  })

  it('no run-path module imports snapshot, data, legacy, fixtures or synthetic series', () => {
    const offenders = RUN_PATH.filter(existsSync).flatMap((f) => {
      const text = readFileSync(f, 'utf8')
      return BANNED.filter(([, re]) => re.test(text)).map(
        ([what]) => `${relative(SRC, f)}: ${what}`,
      )
    })
    expect(offenders).toEqual([])
  })

  it('macro fixtures are gone', () => {
    expect(existsSync(join(SRC, 'features/macro/fixtures.ts'))).toBe(false)
  })

  it('pages.server.ts stays server-only', () => {
    const text = readFileSync(join(SRC, 'lib/market/pages.server.ts'), 'utf8')
    expect(text).toContain('__HM_SERVER_ONLY__')
  })

  it('factors.server.ts is server-only and the features/factors folder exists', () => {
    const f = join(SRC, 'lib/market/factors.server.ts')
    expect(existsSync(f) && readFileSync(f, 'utf8')).toContain('__HM_SERVER_ONLY__')
    // features/factors must contribute run-path modules, not just match an empty glob
    expect(existsSync(join(SRC, 'features/factors'))).toBe(true)
    expect(RUN_PATH.some((p) => p.includes('features/factors'))).toBe(true)
  })
})
