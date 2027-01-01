import { createFileRoute } from '@tanstack/react-router'
import { NetWorthPage } from '../features/net-worth/NetWorthPage'
export const Route = createFileRoute('/dashboard/tai-san')({
  head: () => ({ meta: [{ title: 'Tổng tài sản · VietLens' }] }),
  component: NetWorthPage,
})
