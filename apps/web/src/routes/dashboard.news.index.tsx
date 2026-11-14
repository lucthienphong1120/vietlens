import { createFileRoute } from '@tanstack/react-router'
import { NewsPage, newsSearch } from '../features/news/NewsPage'
import { getNews } from '../lib/market/pages'
export const Route = createFileRoute('/dashboard/news/')({
  validateSearch: newsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getNews({ data: deps }),
  head: () => ({ meta: [{ title: 'Tin tức · Horsemoon' }] }),
  component: NewsRoute,
})
function NewsRoute() {
  return <NewsPage view={Route.useLoaderData()} search={Route.useSearch()} />
}
