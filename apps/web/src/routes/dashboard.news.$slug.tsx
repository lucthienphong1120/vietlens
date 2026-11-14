import { createFileRoute, notFound } from '@tanstack/react-router'
import { NewsDetailPage } from '../features/news/NewsPage'
import { getNewsArticle } from '../lib/market/pages'
export const Route = createFileRoute('/dashboard/news/$slug')({
  loader: async ({ params }) => {
    if (!/^[a-z0-9-]{1,160}$/.test(params.slug)) throw notFound()
    const article = await getNewsArticle({ data: { slug: params.slug } })
    if (!article) throw notFound()
    return article.data
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title || 'Tin tức'} · Horsemoon` }],
  }),
  component: () => <NewsDetailPage article={Route.useLoaderData()} />,
})
