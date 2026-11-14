import { createFileRoute } from '@tanstack/react-router'
import { AlertsPage } from '../features/alerts/AlertsPage'
import { getAlertsPage } from '../features/alerts/api'
export const Route = createFileRoute('/dashboard/alerts')({
  loader: () => getAlertsPage(),
  head: () => ({ meta: [{ title: 'Cảnh báo · Horsemoon' }] }),
  component: () => <AlertsPage data={Route.useLoaderData()} />,
})
