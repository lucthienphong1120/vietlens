/** Page footer: outlined wordmark, link columns, legal line. */
import { useRef, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useI18n } from '../../../lib/i18n'
import { useScrub } from '../motion/useScrub'
import { Logo, scrollToId } from '../primitives'

const WRAP = 'mx-auto max-w-[1320px] px-5 md:px-8'
const LINK = 'ft-link'

/** `sections` = the method and features sections are on the page (not on the no-data page). */
export function Footer({ sections }: { sections: boolean }) {
  const { t } = useI18n()
  const mark = useRef<HTMLDivElement>(null)
  useScrub(mark, { mode: 'through' })
  return (
    <footer className="bd-t">
      <div className={WRAP}>
        <div ref={mark} aria-hidden className="ft-mark">
          <div className="ft-mark-in f-head">horsemoon</div>
        </div>
      </div>
      <div className={`${WRAP} grid gap-8 py-12 md:grid-cols-[1.4fr_1fr_1fr_1fr]`}>
        <div>
          <Logo />
          <p className="c-muted mt-4 max-w-[36ch] text-[13px] leading-relaxed">
            {t(
              'Công cụ phân tích cổ phiếu Việt Nam theo bốn bước: sóng ngành, cổ phiếu dẫn dắt, điểm mua, kỷ luật.',
            )}
          </p>
        </div>
        <FooterCol title={t('Sản phẩm')}>
          <Link to="/dashboard" className={LINK}>
            {t('Tổng quan')}
          </Link>
          <Link to="/dashboard/sectors" className={LINK}>
            {t('Sóng ngành')}
          </Link>
          <Link to="/dashboard/analysis" className={LINK}>
            {t('Bàn phân tích')}
          </Link>
        </FooterCol>
        <FooterCol title={t('Tài nguyên')}>
          {sections && <AnchorLink id="method">{t('Phương pháp')}</AnchorLink>}
          {sections && <AnchorLink id="features">{t('Tính năng')}</AnchorLink>}
          <AnchorLink id="faq">{t('Hỏi đáp')}</AnchorLink>
        </FooterCol>
        <FooterCol title={t('Pháp lý')}>
          {/* TODO: legal pages (01 §8) not published yet. */}
          <span className="c-subtle flex min-h-[32px] items-center text-[13px]">
            {t('Điều khoản sử dụng')}
          </span>
          <span className="c-subtle flex min-h-[32px] items-center text-[13px]">
            {t('Chính sách bảo mật')}
          </span>
          <span className="c-subtle flex min-h-[32px] items-center text-[13px]">
            {t('Miễn trừ trách nhiệm')}
          </span>
        </FooterCol>
      </div>
      <div
        className={`${WRAP} bd-t f-mono c-subtle flex flex-col justify-between gap-2 py-5 text-micro md:flex-row`}
      >
        <span>
          {t(
            'Không phải khuyến nghị đầu tư. VietLens là công cụ phân tích, không phải công ty chứng khoán, không đặt lệnh, không giữ tiền.',
          )}
        </span>
        <span>© 2026 VietLens · fork phát triển theo MIT</span>
      </div>
    </footer>
  )
}

function FooterCol({ title, children }: { title: string; children: ReactNode }) {
  const items = (Array.isArray(children) ? children : [children]).filter(Boolean)
  return (
    <div>
      <div className="f-mono c-subtle text-micro tracking-[0.15em] uppercase">{title}</div>
      <ul className="mt-2">
        {items.map((c, i) => (
          <li key={i}>{c}</li>
        ))}
      </ul>
    </div>
  )
}

function AnchorLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <a
      href={`#${id}`}
      onClick={(e) => {
        e.preventDefault()
        scrollToId(id)
      }}
      className={LINK}
    >
      {children}
    </a>
  )
}
