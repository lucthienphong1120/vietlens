/** FAQ accordion (prototype FaqSection). First item open by default. */
import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cx } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { FAQS } from './content'
import { SectionTitle } from './motion/Kinetic'
import { Reveal } from './primitives'

export function FaqSection() {
  const [open, setOpen] = useState(0)
  const t = useT()
  return (
    <section
      id="faq"
      className="mx-auto grid max-w-[1320px] scroll-mt-20 gap-10 px-5 py-20 md:px-8 md:py-28 lg:grid-cols-[0.8fr_1.2fr]"
    >
      <SectionTitle
        title={t('Trước khi bạn bắt đầu.')}
        desc={t('Không thấy câu hỏi của bạn? Gửi cho chúng tôi, phản hồi trong một ngày làm việc.')}
      />
      <Reveal>
        <div className="bd-t">
          {FAQS.map(([q, a], i) => {
            const on = open === i
            return (
              <div key={q} className="bd-b">
                <h3>
                  <button
                    type="button"
                    id={`faq-q-${i}`}
                    className="flex w-full items-center justify-between gap-4 py-5 text-left"
                    aria-expanded={on}
                    aria-controls={`faq-${i}`}
                    onClick={() => setOpen(on ? -1 : i)}
                  >
                    <span className={cx('text-[16px] md:text-[17px]', on && 'c-lime')}>{t(q)}</span>
                    {on ? (
                      <Minus size={16} className="c-lime shrink-0" aria-hidden />
                    ) : (
                      <Plus size={16} className="c-muted shrink-0" aria-hidden />
                    )}
                  </button>
                </h3>
                <div id={`faq-${i}`} role="region" aria-labelledby={`faq-q-${i}`} hidden={!on}>
                  {on && (
                    <p className="c-muted view-in max-w-[64ch] pb-5 text-[14px] leading-relaxed">
                      {t(a)}
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </Reveal>
    </section>
  )
}
