/** Closing stage: the scroll assembles the Horsemoon mark (moon waxes to full, horse appears). */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useRef } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { clamp01 } from '../motion/math'
import { useI18n } from '../../../lib/i18n'
import { KineticLines } from '../motion/Kinetic'
import { MoonPhase, type MoonHandle } from '../motion/MoonPhase'
import { useScrub } from '../motion/useScrub'
import { StartLink } from '../primitives'

/** Where the story's last chapter left the moon; the finale takes it from there to full. */
const PHASE_IN = 0.65

export function Finale() {
  const { t } = useI18n()
  const stage = useRef<HTMLDivElement>(null)
  const moon = useRef<MoonHandle>(null)
  useScrub(stage, {
    mode: 'enter',
    damping: 8,
    onUpdate(p) {
      // The moon is in view from about a third of the way in. It waxes while the stage rises,
      // and the horse lands once the stage is nearly centred, so the mark is seen being made.
      moon.current?.set(
        PHASE_IN + (1 - PHASE_IN) * clamp01((p - 0.3) / 0.38),
        clamp01((p - 0.7) / 0.14),
      )
      if (stage.current) stage.current.dataset.full = String(p >= 0.84)
    },
  })
  return (
    <section id="contact" className="mx-auto max-w-[1320px] scroll-mt-20 px-5 pb-20 md:px-8">
      <div ref={stage} data-finale data-full="true" className="finale">
        <div aria-hidden className="finale-tide" />
        <div aria-hidden className="finale-moon-pos">
          <div className="finale-moon">
            <div className="finale-ring hm-dot" style={{ inset: '-12%' }} />
            <div className="finale-ring hm-dot" style={{ inset: '-26%' }} />
            <MoonPhase
              ref={moon}
              phase={1}
              horse={1}
              tilt={-18}
              className="relative block h-full w-full"
            />
          </div>
        </div>
        <div className="finale-body">
          <KineticLines
            as="h2"
            lines={[t('Bắt nhịp thị trường.')]}
            className="lp-h1 f-head text-[44px] leading-[1.02] [text-wrap:balance] sm:text-[68px] xl:text-[92px]"
          />
          <p className="finale-sub mt-5 max-w-[44ch] text-[16px] leading-relaxed md:text-[17px]">
            {t('Tạo tài khoản, mở Tổng quan và xem hôm nay thị trường đang ở chế độ nào.')}
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-4">
            <StartLink className={cn(buttonVariants(), '!h-12 !px-5 !text-[13px]')}>
              {t('Tạo tài khoản miễn phí')} <ArrowUpRight size={14} aria-hidden />
            </StartLink>
            <span className="finale-note f-mono text-[12px]">
              {t('Miễn phí để bắt đầu · Không cần thẻ')}
            </span>
          </div>
        </div>
      </div>
    </section>
  )
}
