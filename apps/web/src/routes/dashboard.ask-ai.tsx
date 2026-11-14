import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AIChatPage } from '../features/ai/AIChatPage'
import { getAiUsage } from '../features/ai/api'
const search = z.object({ q: z.string().trim().max(500).optional().catch(undefined) })
export const Route = createFileRoute('/dashboard/ask-ai')({
  validateSearch: (s: Record<string, unknown>) => search.parse(s),
  loader: () => getAiUsage(),
  head: () => ({ meta: [{ title: 'Hỏi AI · Horsemoon' }] }),
  component: AIChatRoute,
})
function AIChatRoute() {
  return <AIChatPage usage={Route.useLoaderData()} q={Route.useSearch().q} />
}
