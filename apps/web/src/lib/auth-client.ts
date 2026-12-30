import { createAuthClient } from 'better-auth/react'
import { adminClient } from 'better-auth/client/plugins'

export const authClient = createAuthClient({ plugins: [adminClient()] })

const MESSAGES: Record<string, string> = {
  // The server gives this same code for an unverified account, so the hint is always shown.
  INVALID_EMAIL_OR_PASSWORD:
    'Email hoặc mật khẩu không đúng. Nếu vừa đăng ký, hãy mở liên kết xác minh trong email trước.',
  PASSWORD_TOO_SHORT: 'Mật khẩu tối thiểu 8 ký tự.',
  PASSWORD_TOO_LONG: 'Mật khẩu tối đa 72 ký tự.',
  INVALID_PASSWORD: 'Mật khẩu hiện tại không đúng.',
  BANNED_USER: 'Tài khoản đã bị khoá. Liên hệ quản trị viên.',
  NOT_ADMIN: 'Bạn không có quyền thực hiện thao tác này.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  PROTECTED_ADMIN: 'Không thể khoá hoặc xoá tài khoản quản trị.',
  YOU_CANNOT_BAN_YOURSELF: 'Không thể thao tác trên chính tài khoản của bạn.',
  YOU_CANNOT_REMOVE_YOURSELF: 'Không thể thao tác trên chính tài khoản của bạn.',
}
const TOO_MANY = 'Bạn đã thử quá nhiều lần. Vui lòng đợi một lúc rồi thử lại.'
const GENERIC = 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.'

/** Vietnamese copy for a Better Auth error code; never the server's own text. */
export function authMessage(code?: string, status?: number) {
  if (code && MESSAGES[code]) return MESSAGES[code]
  return status === 429 ? TOO_MANY : GENERIC
}

/** Unwraps a Better Auth client `{ data, error }` result, throwing a Vietnamese error. */
export async function authCall<T>(
  result: Promise<{ data: T | null; error: { code?: string; status: number } | null }>,
): Promise<T> {
  const { data, error } = await result
  if (error) throw new Error(authMessage(error.code, error.status))
  return data as T
}
