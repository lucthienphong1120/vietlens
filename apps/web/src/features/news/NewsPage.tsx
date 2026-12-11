/**
 * Tin tức (/dashboard/news) and article detail. Data: mkt.news through the Gateway
 * (/internal/v1/news, /news/{slug}); 20 per page, newest first. Filters live in the URL
 * (`?symbol=&sentiment=&impact=&page=`) and run on the server. Free sees items 1 hour
 * late; the impact filter is Max only (the Gateway ignores it below Max). Detail shows the
 * summary and a link to the source only, never the full text (docs/04 §3).
 */
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Locked,
  PageTitle,
  Panel,
  Select,
} from '../../components/ui'
import { SENTIMENTS, tierAtLeast, type SentimentKey } from '../../lib/domain'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import type { NewsArticle, NewsFilter, NewsPageView, View } from '../../lib/market/types'

const IMPACTS = [
  ['high', 'Tác động cao'],
  ['medium', 'Tác động trung bình'],
  ['low', 'Tác động thấp'],
] as const

export const newsSearch = (s: Record<string, unknown>): NewsFilter => {
  const page = Number(s.page)
  return {
    ...(typeof s.symbol === 'string' &&
      /^[A-Za-z0-9]{3,10}$/.test(s.symbol) && { symbol: s.symbol.toUpperCase() }),
    ...((s.sentiment === 'pos' || s.sentiment === 'neu' || s.sentiment === 'neg') && {
      sentiment: s.sentiment,
    }),
    ...((s.impact === 'high' || s.impact === 'medium' || s.impact === 'low') && {
      impact: s.impact,
    }),
    ...(Number.isInteger(page) && page > 1 && page <= 500 && { page }),
  }
}

