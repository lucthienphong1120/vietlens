import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EN } from '../../locales/en'
import { FAQS, LANDING_LINKS, PERSONAS, STORY, navLinks } from './content'

const DIR = fileURLToPath(new URL('./', import.meta.url))
/** Components the rebuilt page no longer imports (kept on disk, not maintained). */
const RETIRED = /^(HeroBackdrop|HeroCard|HeroDesk)\.tsx$|^(whiteboard|film|desk3d)\//

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  )
const liveSources = () =>
  walk(DIR)
    .map((f) => relative(DIR, f))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !RETIRED.test(f))

/** String literals passed alone to `t(...)` / `tr(...)`, e.g. t('Bảng giá') or t(\n 'x',\n). */
function tLiterals(src: string): string[] {
  const out: string[] = []
  const re = /\b(?:t|tr)\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")\s*,?\s*\)/g
  for (const m of src.matchAll(re)) out.push((m[1] ?? m[2]).replace(/\\(['"\\])/g, '$1'))
  return out
}

describe('landing content', () => {
  it('nav links follow the new page: no film, method first', () => {
    expect(LANDING_LINKS.map(([id]) => id)).toEqual(['method', 'features', 'faq'])
  })

  it('STORY has four steps with app targets', () => {
    expect(STORY.map((s) => s.id)).toEqual(['sectors', 'leader', 'entry', 'plan'])
    expect(STORY.map((s) => s.page)).toEqual(['sectors', 'desk', 'stock', 'stock'])
    expect(STORY.map((s) => s.n)).toEqual(['01', '02', '03', '04'])
    for (const s of STORY)
      for (const k of [s.k, s.t, s.d]) expect(k.trim().length).toBeGreaterThan(0)
  })

  it('each persona leads with a figure and the words that complete it', () => {
    expect(PERSONAS.map((p) => p.stat)).toEqual(['15', '30–100', '60'])
    for (const p of PERSONAS) expect(p.unit.trim().length).toBeGreaterThan(0)
    // the figures are the former time lines ("15 phút sau giờ làm", "30–100 mã") split into
    // number + unit; the third is the Radar interval its own text states
    expect(PERSONAS[2].text).toContain('60 giây')
  })

  // review C7: on the no-data page #method and #features do not exist
  it('navLinks drops the method and features links when those sections are not on the page', () => {
    expect(navLinks(true)).toEqual(LANDING_LINKS)
    expect(navLinks(false).map(([id]) => id)).toEqual(['faq'])
  })

  // Horsemoon is free and open source: the landing names no paid plan.
  it('landing copy sells no plan', () => {
    const plan = /gói (Free|Pro|Max|Team)|huỷ gói|hủy gói|thanh toán/i
    const hits = [
      ...FAQS.flat().filter((s) => plan.test(s)),
      ...liveSources().filter((f) => plan.test(readFileSync(join(DIR, f), 'utf8'))),
    ]
    expect(hits).toEqual([])
  })
})

describe('landing i18n coverage', () => {
  it('every Vietnamese string the landing passes to t() has an English entry', () => {
    const missing: string[] = []
    for (const f of liveSources())
      for (const s of tLiterals(readFileSync(join(DIR, f), 'utf8')))
        if (!(s in EN)) missing.push(`${f}: ${s}`)
    expect(missing).toEqual([])
  })

  it('static copy in content.ts has an English entry', () => {
    const copy = [
      ...LANDING_LINKS.map(([, label]) => label),
      ...FAQS.flat(),
      ...PERSONAS.flatMap((p) => [p.tag, p.title, p.text, p.unit]),
      ...STORY.flatMap((s) => [s.k, s.t, s.d]),
    ]
    // Names that read the same in both languages need no entry.
    const same = new Set(['SWING TRADER'])
    expect(copy.filter((s) => !(s in EN) && !same.has(s))).toEqual([])
  })

  it('the scan actually sees the page (guards against an empty match)', () => {
    const page = readFileSync(join(DIR, 'LandingPage.tsx'), 'utf8')
    expect(liveSources()).toContain('LandingPage.tsx')
    expect(liveSources()).toContain('story/MethodStory.tsx')
    expect(liveSources()).toContain('hero/Hero.tsx')
    expect(page).not.toMatch(/MotionFilm|WhiteboardMotion|HeroBackdrop/)
  })
})
