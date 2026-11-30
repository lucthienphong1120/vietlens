/**
 * Public wordmark link (landing, auth pages). The mark itself lives in shell/Logo.tsx;
 * `VietLensMark` is re-exported for compact brand treatments.
 */
import { VietLensMark, Logo } from './shell/Logo'
import { useT } from '../lib/i18n'

export { VietLensMark }

export function Wordmark({ small, href = '/#dau-trang' }: { small?: boolean; href?: string }) {
  const t = useT()
  return (
    <a
      aria-label={t('VietLens, về trang chủ')}
      className="inline-flex items-center text-foreground"
      href={href}
    >
      <Logo small={small} />
    </a>
  )
}
