/**
 * Public wordmark link (landing, auth pages). The mark itself lives in shell/Logo.tsx;
 * `HorseMoonMark` is re-exported here for existing imports.
 */
import { HorseMoonMark, Logo } from './shell/Logo'
import { useT } from '../lib/i18n'

export { HorseMoonMark }

export function Wordmark({ small, href = '/#dau-trang' }: { small?: boolean; href?: string }) {
  const t = useT()
  return (
    <a
      aria-label={t('Horsemoon, về trang chủ')}
      className="inline-flex items-center text-foreground"
      href={href}
    >
      <Logo small={small} />
    </a>
  )
}
