import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, ArrowUpRight, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { Wordmark } from '../../components/Wordmark'
import { Button, Field, Input, ErrorMessage } from '../../components/ui'
import { ThemeToggle } from '../../components/shell/Topbar'
import { message } from '../../lib/AppProvider'
import { authCall, authClient } from '../../lib/auth-client'
import { LangToggle, useT } from '../../lib/i18n'

/** Sample end-of-day verdict shown on the aside; static illustration, not live data. */
const SPARK = [42, 44, 43, 47, 46, 50, 49, 53, 52, 57, 55, 60, 63, 61, 66]

function VerdictCard() {
  const t = useT()
  const w = 260,
    h = 64
  const min = Math.min(...SPARK),
    max = Math.max(...SPARK)
  const pts = SPARK.map(
    (v, i) => `${(i / (SPARK.length - 1)) * w},${h - ((v - min) / (max - min)) * (h - 8) - 4}`,
  ).join(' ')
  return (
    <div className="hm-panel mt-12 max-w-md p-5" aria-hidden>
      <div className="flex items-center justify-between">
        <div className="flex items-baseline gap-3">
          <span className="f-mono text-lg c-lime">FPT</span>
          <span className="text-xs c-subtle">{t('Dữ liệu cuối phiên')}</span>
        </div>
        <span className="pill f-mono flex h-6 items-center gap-1.5 border border-current px-2 text-micro c-lime">
          ▲ {t('MUA')}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="mt-4 h-16 w-full" preserveAspectRatio="none">
        <polyline
          points={pts}
          fill="none"
          stroke="var(--lime)"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <dl className="bd-t mt-4 grid grid-cols-3 pt-4 text-xs">
        {[
          [t('Kết luận'), '8,2/10', 'c-fg'],
          [t('Vùng mua'), '128–131', 'c-fg'],
          [t('Cắt lỗ'), '122,5', 'c-coral'],
        ].map(([k, v, c]) => (
          <div key={k}>
            <dt className="c-subtle">{k}</dt>
            <dd className={`num mt-1 text-sm ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function AuthPage({
  register = false,
  google = false,
  failed = false,
}: {
  register?: boolean
  google?: boolean
  failed?: boolean
}) {
  const t = useT()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(
      failed ? t('Đăng nhập bằng Google không thành công. Vui lòng thử lại.') : '',
    ),
    [sent, setSent] = useState(false),
    [showPw, setShowPw] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      const email = String(form.get('email')),
        password = String(form.get('password'))
      if (register) {
        await authCall(
          authClient.signUp.email({
            name: String(form.get('name')).trim(),
            email,
            password,
            callbackURL: '/dashboard',
          }),
        )
        setSent(true)
        setBusy(false)
        return
      }
      await authCall(authClient.signIn.email({ email, password, callbackURL: '/dashboard' }))
      window.location.assign('/dashboard')
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  async function withGoogle() {
    setBusy(true)
    setError('')
    try {
      await authCall(
        authClient.signIn.social({
          provider: 'google',
          callbackURL: '/dashboard',
          errorCallbackURL: register ? '/sign-up' : '/sign-in',
        }),
      )
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  return (
    <div className="grid min-h-screen bg-background text-foreground lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <main className="flex flex-col px-5 py-6 sm:px-10 lg:px-16">
        <header className="flex items-center justify-between gap-3">
          <Wordmark />
          <div className="flex items-center gap-1">
            <LangToggle />
            <ThemeToggle />
          </div>
        </header>
        <div className="mx-auto my-auto w-full max-w-[400px] py-12">
          <a
            href="/"
            className="f-mono inline-flex items-center gap-1.5 text-micro uppercase tracking-[0.12em] c-subtle hv-lime"
          >
            <ArrowLeft size={12} aria-hidden /> {t('Về trang chủ')}
          </a>
          <p className="eyebrow mt-8">{register ? t('Tạo tài khoản') : t('Đăng nhập')}</p>
          <h1 className="f-head mt-3 text-[2.5rem] leading-[1.05] tracking-[-0.04em]">
            {register
              ? t('Bắt đầu miễn phí, không cần thẻ.')
              : t('Chào mừng trở lại, bắt nhịp nhé.')}
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
            {register
              ? t(
                  'Gói Free gồm bàn phân tích đầy đủ, bản đồ sóng ngành, radar mua sớm và không gian đầu tư của bạn.',
                )
              : t('Đăng nhập để mở bàn phân tích, watchlist và danh mục của bạn.')}
          </p>
          <form className="mt-8 flex flex-col gap-5" onSubmit={submit}>
            {register && (
              <Field label={t('Họ và tên')}>
                <Input
                  name="name"
                  autoComplete="name"
                  placeholder="Nguyễn Văn An"
                  required
                  maxLength={80}
                  className="!h-11"
                />
              </Field>
            )}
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
            <div>
              <div className="relative">
                <Field label={t('Mật khẩu')}>
                  <Input
                    name="password"
                    placeholder={register ? t('Tạo mật khẩu từ 8 ký tự') : t('Nhập mật khẩu')}
                    type={showPw ? 'text' : 'password'}
                    autoComplete={register ? 'new-password' : 'current-password'}
                    required
                    minLength={8}
                    maxLength={72}
                    className="!h-11 !pr-11"
                  />
                </Field>
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? t('Ẩn mật khẩu') : t('Hiện mật khẩu')}
                  aria-pressed={showPw}
                  className="absolute bottom-0 right-0 flex h-11 w-11 items-center justify-center c-subtle hv-fg"
                >
                  {showPw ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                </button>
              </div>
              <div className="mt-2 flex justify-between text-xs">
                <span className="c-subtle">{register ? t('Tối thiểu 8 ký tự.') : ''}</span>
                {!register && (
                  <Link to="/forgot-password" className="c-muted hv-lime">
                    {t('Quên mật khẩu?')}
                  </Link>
                )}
              </div>
            </div>
            <ErrorMessage message={error} />
            {sent && (
              <p role="status" className="text-sm c-lime">
                {t('Kiểm tra email để xác minh tài khoản.')}
              </p>
            )}
            <Button type="submit" disabled={busy} className="!h-11 w-full">
              {busy ? t('Đang xử lý…') : register ? t('Tạo tài khoản') : t('Đăng nhập')}
              {!busy && <ArrowUpRight size={14} aria-hidden />}
            </Button>
          </form>
          <div className="my-6 flex items-center gap-3 text-xs text-subtle">
            <span className="h-px flex-1 bg-line" />
            {t('hoặc')}
            <span className="h-px flex-1 bg-line" />
          </div>
          {google && (
            <Button
              type="button"
              secondary
              disabled={busy}
              onClick={withGoogle}
              className="mb-3 !h-11 w-full"
            >
              {t('Tiếp tục với Google')}
            </Button>
          )}
          <Link
            to="/dashboard"
            className={cn(buttonVariants({ variant: 'outline' }), '!h-11 w-full uppercase')}
          >
            {t('Xem tài khoản demo')}
          </Link>
          <p className="mt-8 text-sm text-muted-foreground">
            {register ? t('Đã có tài khoản? ') : t('Chưa có tài khoản? ')}
            <Link
              to={register ? '/sign-in' : '/sign-up'}
              className="c-lime underline-offset-4 hover:underline"
            >
              {register ? t('Đăng nhập') : t('Tạo tài khoản miễn phí')}
            </Link>
          </p>
        </div>
        <p className="flex items-center gap-2 text-micro c-subtle">
          <ShieldCheck size={13} aria-hidden />
          {t('Mật khẩu băm scrypt, phiên lưu bằng cookie httpOnly.')}
        </p>
      </main>
      <aside className="panel-glow bd-l relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-center lg:p-16">
        {/* hairline grid: the terminal's ruled paper */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px)',
            backgroundSize: '64px 64px',
            maskImage: 'radial-gradient(ellipse at 70% 40%, #000 20%, transparent 75%)',
            WebkitMaskImage: 'radial-gradient(ellipse at 70% 40%, #000 20%, transparent 75%)',
          }}
        />
        <div className="relative">
          <p className="eyebrow">Horsemoon / Investment Intelligence</p>
          <h2 className="f-head mt-8 max-w-xl text-6xl leading-[1.02] tracking-[-0.04em]">
            {t('Đọc thị trường')} <span className="c-lime">{t('trước khi')}</span> {t('nó chạy.')}
          </h2>
          <p className="mt-6 max-w-md leading-relaxed text-muted-foreground">
            {t(
              'Bảy góc nhìn cho mỗi cổ phiếu, gộp thành một kết luận và một kế hoạch hành động đã tính trước rủi ro.',
            )}
          </p>
          <VerdictCard />
          <div className="bd-t mt-12 grid max-w-md grid-cols-3 pt-6">
            {[
              ['07', t('Vai trò phân tích')],
              ['39', t('Mã theo dõi')],
              ['10', t('Ngành theo dõi')],
            ].map(([n, label]) => (
              <div key={label}>
                <strong className="f-head text-3xl font-medium c-lime">{n}</strong>
                <p className="mt-2 text-xs text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  )
}
