import { createFileRoute } from '@tanstack/react-router'
import { AgentsPage } from '../features/ai/AgentsPage'
import { getAgentsPage } from '../features/ai/agents-api'
export const Route = createFileRoute('/dashboard/agents')({
  loader: () => getAgentsPage(),
  head: () => ({ meta: [{ title: 'Agents · Horsemoon' }] }),
  component: () => <AgentsPage data={Route.useLoaderData()} />,
})
