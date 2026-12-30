import { describe, it, expect } from 'vitest'
import { authCall, authMessage } from './auth-client'

const VI = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i

describe('auth-client errors', () => {
  it('maps Better Auth error codes to Vietnamese and never surfaces raw server text', async () => {
    expect(authMessage('INVALID_EMAIL_OR_PASSWORD')).toBe(
      'Email hoặc mật khẩu không đúng. Nếu vừa đăng ký, hãy mở liên kết xác minh trong email trước.',
    )
    for (const code of ['PASSWORD_TOO_SHORT', 'PASSWORD_TOO_LONG', 'INVALID_PASSWORD'])
      expect(authMessage(code)).toMatch(VI)

    // Never says that an email is registered, whatever the server answers.
    expect(authMessage('USER_ALREADY_EXISTS')).toBe(authMessage('SOMETHING_NEW'))

    // Unknown code or none: generic Vietnamese, never the server's English text.
    const generic = authMessage('SOMETHING_NEW')
    expect(generic).toMatch(VI)
    expect(authMessage(undefined)).toBe(generic)
    const raw = 'duplicate key value violates unique constraint "users_email_key"'
    const err = await authCall(
      Promise.resolve({ data: null, error: { code: 'SOMETHING_NEW', message: raw, status: 500 } }),
    ).then(
      () => null,
      (e: Error) => e,
    )
    expect(err).toBeInstanceOf(Error)
    expect(err!.message).toBe(generic)
    expect(err!.message).not.toContain('duplicate')

    // A known code keeps its mapped copy even when the server message is English.
    await expect(
      authCall(
        Promise.resolve({
          data: null,
          error: {
            code: 'INVALID_EMAIL_OR_PASSWORD',
            message: 'Invalid email or password',
            status: 401,
          },
        }),
      ),
    ).rejects.toThrow('Email hoặc mật khẩu không đúng.')
  })

  it('authCall returns data on success', async () => {
    await expect(authCall(Promise.resolve({ data: { ok: 1 }, error: null }))).resolves.toEqual({
      ok: 1,
    })
  })

  it('maps BANNED_USER, NOT_ADMIN, PROTECTED_ADMIN and the self-action codes to Vietnamese', async () => {
    expect(authMessage('BANNED_USER')).toBe('Tài khoản đã bị khoá. Liên hệ quản trị viên.')
    expect(authMessage('NOT_ADMIN')).toBe('Bạn không có quyền thực hiện thao tác này.')
    expect(authMessage('FORBIDDEN')).toBe('Bạn không có quyền thực hiện thao tác này.')
    expect(authMessage('PROTECTED_ADMIN')).toBe('Không thể khoá hoặc xoá tài khoản quản trị.')
    for (const code of ['YOU_CANNOT_BAN_YOURSELF', 'YOU_CANNOT_REMOVE_YOURSELF'])
      expect(authMessage(code)).toBe('Không thể thao tác trên chính tài khoản của bạn.')
    await expect(
      authCall(
        Promise.resolve({
          data: null,
          error: { code: 'PROTECTED_ADMIN', message: 'Protected admin', status: 403 },
        }),
      ),
    ).rejects.toThrow('Không thể khoá hoặc xoá tài khoản quản trị.')
  })
})
