import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ComparePage, compareSymbols, loadCompare } from '../features/ai/ComparePage'
/** `?ma=HPG,HSG,NKG` — up to 4 symbols, shareable. */
const search = z.object({
  ma: z
    .string()
    .trim()
    .max(40)
    .regex(/^[A-Za-z0-9,]*$/)
    .optional()
    .catch(undefined),
})
export const Route = createFileRoute('/dashboard/compare')({
  validateSearch: (s: Record<string, unknown>) => search.parse(s),
  loaderDeps: ({ search: { ma } }) => ({ ma }),
  // Real fundamentals and sector medians from the Gateway; compare.max per tier.
  loader: ({ deps }) => loadCompare(deps.ma),
  head: () => ({ meta: [{ title: 'So sánh mã · Horsemoon' }] }),
  component: CompareRoute,
})
function CompareRoute() {
  const { ma } = Route.useSearch()
  return <ComparePage data={Route.useLoaderData()} symbols={compareSymbols(ma)} />
}
