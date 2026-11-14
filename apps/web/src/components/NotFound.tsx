import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { Link } from '@tanstack/react-router'
import { ArrowRight } from 'lucide-react'
import { Logo } from './shell/Logo'
import { LineArt } from './ui'
import { useT } from '../lib/i18n'

/** 404 / unknown symbol or article. Renders outside the dashboard shell. */
export function NotFound() {
  const t = useT()
  return (
    <main className="relative z-[2] grid min-h-[100dvh] place-content-center px-6 py-16">
      <div className="hm-panel mx-auto w-full max-w-[520px] p-6 text-center md:p-8">
        <div className="flex justify-center">
          <Logo small />
        </div>
        <div className="mt-8 flex justify-center">
          <LineArt kind="bars" size={140} />
        </div>
        <div className="eyebrow mt-6">404 / {t('KHÔNG TÌM THẤY')}</div>
        <h1 className="f-head mt-3 text-[34px] leading-[1] tracking-[-0.04em] md:text-[40px]">
          {t('Không tìm thấy trang.')}
        </h1>
        <p className="mt-3 text-[14px] c-muted">{t('Đường dẫn hoặc mã cổ phiếu không tồn tại.')}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link to="/dashboard" className={cn(buttonVariants())}>
            {t('Về Tổng quan')} <ArrowRight size={13} aria-hidden />
          </Link>
          <Link to="/" className={cn(buttonVariants({ variant: 'outline' }))}>
            {t('Về trang chủ')}
          </Link>
        </div>
      </div>
    </main>
  )
}
