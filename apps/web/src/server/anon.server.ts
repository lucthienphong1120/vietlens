import { createHash } from 'node:crypto'
import { getRequestHeaders } from '@tanstack/react-start/server'

/** Stable guest quota key: the client IP, never a client-set cookie. */
export function guestOwner(scope: string): string {
  let ip = 'local'
  try {
    const h = getRequestHeaders()
    ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip')?.trim() || 'local'
  } catch {
    // Outside a request (unit tests): keep one local bucket.
  }
  const salt = process.env.HM_ANON_SALT ?? process.env.HM_INTERNAL_SECRET ?? ''
  return createHash('sha256').update(`${scope}:${ip}:${salt}`).digest('hex').slice(0, 32)
}
