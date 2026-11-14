import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  )
const sources = (dir = SRC) =>
  walk(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))

describe('repo hygiene', () => {
  it('has no pre-rendered chart fixtures', () => {
    const present = ['./data/charts', './data/index-chart.json'].filter((p) =>
      existsSync(new URL(p, import.meta.url)),
    )
    expect(present).toEqual([])
  })

  it('declares neither openai nor drizzle-orm', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const declared = Object.keys({
      ...pkg.dependencies,
      ...pkg.devDependencies,
    })
    const found = ['openai', 'drizzle-orm'].filter((n) => declared.includes(n))
    expect(found).toEqual([])
  })

  it('uses neither node:sqlite nor bcryptjs', () => {
    const banned = /(?:from\s+|import\s*\(\s*|require\(\s*)['"](?:node:sqlite|bcryptjs)['"]/
    const importers = sources()
      .filter((f) => banned.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f))
    expect(importers).toEqual([])
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(['bcryptjs', 'node:sqlite'].filter((n) => declared.includes(n))).toEqual([])
  })

  it('stock route returns notFound() for malformed symbols before calling the server fn', () => {
    const src = readFileSync(join(SRC, 'routes/dashboard.stocks.$symbol.tsx'), 'utf8')
    const guard = src.indexOf('[A-Za-z0-9]{3,10}')
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(src.indexOf('getStockPage({'))
  })

  it('stock page modules read market data only through lib/market/api.ts', () => {
    const files = [
      ...sources(join(SRC, 'features/stocks')),
      join(SRC, 'routes/dashboard.stocks.$symbol.tsx'),
    ]
    const banned = /lib\/market\/(source|snapshot|gateway|market\.server)['"]/
    const offenders = files.flatMap((f) => {
      const text = readFileSync(f, 'utf8')
      const hits = [
        ...(banned.test(text) ? ['imports ' + banned.exec(text)![1]] : []),
        ...(text.includes('useTierPage') ? ['useTierPage'] : []),
      ]
      return hits.map((h) => `${relative(SRC, f)}: ${h}`)
    })
    expect(offenders).toEqual([])
  })

  it('no plan fixture is left: plans come from scores_daily.plan through the Gateway', () => {
    expect(existsSync(join(SRC, 'data/stock-plans.json'))).toBe(false)
    const importers = sources()
      .filter((f) => readFileSync(f, 'utf8').includes('stock-plans.json'))
      .map((f) => relative(SRC, f))
    expect(importers).toEqual([])
  })

  it('analysis pages (WS-E) read no snapshot, fixture or synthetic data', () => {
    const files = [
      ...sources(join(SRC, 'features/analysis')),
      ...sources(join(SRC, 'features/screener')),
      ...sources(join(SRC, 'features/stocks')),
      join(SRC, 'features/ai/ComparePage.tsx'),
      join(SRC, 'components/shell/CommandPalette.tsx'),
      ...[
        'analysis',
        'radar',
        'screener',
        'screener.index',
        'screener.performance',
        'screener.accumulation',
        'screener.pullback',
        'screener.custom',
        'compare',
        'stocks.$symbol',
      ].map((r) => join(SRC, `routes/dashboard.${r}.tsx`)),
    ]
    const banned =
      /from\s+['"][^'"]*(?:lib\/market\/(?:source|snapshot|synthetic|fundamentals|context)|lib\/market|\/data\/[^'"]+)['"]/
    const offenders = files
      .filter((f) => banned.test(readFileSync(f, 'utf8')))
      .map((f) => `${relative(SRC, f)}: ${banned.exec(readFileSync(f, 'utf8'))![0]}`)
    expect(offenders).toEqual([])
  })

  it('stocks.json carries no plan numbers or invalidation lines', () => {
    const rows = JSON.parse(
      readFileSync(new URL('./data/stocks.json', import.meta.url), 'utf8'),
    ) as { symbol: string; plan: unknown; lead: { points: string[] } }[]
    const offenders = rows.flatMap((r) => [
      ...(r.plan === null ? [] : [`${r.symbol}: plan`]),
      ...r.lead.points
        .filter((p) => /Luận điểm sai nếu/i.test(p))
        .map(() => `${r.symbol}: invalid`),
    ])
    expect(offenders).toEqual([])
  })
})
