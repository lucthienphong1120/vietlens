import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { AdminPage } from '../features/admin/AdminPage'
import { getAdminUsers } from '../lib/admin-api'

export const Route = createFileRoute('/dashboard/admin')({
  validateSearch: z.object({
    q: z.string().max(100).optional().catch(undefined),
    page: z.number().int().min(1).optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const result = await getAdminUsers({ data: { q: deps.q, page: deps.page ?? 1 } })
    if (!result) throw redirect({ to: '/dashboard' })
    return result
  },
  head: () => ({ meta: [{ title: 'Quản trị · Horsemoon' }] }),
  component: AdminPage,
})
