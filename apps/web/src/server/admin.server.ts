import { getRequestHeaders } from '@tanstack/react-start/server'
import { isAdmin, isAdminEmail } from './admins'
import { getAuth } from './auth.server'
import { sessionUser } from './session.server'

const PAGE_SIZE = 20

export type AdminUser = {
  id: string
  name: string
  email: string
  emailVerified: boolean
  role: string | null
  banned: boolean
  // listed in HM_ADMIN_EMAILS right now: the server refuses to ban or remove these
  protected: boolean
  createdAt: Date
}

// Admins only: null for a guest or non-admin. Logs the detail and rethrows a generic message.
export async function adminUsers({ q, page }: { q?: string; page: number }): Promise<{
  users: AdminUser[]
  total: number
  page: number
  pages: number
} | null> {
  const me = await sessionUser()
  if (!me || !isAdmin(me)) return null
  try {
    const res = await getAuth().api.listUsers({
      headers: getRequestHeaders(),
      query: {
        searchValue: q || undefined,
        searchField: 'email',
        searchOperator: 'contains',
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
        sortBy: 'createdAt',
        sortDirection: 'desc',
      },
    })
    // list-users swallows DB errors into an empty list, and an admin is always a user
    if (!q && res.total === 0) throw new Error('list-users returned no users')
    return {
      users: res.users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        emailVerified: u.emailVerified,
        role: u.role ?? null,
        banned: u.banned ?? false,
        protected: isAdminEmail(u.email),
        createdAt: u.createdAt,
      })),
      total: res.total,
      page,
      pages: Math.ceil(res.total / PAGE_SIZE),
    }
  } catch (error) {
    console.error('admin user list failed', error)
    throw new Error('Không thể tải danh sách người dùng.')
  }
}
