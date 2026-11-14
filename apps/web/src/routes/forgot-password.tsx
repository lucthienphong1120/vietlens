import { useState, type FormEvent } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Button, ErrorMessage, Field, Input } from '../components/ui'
import { message } from '../lib/AppProvider'
import { authCall, authClient } from '../lib/auth-client'
import { useT } from '../lib/i18n'

function ForgotPassword() {
  const t = useT()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [sent, setSent] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const email = String(new FormData(e.currentTarget).get('email'))
    setBusy(true)
    setError('')
    try {
      await authCall(authClient.requestPasswordReset({ email, redirectTo: '/reset-password' }))
      setSent(true)
    } catch (e) {
      setError(message(e))
    }
    setBusy(false)
  }
  return (
    <main className="mx-auto max-w-lg px-6 py-24">
      <h1 className="font-heading text-3xl">{t('Khôi phục mật khẩu')}</h1>
      <p className="my-5 text-muted-foreground">
        {t('Nhập email đăng ký, chúng tôi sẽ gửi liên kết để đặt lại mật khẩu.')}
      </p>
      <form className="flex flex-col gap-5" onSubmit={submit}>
        <Field label="Email">
          <Input
            name="email"
            type="email"
            autoComplete="email"
            placeholder="ban@example.com"
            required
            maxLength={254}
            className="!h-11"
          />
        </Field>
        <ErrorMessage message={error} />
        {sent && (
          <p role="status" className="text-sm c-lime">
            {t('Nếu email đã đăng ký, chúng tôi đã gửi liên kết đặt lại.')}
          </p>
        )}
        <Button type="submit" disabled={busy} className="!h-11 w-full">
          {busy ? t('Đang xử lý…') : t('Gửi liên kết đặt lại')}
        </Button>
      </form>
      <Link to="/sign-in" className="mt-6 inline-block text-lime">
        {t('Quay lại đăng nhập →')}
      </Link>
    </main>
  )
}

export const Route = createFileRoute('/forgot-password')({
  component: ForgotPassword,
})
