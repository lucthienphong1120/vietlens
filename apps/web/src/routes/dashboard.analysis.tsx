import { createFileRoute } from '@tanstack/react-router'
import {
  AnalysisPage,
  AnalysisPending,
  deskDeps,
  deskSearch,
  loadDesk,
} from '../features/analysis/AnalysisPage'
export const Route = createFileRoute('/dashboard/analysis')({
  validateSearch: deskSearch,
  loaderDeps: deskDeps,
  loader: ({ deps }) => loadDesk('desk', deps),
  head: () => ({ meta: [{ title: 'Bàn phân tích · Horsemoon' }] }),
  pendingComponent: AnalysisPending,
  component: DeskRoute,
})
function DeskRoute() {
  return <AnalysisPage mode="desk" data={Route.useLoaderData()} search={Route.useSearch()} />
}
