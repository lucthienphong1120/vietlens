import { createFileRoute } from '@tanstack/react-router'
import { SignalPerfPage } from '../features/factors/SignalPerfPage'
import { getPublicPerformance } from '../lib/market/factors'
export const Route = createFileRoute('/dashboard/hieu-suat-tin-hieu')({
  loader: async () => ({ perf: await getPublicPerformance() }),
  head: () => ({ meta: [{ title: 'Hiệu suất tín hiệu · Horsemoon' }] }),
  component: () => <SignalPerfPage {...Route.useLoaderData()} />,
})
