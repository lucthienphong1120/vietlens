/**
 * Public landing page `/` — "Trăng kéo sóng". The scroll is the playhead: hero sky (one tide
 * line per sector, a moon that follows the pointer), market tape, a manifesto that lights up
 * word by word, the pinned four-chapter method story, features, personas, FAQ and a finale where the scroll assembles the Horsemoon mark.
 * Motion engine: ./motion (no animation library); styles: src/styles/landing/*.css.
 */
import type { ReactNode } from 'react'
import { useI18n } from '../../lib/i18n'
import type { LandingData } from './data'
import { FaqSection } from './FaqSection'
import { Hero } from './hero/Hero'
import { LandingNav } from './LandingNav'
import { MarketTape } from './MarketTape'
import { SectionTitle } from './motion/Kinetic'
import { Features } from './sections/Features'
import { Finale } from './sections/Finale'
import { Footer } from './sections/Footer'
import { Manifesto } from './sections/Manifesto'
import { Personas } from './sections/Personas'
import { MethodStory } from './story/MethodStory'

const WRAP = 'mx-auto max-w-[1320px] px-5 md:px-8'

function Shell({ children, sections }: { children: ReactNode; sections: boolean }) {
  const { t } = useI18n()
  return (
    <div className="lp relative z-[2] overflow-x-clip" id="dau-trang">
      <div className="hm-grain" aria-hidden />
      <a
        href="#noi-dung"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-lime focus:px-3 focus:py-2 focus:text-background"
      >
        {t('Bỏ qua tới nội dung')}
      </a>
      <LandingNav sections={sections} />
      <main id="noi-dung">{children}</main>
      <Footer sections={sections} />
    </div>
  )
}

/**
 * Landing without market data (Gateway down or nothing scored yet): hero, FAQ and
 * the finale only. Never shows placeholder numbers.
 */
export function LandingStatic() {
  return (
    <Shell sections={false}>
      <Hero data={null} />
      <div className="bd-t">
        <FaqSection />
      </div>
      <Finale />
    </Shell>
  )
}

export function LandingPage({ data }: { data: LandingData }) {
  const { t, lang } = useI18n()
  const sc = data.showcase
  return (
    <Shell sections>
      <Hero data={data} />
      <MarketTape data={data} />
      <Manifesto data={data} />

      <section id="method" className="bd-t scroll-mt-20 pt-20 md:pt-28">
        <div className={WRAP}>
          <SectionTitle
            title={t('Bốn bước nối thành một chuỗi.')}
            desc={
              <>
                {t(
                  'Mỗi quyết định đi qua đủ bốn bước. Bỏ một bước, Horsemoon sẽ nói rõ vì sao chưa nên hành động.',
                )}{' '}
                <span className="c-fg">
                  {lang === 'en'
                    ? `The example below uses real figures for ${sc.symbol} from the ${data.asOf} session.`
                    : `Ví dụ bên dưới dùng số liệu thật của ${sc.symbol}, phiên ${data.asOf}.`}
                </span>
              </>
            }
          />
        </div>
        <div className={WRAP}>
          <MethodStory data={data} />
        </div>
      </section>

      <Features data={data} />
      <Personas />
      <div className="bd-t">
        <FaqSection />
      </div>
      <Finale />
    </Shell>
  )
}
