/**
 * Diverging net-flow bars centred on zero (prototype §4 `FlowBars`). Lime = mua ròng,
 * coral = bán ròng; every value also carries its +/− sign so meaning is not colour-only.
 */
import { fmtSigned, toneColor } from '../../lib/format'
import { useT } from '../../lib/i18n'

export function FlowBars<T extends object>({
  rows,
  field,
  labelKey = 'short' as keyof T & string,
  unit = ' tỷ',
  label,
}: {
  rows: T[]
  /** Numeric field to plot (e.g. `foreignNet`). */
  field: keyof T & string
  labelKey?: keyof T & string
  unit?: string
  /** Prefix for the chart's text summary. */
  label?: string
}) {
  const t = useT()
  const get = (r: T, k: string) => (r as Record<string, unknown>)[k]
  const val = (r: T) => Number(get(r, field)) || 0
  const name = (r: T) => String(get(r, labelKey) ?? '')
  const mx = Math.max(...rows.map((r) => Math.abs(val(r))), 0) || 1
  const summary = rows.map((r) => `${t(name(r))} ${fmtSigned(val(r), t(unit))}`).join(', ')
  return (
    <div className="space-y-[7px]" role="img" aria-label={label ? `${label}: ${summary}` : summary}>
      {rows.map((r, i) => {
        const v = val(r)
        const pct = (Math.abs(v) / mx) * 50
        const id = get(r, 'id')
        return (
          <div
            key={typeof id === 'string' ? id : `${name(r)}-${i}`}
            className="grid grid-cols-[96px_1fr_64px] items-center gap-2 sm:grid-cols-[120px_1fr_72px]"
            aria-hidden
          >
            <span className="truncate text-[12px] c-muted">{t(name(r))}</span>
            <span className="relative h-[10px]">
              <span
                className="absolute top-0 bottom-0 left-1/2 w-px"
                style={{ background: 'rgba(var(--hl),.2)' }}
              />
              <span
                className="absolute top-0 bottom-0"
                style={{
                  left: v >= 0 ? '50%' : `${50 - pct}%`,
                  width: `${pct}%`,
                  background: v >= 0 ? 'var(--lime)' : 'var(--coral)',
                  opacity: 0.85,
                }}
              />
            </span>
            <span className="num text-right text-[12px]" style={{ color: toneColor(v) }}>
              {fmtSigned(v)}
            </span>
          </div>
        )
      })}
    </div>
  )
}
