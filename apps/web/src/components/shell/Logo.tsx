/**
 * Official Horsemoon mark + wordmark (prototype `HM_HORSE_PATH`, `HorseMoonMark`, `Logo`).
 * Brand colours are fixed in both themes (lib/theme.ts BRAND).
 */
import { BRAND } from '../../lib/theme'
import { cx } from '../../lib/format'

export const HM_HORSE_PATH =
  'M8.25 51.9Q7.59 46.61 8.29 40.8L5.3 42.26C5 38.8 9.475 34.09 10.22 31.7L6.32 32.79C6.62 29.39 12.58 25.47 13.82 23.3L9.78 23.52C10.3 20.3 17.225 18.22 19.04 16.5Q21.3 14.37 24 13L25.5 12Q26 6 28.5 3.6Q31.6 6.5 31.5 11.5C37 14.2 45 22.5 50 29C54 32 54 39 48.5 41.5C46.8 42.3 44.8 42.6 43 42C41 41.4 38.8 39.2 36.6 38.9C34.2 38.6 29.6 43.6 28.6 39.3C27.6 46.5 33 55 41.58 61.48A31 31 0 0 1 8.25 51.9Z'

/**
 * `size` sets width/height in px. Without `size`, a `className` (e.g. `size-[1.45em]`)
 * controls the dimensions; with neither, the mark is 24px.
 */
export function HorseMoonMark({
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
      <path d={HM_HORSE_PATH} fill={BRAND.ink} />
      <circle cx="34.6" cy="20.4" r="2" fill={BRAND.lime} />
    </svg>
  )
}

/** Wordmark: mark + "horse" + lime "moon" (Space Grotesk 600, −0.06em). */
export function Logo({ small, markOnly }: { small?: boolean; markOnly?: boolean }) {
  const fs = small ? 18 : 22
  return (
    <span className="inline-flex items-center gap-2.5" aria-label="Horsemoon" role="img">
      <HorseMoonMark size={Math.round(fs * 1.45)} glow />
      {!markOnly && (
        <span
          aria-hidden
          className="f-head whitespace-nowrap leading-none"
          style={{ fontSize: fs, fontWeight: 600, letterSpacing: '-0.04em' }}
        >
          horse<span className="c-lime">moon</span>
        </span>
      )}
    </span>
  )
}
