import { createFileRoute } from '@tanstack/react-router'
import { ScreenerPage, loadScreener } from '../features/screener/ScreenerPage'
export const Route = createFileRoute('/dashboard/screener/custom')({
  // Default preset screened on the server (Gateway /internal/v1/screener).
  loader: () => loadScreener(),
  head: () => ({ meta: [{ title: 'Bộ lọc · Horsemoon' }] }),
  component: () => <ScreenerPage data={Route.useLoaderData()} />,
})
