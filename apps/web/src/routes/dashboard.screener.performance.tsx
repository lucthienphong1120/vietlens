import { createFileRoute } from '@tanstack/react-router'
import { PerfPage, loadPerfPage } from '../features/screener/PerfPage'
export const Route = createFileRoute('/dashboard/screener/performance')({
  loader: () => loadPerfPage(),
  head: () => ({ meta: [{ title: 'Hiệu suất · Bộ lọc · Horsemoon' }] }),
  component: () => <PerfPage data={Route.useLoaderData()} />,
})
