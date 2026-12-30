// Reads `osv-scanner --format json` output and fails only on what can be acted on:
// CVSS >= 7.0 (high/critical) with a fixed version published for the affected package, or a
// version known to be malware (MAL-*: no CVSS and no fix, the action is to remove it).
// Everything else is printed as a warning. Usage: node osv-gate.mjs <osv.json>
import { readFileSync } from 'node:fs'

const BLOCK_FROM = 7
const report = JSON.parse(readFileSync(process.argv[2], 'utf8'))
let blocking = 0
for (const { source, packages } of report.results ?? [])
  for (const { package: pkg, vulnerabilities, groups } of packages)
    for (const g of groups) {
      const vulns = vulnerabilities.filter((v) => g.ids.includes(v.id))
      const fixed = new Set(
        vulns
          .flatMap((v) => v.affected ?? [])
          .filter((a) => a.package?.name === pkg.name && a.package.ecosystem === pkg.ecosystem)
          .flatMap((a) => a.ranges ?? [])
          .flatMap((r) => r.events ?? [])
          .map((e) => e.fixed)
          .filter(Boolean),
      )
      // No CVSS (most Go advisories): warn here, govulncheck decides by reachability.
      const malware = g.ids.some((id) => id.startsWith('MAL-'))
      const block = malware || (Number(g.max_severity) >= BLOCK_FROM && fixed.size > 0)
      if (block) blocking++
      console.log(
        `::${block ? 'error' : 'warning'}::${pkg.name}@${pkg.version} ${g.ids.join(', ')} ` +
          `CVSS ${g.max_severity || 'n/a'}, fixed in ${[...fixed].join(' | ') || 'none'} ` +
          `(${source.path.split(/[\\/]/).pop()}): ${vulns[0]?.summary ?? ''}`,
      )
    }
console.log(`osv-gate: ${blocking} blocking`)
process.exitCode = blocking ? 1 : 0
