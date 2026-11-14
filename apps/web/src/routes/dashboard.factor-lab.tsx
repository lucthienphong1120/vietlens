import { createFileRoute } from '@tanstack/react-router'
import { FactorLabPage } from '../features/factors/FactorLabPage'
import { getFactorLab } from '../lib/market/factors'
export const Route = createFileRoute('/dashboard/factor-lab')({
  loader: async () => ({ lab: await getFactorLab() }),
  head: () => ({ meta: [{ title: 'Factor Lab · Horsemoon' }] }),
  component: () => <FactorLabPage {...Route.useLoaderData()} />,
})
