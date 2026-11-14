import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EN } from '../../locales/en'

const DIR = fileURLToPath(new URL('./', import.meta.url))

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  )
const liveSources = () =>
  (existsSync(DIR) ? walk(DIR) : [])
    .map((f) => relative(DIR, f))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))

/** String literals passed alone to `t(...)` / `tr(...)`, e.g. t('Bảng giá') or t(\n 'x',\n). */
function tLiterals(src: string): string[] {
  const out: string[] = []
  const re = /\b(?:t|tr)\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")\s*,?\s*\)/g
  for (const m of src.matchAll(re)) out.push((m[1] ?? m[2]).replace(/\\(['"\\])/g, '$1'))
  return out
}

describe('factor pages i18n coverage', () => {
  it('the scan actually sees the pages (guards against an empty match)', () => {
    const files = liveSources()
    expect(files).toContain('FactorLabPage.tsx')
    expect(files).toContain('SignalPerfPage.tsx')
    const lits = files.flatMap((f) => tLiterals(readFileSync(join(DIR, f), 'utf8')))
    expect(lits.length).toBeGreaterThan(10)
  })

  it('every Vietnamese string the factor pages pass to t() has an English entry', () => {
    const missing: string[] = []
    for (const f of liveSources())
      for (const s of tLiterals(readFileSync(join(DIR, f), 'utf8')))
        if (!(s in EN)) missing.push(`${f}: ${s}`)
    expect(missing).toEqual([])
  })

  it('every job submit error message has an English entry', async () => {
    const { JOB_ERRORS } = await import('../../lib/market/factors.server')
    const msgs = Object.values(JOB_ERRORS) as string[]
    expect(msgs.length).toBeGreaterThanOrEqual(6)
    expect(msgs.filter((m) => !(m in EN))).toEqual([])
  })

  it('nav, AI and agent-template strings have an English entry', () => {
    const copy = [
      'Hiệu suất tín hiệu',
      'Mở Factor Lab',
      'Chưa có dữ liệu kiểm định nhân tố.',
      'Không phải khuyến nghị đầu tư.',
      'Chưa có ngày',
      'Theo dõi nhân tố',
    ]
    expect(copy.filter((s) => !(s in EN))).toEqual([])
  })
})
