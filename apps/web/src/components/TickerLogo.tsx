import { useState } from 'react'
import { tickerLogo } from '../lib/ticker-logos'
import { cn } from '../lib/utils'

const SIZE = { sm: [44, 16], lg: [120, 44] } as const

/**
 * Company logo next to a ticker that is already on screen as text, so it is decorative (empty alt).
 * Renders nothing when there is no logo. The white plate is fixed in both themes: the originals are
 * drawn for a light background and must not be recoloured.
 */
export function TickerLogo({
  symbol,
  size = 'sm',
  className,
}: {
  symbol: string
  size?: keyof typeof SIZE
  className?: string
}) {
  const src = tickerLogo(symbol)
  const [failed, setFailed] = useState<string>()
  if (!src || failed === src) return null
  const [width, height] = SIZE[size]
  return (
    <img
      src={src}
      alt=""
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(src)}
      className={cn(
        'inline-block max-w-none shrink-0 object-contain align-middle',
        size === 'lg' ? 'p-1.5' : 'p-0.5',
        className,
      )}
      style={{ width, height, background: '#fff' }}
    />
  )
}
