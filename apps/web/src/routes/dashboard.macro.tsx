import { createFileRoute } from '@tanstack/react-router'
import { MacroPage } from '../features/macro/MacroPage'
import { loadMarketContext } from '../lib/market/context'
import { getMacro } from '../lib/market/pages'
export const Route = createFileRoute('/dashboard/macro')({
  loader: async () => {
    const [data, macro] = await Promise.all([loadMarketContext({ rows: false }), getMacro()])
    return { data, macro }
  },
  head: () => ({ meta: [{ title: 'Vĩ mô · VietLens' }] }),
  component: () => <MacroPage {...Route.useLoaderData()} />,
})
