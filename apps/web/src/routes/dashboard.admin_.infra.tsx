import { createFileRoute, redirect } from '@tanstack/react-router'
import { InfraPage } from '../features/admin/InfraPage'
import { getInfraStatus } from '../lib/infra-api'

export const Route = createFileRoute('/dashboard/admin_/infra')({
  loader: async () => {
    const result = await getInfraStatus()
    if (!result) throw redirect({ to: '/dashboard' })
    return result
  },
  head: () => ({ meta: [{ title: 'Hạ tầng · Horsemoon' }] }),
  component: InfraPage,
})
