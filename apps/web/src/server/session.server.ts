import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from './auth.server'

// Logs the detail and rethrows a generic message, so SSR never leaks internals to the page.
export async function sessionUser(): Promise<{
  id: string
  name: string
  email: string
  emailVerified: boolean
  role: string | null
} | null> {
  try {
    const s = await getAuth().api.getSession({ headers: getRequestHeaders() })
    return s
      ? {
          id: s.user.id,
          name: s.user.name,
          email: s.user.email,
          emailVerified: s.user.emailVerified,
          role: s.user.role ?? null,
        }
      : null
  } catch (error) {
    console.error('session read failed', error)
    throw new Error('Không thể tải phiên đăng nhập.')
  }
}
