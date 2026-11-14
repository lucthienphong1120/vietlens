import { createFileRoute } from '@tanstack/react-router'
import { AccPage, loadAccPage } from '../features/screener/AccPage'
export const Route = createFileRoute('/dashboard/screener/accumulation')({
  loader: () => loadAccPage(),
  head: () => ({ meta: [{ title: 'Tích lũy · Bộ lọc · Horsemoon' }] }),
  component: () => <AccPage data={Route.useLoaderData()} />,
})
