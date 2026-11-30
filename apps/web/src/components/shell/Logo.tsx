/** VietLens mark and wordmark. Brand colours are shared by both themes. */
import { BRAND } from '../../lib/theme'
import { cx } from '../../lib/format'

/**
 * `size` sets width/height in px. Without `size`, a `className` (e.g. `size-[1.45em]`)
 * controls the dimensions; with neither, the mark is 24px.
 */
export function VietLensMark({
  size,
  glow,
  className,
}: {
  size?: number
  glow?: boolean
  className?: string
}) {
  const px = size ?? (className ? undefined : 24)
  return (
    <svg
      viewBox="0 0 64 64"
      width={px}
      height={px}
      aria-hidden="true"
      focusable="false"
      className={cx('shrink-0', className)}
      style={glow ? { filter: 'drop-shadow(0 0 10px rgba(var(--lime-rgb),.35))' } : undefined}
    >
      <circle cx="32" cy="32" r="31" fill={BRAND.lime} />
      <circle cx="28" cy="28" r="14" fill="none" stroke={BRAND.ink} strokeWidth="5" />
      <path
        d="m38 38 14 14"
        fill="none"
        stroke={BRAND.ink}
        strokeLinecap="round"
        strokeWidth="6"
      />
      <circle cx="28" cy="28" r="3" fill={BRAND.ink} />
    </svg>
  )
}

/** Wordmark with the second half highlighted. */
export function Logo({ small, markOnly }: { small?: boolean; markOnly?: boolean }) {
  const fs = small ? 18 : 22
  return (
    <span className="inline-flex items-center gap-2.5" aria-label="VietLens" role="img">
      <VietLensMark size={Math.round(fs * 1.45)} glow />
      {!markOnly && (
        <span
          aria-hidden
          className="f-head whitespace-nowrap leading-none"
          style={{ fontSize: fs, fontWeight: 600, letterSpacing: '-0.04em' }}
        >
          Viet<span className="c-lime">Lens</span>
        </span>
      )}
    </span>
  )
}
