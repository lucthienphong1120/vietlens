import { createFileRoute, notFound } from '@tanstack/react-router'
import { StockDetailPage } from '../features/stocks/StockDetailPage'
import { getStockPage } from '../lib/market/api'

export const Route = createFileRoute('/dashboard/stocks/$symbol')({
  // Tier and user are resolved on the server (session), so the payload is already shaped.
  loader: async ({ params }) => {
    // Same shape the server fn validates; anything else is a plain 404, not an error page.
    if (!/^[A-Za-z0-9]{3,10}$/.test(params.symbol)) throw notFound()
    const data = await getStockPage({ data: { symbol: params.symbol } })
    if (!data) throw notFound()
    return data
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData
          ? `${loaderData.stock.data.symbol} · ${loaderData.stock.data.name} · Horsemoon`
          : 'Cổ phiếu · Horsemoon',
      },
    ],
  }),
  component: StockRoute,
})

function StockRoute() {
  const data = Route.useLoaderData()
  // key: remount on symbol change so tabs, dialogs and tier re-load reset.
  return <StockDetailPage key={data.stock.data.symbol} initial={data} />
}
