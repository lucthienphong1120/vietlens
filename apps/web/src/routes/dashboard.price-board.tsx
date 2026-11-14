import { createFileRoute } from '@tanstack/react-router'
import { BoardPage } from '../features/board/BoardPage'
import { getBoard } from '../lib/live/api'
export const Route = createFileRoute('/dashboard/price-board')({
  loader: () => getBoard({ data: { basket: 'vn30' } }),
  head: () => ({ meta: [{ title: 'Bảng giá · Horsemoon' }] }),
  component: () => <BoardPage initial={Route.useLoaderData()} />,
})
