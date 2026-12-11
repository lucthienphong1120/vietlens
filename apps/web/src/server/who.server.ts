/**
 * Who is calling a workstream-F server function: user id + tier from the session (never from
 * the client), and a stable anonymous key for guests (Hỏi AI quota).
 */
import { guestOwner } from './anon.server'
import { sessionUser } from './session.server'
import { currentTier } from './tier.server'
import { UserError } from './workspace'

export const SIGN_IN = 'Đăng nhập để dùng tính năng này.'

export async function requireWho() {
  const [user, { tier }] = await Promise.all([sessionUser(), currentTier()])
  if (!user) throw new UserError(SIGN_IN)
  return { id: user.id, email: user.email, tier }
}

export async function ownerKey() {
  const [user, { tier }] = await Promise.all([sessionUser(), currentTier()])
  if (user) return { ownerKey: user.id, tier, signedIn: true }
  return {
    ownerKey: `anon:${guestOwner('ai')}`,
    tier,
    signedIn: false,
  }
}

/** UserError messages reach the page; anything else is logged and replaced (SSR-safe). */
export async function guard<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof UserError) throw new Error(error.message)
    if (error instanceof Error && error.name === 'ZodError')
      throw new Error('Dữ liệu không hợp lệ.')
    console.error(what, error)
    throw new Error('Không thể tải dữ liệu. Vui lòng thử lại.')
  }
}