export function NewsCard({ article: n }: { article: NewsArticle }) {
  const t = useT()
  return (
    <article className="border border-line bg-panel p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{t(SENTIMENTS[n.sentiment].label)}</Badge>
        <span className="font-mono text-micro text-subtle">
          {[n.category && t(n.category), n.impact && t(n.impact), n.time]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <Link to="/dashboard/news/$slug" params={{ slug: n.slug }}>
        <h2 className="mt-4 font-heading text-xl font-medium leading-snug tracking-tight hover:text-lime">
          {n.title}
        </h2>
      </Link>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{n.summary}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {n.symbols.map((symbol) => (
          <Link
            key={symbol}
            to="/dashboard/stocks/$symbol"
            params={{ symbol: symbol.toLowerCase() }}
            className="border border-line px-2 py-1 font-mono text-micro text-lime"
          >
            {symbol}
          </Link>
        ))}
      </div>
      <p className="mt-4 text-micro text-subtle">{n.source}</p>
    </article>
  )
}

export function NewsPage({ view, search }: { view: View<NewsPageView>; search: NewsFilter }) {
  const t = useT()
  const { tier } = useHm()
  const navigate = useNavigate()
  const router = useRouter()
  const [symbol, setSymbol] = useState(search.symbol ?? '')
  const { items, total, page, limit } = view.data
  const pages = Math.max(1, Math.ceil(total / limit))
  const go = (next: NewsFilter) =>
    void navigate({ to: '/dashboard/news', search: newsSearch({ ...next }) })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    go({ ...search, symbol: symbol.trim() || undefined, page: undefined })
  }
  const failed = view.meta.missing.includes('news')
  return (
    <>
      <PageTitle
        eyebrow={t('Tin tức')}
        title={t('Điều đang chuyển động.')}
        description={t(
          'Đọc câu chuyện phía sau giá, lọc tin theo tác động và mã cổ phiếu liên quan.',
        )}
      />
      <Panel className="mb-4">
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
          <Field label={t('Mã cổ phiếu')}>
            <Input
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              onBlur={() =>
                symbol.trim().toUpperCase() !== (search.symbol ?? '') &&
                go({ ...search, symbol: symbol.trim() || undefined, page: undefined })
              }
              placeholder={t('Ví dụ: HPG')}
              maxLength={10}
            />
          </Field>
          <Field label={t('Tâm lý')}>
            <Select
              value={search.sentiment ?? ''}
              onChange={(e) =>
                go({
                  ...search,
                  sentiment: (e.target.value || undefined) as SentimentKey | undefined,
                  page: undefined,
                })
              }
            >
              <option value="">{t('Tất cả')}</option>
              {(Object.keys(SENTIMENTS) as SentimentKey[]).map((k) => (
                <option key={k} value={k}>
                  {t(SENTIMENTS[k].label)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('Mức tác động')}>
            {tierAtLeast(tier, 'max') ? (
              <Select
                value={search.impact ?? ''}
                onChange={(e) =>
                  go({
                    ...search,
                    impact: (e.target.value || undefined) as NewsFilter['impact'],
                    page: undefined,
                  })
                }
              >
                <option value="">{t('Tất cả')}</option>
                {IMPACTS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {t(l)}
                  </option>
                ))}
              </Select>
            ) : (
              <Locked variant="inline" plan="max" />
            )}
          </Field>
        </form>
      </Panel>
      {failed ? (
        <Panel>
          <ErrorState text={t('Chưa tải được tin tức')} onRetry={() => void router.invalidate()} />
        </Panel>
      ) : (
        <>
          <p className="mb-4 text-xs text-subtle">
            {total === 1 ? t('1 bài tin') : t('{n} bài tin').replace('{n}', String(total))}
            {tier === 'free' && ' · ' + t('Gói Free: tin hiển thị sau 1 giờ kể từ khi đăng')}
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            {items.map((n) => (
              <NewsCard key={n.slug} article={n} />
            ))}
          </div>
          {!items.length && (
            <Panel>
              <EmptyState
                title={t('Không có bài tin phù hợp.')}
                desc={t('Tin được cập nhật liên tục trong ngày giao dịch.')}
              />
            </Panel>
          )}
          {pages > 1 && (
            <nav className="mt-4 flex items-center justify-between" aria-label={t('Phân trang')}>
              <Button
                secondary
                disabled={page <= 1}
                onClick={() => go({ ...search, page: page - 1 })}
              >
                ← {t('Trang trước')}
              </Button>
              <span className="num text-xs text-subtle">
                {page} / {pages}
              </span>
              <Button
                secondary
                disabled={page >= pages}
                onClick={() => go({ ...search, page: page + 1 })}
              >
                {t('Trang sau')} →
              </Button>
            </nav>
          )}
        </>
      )}
    </>
  )
}

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

export function NewsDetailPage({ article: n }: { article: NewsArticle }) {
  const t = useT()
  return (
    <>
      <Link to="/dashboard/news" className="text-xs text-muted-foreground">
        ← {t('Tất cả tin')}
      </Link>
      <article className="mx-auto mt-6 max-w-4xl border border-line bg-panel p-6 sm:p-10">
        <div className="flex flex-wrap items-center gap-3">
          <Badge>{t(SENTIMENTS[n.sentiment].label)}</Badge>
          <span className="text-xs text-subtle">
            {[n.category && t(n.category), n.impact && t(n.impact)].filter(Boolean).join(' · ')}
          </span>
        </div>
        <h1 className="mt-6 font-heading text-[clamp(2rem,4vw,3.5rem)] font-medium leading-tight tracking-[-0.04em]">
          {n.title}
        </h1>
        <p className="mt-5 border-b border-line pb-6 font-mono text-xs text-subtle">
          {n.source} · {fmtDateTime(n.publishedAt)}
        </p>
        <p className="mt-7 text-lg leading-relaxed text-foreground">{n.summary}</p>
        {n.url && (
          <a
            href={n.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="mt-6 inline-flex items-center gap-2 text-sm text-lime hover:underline"
          >
            {t('Đọc bài gốc tại')} {n.source} <ExternalLink size={13} aria-hidden />
          </a>
        )}
        <div className="mt-8 flex flex-wrap gap-3">
          {n.symbols.map((symbol) => (
            <Link
              key={symbol}
              to="/dashboard/stocks/$symbol"
              params={{ symbol: symbol.toLowerCase() }}
              className="border border-line px-4 py-2 font-mono text-sm text-lime"
            >
              {symbol} →
            </Link>
          ))}
        </div>
      </article>
    </>
  )
}
