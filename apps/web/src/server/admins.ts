// Pure on purpose: auth.server, session.server and admin.server all import it, so it imports none of them.

export function adminEmails(): Set<string> {
  return new Set(
    (process.env.HM_ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  )
}

export function isAdminEmail(email: string): boolean {
  return adminEmails().has(email.trim().toLowerCase())
}

export function isAdmin(u: {
  email: string
  emailVerified: boolean
  role?: string | null
}): boolean {
  return u.role === 'admin' && u.emailVerified && isAdminEmail(u.email)
}
