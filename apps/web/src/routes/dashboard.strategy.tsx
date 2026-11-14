import { createFileRoute } from '@tanstack/react-router'
import { StrategyPage } from '../features/strategy/StrategyPage'
import { loadMarketContext } from '../lib/market/context'
import { getRegimeScreen } from '../lib/market/pages'
export const Route = createFileRoute('/dashboard/strategy')({
  loader: async () => {
    const [data, regime] = await Promise.all([loadMarketContext(), getRegimeScreen()])
    return { data, history: regime.data.history }
  },
  head: () => ({ meta: [{ title: 'Chiến lược chỉ số · Horsemoon' }] }),
  component: () => <StrategyPage {...Route.useLoaderData()} />,
})
