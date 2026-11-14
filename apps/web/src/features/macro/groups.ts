/**
 * Macro charts: series that share frequency, unit and order of magnitude are drawn together
 * (one axis, never dual-axis); a series with fewer than two points has no chart (KPI tile only).
 */
import type { MacroSeriesView, SeriesPoint } from '../../lib/market/types'

export interface ChartLine {
  code: string
  /** Short legend label (the group's common name prefix removed). */
  label: string
  values: number[]
}
export interface ChartGroup {
  key: string
  title: string
  unit: string
  freq: string
  sources: string[]
  labels: string[]
  lines: ChartLine[]
}

/** Typical size of a series (median |v|), used to keep 3% and 125% off one axis. */
function scale(s: MacroSeriesView): number {
  const a = s.points.map((p) => Math.abs(p.v)).sort((x, y) => x - y)
  return a[Math.floor(a.length / 2)] || 1
}

/** Words shared at the start of every name, e.g. "USD/VND Vietcombank". */
function commonPrefix(names: string[]): string {
  const words = names.map((n) => n.split(' '))
  const out: string[] = []
  for (let i = 0; words.every((w) => i < w.length - 1 && w[i] === words[0][i]); i++)
    out.push(words[0][i])
  return out.join(' ')
}

/** A parenthesised tail every name shares, e.g. " (năm)". */
function commonSuffix(names: string[]): string {
  const m = names[0].match(/\s*\([^()]*\)$/)
  return m && names.every((n) => n.endsWith(m[0])) ? m[0] : ''
}

const strip = (s: string) => s.replace(/^[\s(·–-]+|[\s)]+$/g, '').trim()

/** Points every series of the group has (same label), oldest first. */
function align(series: MacroSeriesView[]): { labels: string[]; values: number[][] } {
  const maps = series.map((s) => new Map(s.points.map((p: SeriesPoint) => [p.d, p.v])))
  const labels = series[0].points.map((p) => p.d).filter((d) => maps.every((m) => m.has(d)))
  return { labels, values: maps.map((m) => labels.map((d) => m.get(d)!)) }
}

export function groupSeries(series: MacroSeriesView[], maxRatio = 4): ChartGroup[] {
  const buckets: MacroSeriesView[][] = []
  for (const s of series.filter((x) => x.points.length > 1)) {
    const b = buckets.find(
      (g) =>
        g[0].freq === s.freq &&
        g[0].unit === s.unit &&
        Math.max(scale(g[0]), scale(s)) / Math.min(scale(g[0]), scale(s)) <= maxRatio,
    )
    if (b) b.push(s)
    else buckets.push([s])
  }
  return buckets.flatMap((g) => {
    const { labels, values } = align(g)
    if (labels.length < 2) {
      // No common span: draw them apart rather than an empty chart.
      return g.length > 1 ? groupSeries(g, 0) : []
    }
    const prefix = g.length > 1 ? commonPrefix(g.map((s) => s.name)) : ''
    const suffix = g.length > 1 && !prefix ? commonSuffix(g.map((s) => s.name)) : ''
    const bare = (n: string) => (suffix ? n.slice(0, -suffix.length) : n)
    return [
      {
        key: g.map((s) => s.code).join('+'),
        title: prefix || g.map((s) => bare(s.name)).join(' · ') + suffix,
        unit: g[0].unit,
        freq: g[0].freq,
        sources: [...new Set(g.map((s) => s.source))],
        labels,
        lines: g.map((s, i) => ({
          code: s.code,
          label: prefix ? strip(s.name.slice(prefix.length)) || s.name : bare(s.name),
          values: values[i],
        })),
      },
    ]
  })
}

/** Axis label for an ISO date by series frequency: 2025 · 09/2025 · 08/11. */
export function periodLabel(iso: string, freq: string): string {
  if (!iso) return ''
  if (freq === 'annual') return iso.slice(0, 4)
  if (freq === 'monthly' || freq === 'quarterly') return `${iso.slice(5, 7)}/${iso.slice(0, 4)}`
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
}
