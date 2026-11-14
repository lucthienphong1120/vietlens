import { createFileRoute } from '@tanstack/react-router'
import { getSectorWaves } from '../lib/market/pages'
import { SectorsPage, SectorsPending, sectorsSearch } from '../features/sectors/SectorsPage'
export const Route = createFileRoute('/dashboard/sectors')({
  validateSearch: sectorsSearch,
  loaderDeps: ({ search }) => ({ level: search.level }),
  loader: ({ deps }) => getSectorWaves({ data: { level: deps.level } }),
  head: () => ({ meta: [{ title: 'Sóng ngành · Horsemoon' }] }),
  pendingComponent: SectorsPending,
  component: SectorsRoute,
})
function SectorsRoute() {
  return <SectorsPage view={Route.useLoaderData()} search={Route.useSearch()} />
}
