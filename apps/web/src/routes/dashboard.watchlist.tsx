import { createFileRoute } from '@tanstack/react-router'
import { WatchlistPage } from '../features/workspace/WatchlistPage'
// No loader: the symbol list lives in the client workspace (AppProvider); the page
// fetches market.quotes(watch) itself and shows a skeleton meanwhile.
export const Route = createFileRoute('/dashboard/watchlist')({
  head: () => ({ meta: [{ title: 'Watchlist · Horsemoon' }] }),
  component: WatchlistPage,
})
