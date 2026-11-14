/**
 * Shared news list + panel (prototype §7.1 `NewsList` / `NewsPanel`). Used by Tổng quan,
 * Chi tiết mã and other screens. Rows link to /dashboard/news/$slug.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { Link } from '@tanstack/react-router'
import { EmptyState, ErrorState, Freshness, Panel, Pill } from '../../components/ui'
import { SENTIMENTS } from '../../lib/domain'
import type { NewsItem } from '../../lib/market/types'
import { translate, useI18n, useT, type Lang } from '../../lib/i18n'

const isHighImpact = (impact: string) => /cao/i.test(impact)
/** Fixture says "Tác động cao"; gateway may send just "Cao". */
const impactLabel = (impact: string, lang: Lang) => {
  const lvl = impact.replace(/^tác động\s*/i, '').toLowerCase()
  const known: Record<string, string> = {
    cao: 'Tác động cao',
    'trung bình': 'Tác động trung bình',
    thấp: 'Tác động thấp',
  }
  if (known[lvl]) return translate(lang, known[lvl])
  return /^tác động/i.test(impact)
    ? impact
    : translate(lang, 'Tác động {level}').replace('{level}', lvl)
}

export function NewsList({ items }: { items: NewsItem[] }) {
  const { lang, t } = useI18n()
  return (
    <ul className="-my-3">
      {items.map((n) => {
        const s = SENTIMENTS[n.sentiment]
        return (
          <li
            key={n.slug}
            className="bd-b grid grid-cols-[64px_1fr] gap-3 py-3 last:border-0 sm:grid-cols-[76px_1fr]"
          >
            <span className="num pt-0.5 text-micro leading-snug c-subtle">{n.time}</span>
            <div className="min-w-0">
              <Link
                to="/dashboard/news/$slug"
                params={{ slug: n.slug }}
                className="block text-[14px] leading-snug hv-lime"
              >
                {n.title}
              </Link>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Pill size="sm" color={s.color}>
                  <span aria-hidden>{s.sign}</span> {t(s.label)}
                </Pill>
                <Pill
                  size="sm"
                  color={isHighImpact(n.impact) ? 'var(--gold)' : 'var(--muted-foreground)'}
                >
                  {impactLabel(n.impact, lang)}
                </Pill>
                <span className="f-mono text-micro c-subtle">{n.source}</span>
                {n.symbols.length > 0 && (
                  <span className="f-mono text-micro c-sky">
                    {n.symbols.map((sym, i) => (
                      <span key={sym}>
                        {i > 0 && <span aria-hidden> · </span>}
                        <Link
                          to="/dashboard/stocks/$symbol"
                          params={{ symbol: sym.toLowerCase() }}
                          className="hover:underline"
                          aria-label={`${t('Mở mã')} ${sym}`}
                        >
                          {sym}
                        </Link>
                      </span>
                    ))}
                  </span>
                )}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function NewsPanel({
  items,
  className,
  eyebrow = '08 / TIN TÁC ĐỘNG CAO',
  title = 'Tin có thể đổi luận điểm',
  error,
  onRetry,
  closedAt,
}: {
  items: NewsItem[]
  className?: string
  eyebrow?: string
  title?: string
  error?: boolean
  onRetry?: () => void
  /** dd/mm of the data, for the "closed" freshness label. */
  closedAt?: string
}) {
  const t = useT()
  return (
    <Panel
      className={className}
      eyebrow={t(eyebrow)}
      title={t(title)}
      right={error ? <Freshness state="down" small /> : <Freshness small closedAt={closedAt} />}
    >
      {error ? (
        <ErrorState text={t('Chưa tải được tin tức')} onRetry={onRetry} lines={5} />
      ) : items.length ? (
        <NewsList items={items} />
      ) : (
        <EmptyState
          title={t('Chưa có tin mới')}
          desc={t('Tin tác động tới các mã bạn quan tâm sẽ xuất hiện ở đây ngay khi có.')}
          action={
            <Link
              to="/dashboard/news"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              {t('Xem tất cả tin')}
            </Link>
          }
        />
      )}
    </Panel>
  )
}
