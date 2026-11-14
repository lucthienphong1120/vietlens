/**
 * One sentence that lights up word by word while the real numbers count up inside it, then the
 * same numbers as a curved wall of cards with a figure each.
 */
import { ANALYSTS } from '../../../lib/domain'
import { useI18n } from '../../../lib/i18n'
import type { LandingData } from '../data'
import { ScrubWords, type ScrubToken } from '../motion/Kinetic'
import { fmtCount } from '../motion/math'
import { StatArc } from './StatArc'

/** "a {x} b" + values → text and number tokens (placeholders survive translation). */
function toTokens(
  template: string,
  values: Record<string, number>,
  format: (v: number) => string,
): ScrubToken[] {
  return template
    .split(/\{(\w+)\}/)
    .map((part, i) => (i % 2 === 0 ? part : { key: part, value: values[part] ?? 0, format }))
}

export function Manifesto({ data }: { data: LandingData }) {
  const { t, lang } = useI18n()
  const full = data.totalTickers > 0 && data.sectors.length > 0
  const template = full
    ? t(
        'Mỗi phiên, Horsemoon quét {tickers} mã trên HOSE, HNX và UPCOM, xếp chúng vào {sectors} nhóm ngành rồi xem dòng tiền đang chảy về đâu. {analysts} nhà phân tích chấm từng mã, một trưởng phân tích chốt kết luận. Số lệnh chúng tôi đặt thay bạn: {zero}.',
      )
    : t(
        'Mỗi phiên, Horsemoon xem dòng tiền đang chảy về ngành nào. {analysts} nhà phân tích chấm từng mã, một trưởng phân tích chốt kết luận. Số lệnh chúng tôi đặt thay bạn: {zero}.',
      )
  const tokens = toTokens(
    template,
    {
      tickers: data.totalTickers,
      sectors: data.sectors.length,
      analysts: ANALYSTS.length,
      zero: 0,
    },
    // thousands are grouped the way the page's language writes them
    (v) => fmtCount(v, lang),
  )
  return (
    <section className="mx-auto max-w-[1320px] px-5 py-24 md:px-8 md:pt-36 md:pb-28">
      <div className="max-w-[1100px]">
        <ScrubWords
          tokens={tokens}
          className="f-head max-w-[22ch] text-[28px] leading-[1.14] tracking-[-0.04em] sm:max-w-none sm:text-[40px] xl:text-[56px]"
        />
        <p className="f-mono c-muted mt-8 text-[12px] md:text-right">
          {lang === 'en' ? `Figures from the ${data.asOf} session.` : `Số liệu phiên ${data.asOf}.`}
        </p>
      </div>
      <StatArc data={data} />
    </section>
  )
}
