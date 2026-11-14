// Fails when dist/client contains server-only modules or plan data (ADR 0001).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MARKER = '__HM_SERVER_ONLY__'
// Generic strings that would false-positive in unrelated chunks.
const GENERIC = new Set(['Tỷ lệ R:R', 'Tỷ trọng gợi ý'])

/** plansJson = {SYM: {plan: [{label, value}], invalid?: string, risk?: string[]}} */
export function needlesFrom(plansJson) {
  const needles = new Set([MARKER])
  for (const { plan, invalid, risk } of Object.values(plansJson)) {
    for (const { label, value } of plan ?? []) if (!GENERIC.has(label)) needles.add(value)
    if (invalid) needles.add(invalid)
    for (const line of risk ?? []) needles.add(line)
  }
  return [...needles]
}

function jsFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? jsFiles(p) : e.name.endsWith('.js') ? [p] : []
  })
}

export function findLeaks(dir, needles) {
  const leaks = []
  for (const file of jsFiles(dir)) {
    const text = readFileSync(file, 'utf8')
    for (const needle of needles) if (text.includes(needle)) leaks.push({ file, needle })
  }
  return leaks
}

/**
 * Plans now come from scores_daily.plan through the Gateway, so no plan numbers exist in the
 * repo; the server-only marker stays the guard. A plans fixture, if one is added back for
 * tests, still contributes its values as needles.
 */
export function loadNeedles(root) {
  const file = join(root, 'src/data/stock-plans.json')
  return needlesFrom(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {})
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '../..')
  const dist = join(root, 'dist/client')
  if (!existsSync(dist)) {
    console.error(`check-client-bundle: ${dist} not found (run vite build first)`)
    process.exit(1)
  }
  const leaks = findLeaks(dist, loadNeedles(root))
  if (leaks.length) {
    console.error(`check-client-bundle: ${leaks.length} server-only value(s) in the client bundle:`)
    for (const l of leaks) console.error(`  ${l.file}: ${l.needle}`)
    process.exit(1)
  }
  console.log('check-client-bundle: clean')
}
