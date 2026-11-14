import { createFileRoute } from '@tanstack/react-router'
import { OverviewPage, OverviewSkeleton } from '../features/overview/OverviewPage'
import { getOverview } from '../lib/market/pages'

export const Route = createFileRoute('/dashboard/')({
  loader: () => getOverview(),
  pendingComponent: OverviewSkeleton,
  component: OverviewPage,
})
