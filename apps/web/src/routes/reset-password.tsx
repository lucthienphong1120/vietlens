import { useState, type FormEvent } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Button, ErrorMessage, Field, Input } from '../components/ui'
import { message } from '../lib/AppProvider'
import { authCall, authClient } from '../lib/auth-client'
import { useT } from '../lib/i18n'

function ResetPassword() {
  const t = useT()
  const { token, error: linkError } = Route.useSearch()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [done, setDone] = useState(false),
    [invalid, setInvalid] = useState(!token || Boolean(linkError))
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !token) return
    const form = new FormData(e.currentTarget),
      newPassword = String(form.get('password'))
    if (newPassword !== String(form.get('confirm'))) {
      setError(t('Mật khẩu xác nhận không khớp.'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await authClient.resetPassword({ newPassword, token })
      if (result.error?.code === 'INVALID_TOKEN') setInvalid(true)
      else {
        await authCall(Promise.resolve(result))
        setDone(true)
      }
    } catch (e) {
      setError(message(e))
    }
    setBusy(false)
  }
  const signIn = (
    <Link to="/sign-in" className="mt-6 inline-block text-lime">
      {t('Đăng nhập')}
    </Link>
  )
  return (
    <main className="mx-auto max-w-lg px-6 py-24">
      <h1 className="font-heading text-3xl">{t('Đặt lại mật khẩu')}</h1>
      {invalid ? (
        <>
          <p role="alert" className="my-5 text-muted-foreground">
            {t('Liên kết đặt lại không hợp lệ hoặc đã hết hạn.')}
          </p>
          <Link to="/forgot-password" className="text-lime">
            {t('Gửi lại liên kết')}
          </Link>
          <br />
          {signIn}
        </>
      ) : done ? (
        <>
          <p role="status" className="my-5 text-sm c-lime">
            {t('Đã đặt lại mật khẩu. Bạn có thể đăng nhập.')}
          </p>
          {signIn}
        </>
      ) : (
        <form className="mt-5 flex flex-col gap-5" onSubmit={submit}>
          <Field label={t('Mật khẩu mới')}>
            <Input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={72}
              className="!h-11"
            />
          </Field>
          <Field label={t('Xác nhận mật khẩu mới')}>
            <Input
              name="confirm"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={72}
              className="!h-11"
            />
          </Field>
          <ErrorMessage message={error} />
          <Button type="submit" disabled={busy} className="!h-11 w-full">
            {busy ? t('Đang xử lý…') : t('Đặt lại mật khẩu')}
          </Button>
        </form>
      )}
    </main>
  )
}

export const Route = createFileRoute('/reset-password')({
  validateSearch: (s: Record<string, unknown>): { token?: string; error?: string } => ({
    ...(typeof s.token === 'string' && { token: s.token }),
    ...(typeof s.error === 'string' && { error: s.error }),
  }),
  component: ResetPassword,
})
