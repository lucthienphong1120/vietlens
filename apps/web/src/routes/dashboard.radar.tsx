import { createFileRoute } from '@tanstack/react-router'
import {
  AnalysisPage,
  AnalysisPending,
  deskDeps,
  deskSearch,
  loadDesk,
} from '../features/analysis/AnalysisPage'
export const Route = createFileRoute('/dashboard/radar')({
  validateSearch: deskSearch,
  loaderDeps: deskDeps,
  loader: ({ deps }) => loadDesk('radar', deps),
  head: () => ({ meta: [{ title: 'Radar mua sớm · Horsemoon' }] }),
  pendingComponent: AnalysisPending,
  component: RadarRoute,
})
function RadarRoute() {
  return <AnalysisPage mode="radar" data={Route.useLoaderData()} search={Route.useSearch()} />
}
