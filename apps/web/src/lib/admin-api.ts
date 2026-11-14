import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
export const getAdminUsers = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      q: z.string().trim().max(100).optional(),
      page: z.number().int().min(1).default(1),
    }),
  )
  .handler(async ({ data }) => {
    const { adminUsers } = await import('../server/admin.server')
    return adminUsers(data)
  })
