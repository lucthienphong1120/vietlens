import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain .mjs script without type declarations
import { findLeaks, loadNeedles, needlesFrom } from './check-client-bundle.mjs'

const plans = {
  HPG: {
    plan: [
      { label: 'Vùng mua', value: '26.20 – 27.50' },
      { label: 'Dừng lỗ', value: '24.90-9.0%' },
      { label: 'Mục tiêu 1', value: '34.70+26.9%' },
      { label: 'Mục tiêu 2', value: '38.35+40.2%' },
      { label: 'Tỷ lệ R:R', value: '1 : 3.00' },
      { label: 'Tỷ trọng gợi ý', value: '11% vốn' },
    ],
    invalid: 'Luận điểm sai nếu giá đóng cửa dưới 24.90 với khối lượng lớn.',
    risk: ['Mục tiêu 1 tại 34.70 (+26.9%), mục tiêu 2 tại 38.35.', 'Dừng lỗ 24.90 (-9.0%).'],
  },
}

const dirs: string[] = []
const bundle = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'hm-bundle-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'assets'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('check-client-bundle', () => {
  const needles: string[] = needlesFrom(plans)

  it('flags a chunk containing a plan value', () => {
    expect(needles).toEqual(expect.arrayContaining(['26.20 – 27.50', '24.90-9.0%']))
    expect(needles).toContain(plans.HPG.invalid)
    const dir = bundle({
      'assets/ui-abc.js': 'const a=1;const z="26.20 – 27.50";export{a,z}',
      'assets/clean.js': 'export const x=1',
    })
    const leaks = findLeaks(dir, needles) as { file: string; needle: string }[]
    expect(leaks).toHaveLength(1)
    expect(leaks[0].file).toContain('ui-abc.js')
    expect(leaks[0].needle).toBe('26.20 – 27.50')
  })

  it('flags a leaked risk line', () => {
    expect(needles).toEqual(expect.arrayContaining(plans.HPG.risk))
    const dir = bundle({ 'assets/r.js': `export default ${JSON.stringify(plans.HPG.risk[1])}` })
    const leaks = findLeaks(dir, needles) as { file: string; needle: string }[]
    expect(leaks.map((l) => l.needle)).toEqual([plans.HPG.risk[1]])
  })

  it('flags the server-only marker', () => {
    expect(needles).toContain('__HM_SERVER_ONLY__')
    const dir = bundle({ 'assets/main.js': 'export const __HM_SERVER_ONLY__=true' })
    const leaks = findLeaks(dir, needles) as { file: string; needle: string }[]
    expect(leaks.map((l) => l.needle)).toEqual(['__HM_SERVER_ONLY__'])
  })

  it('passes a clean bundle', () => {
    const dir = bundle({
      'assets/a.js': 'console.log("11% vốn")',
      'assets/b.js': 'export default "Vùng mua"',
      'assets/styles.css': '.a{content:"26.20 – 27.50"}',
    })
    // R:R and "Tỷ trọng" values collide with generic strings, so they are not needles;
    // only .js files are scanned.
    expect(findLeaks(dir, needles)).toEqual([])
    expect(needles).not.toContain('1 : 3.00')
    expect(needles).not.toContain('11% vốn')
  })

  it('runs without a plans fixture: plans come from the DB, the marker is still checked', () => {
    const root = mkdtempSync(join(tmpdir(), 'hm-root-'))
    dirs.push(root)
    expect(loadNeedles(root)).toEqual(['__HM_SERVER_ONLY__'])
  })
})
