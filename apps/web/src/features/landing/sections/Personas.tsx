/**
 * "Who is it for": three cards in a coverflow. The front card is the tab panel; the two at the
 * sides stand turned in depth and come forward on click. Below 1024px only the front card shows.
 */
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { useI18n } from '../../../lib/i18n'
import { PERSONAS } from '../content'
import { SectionTitle } from '../motion/Kinetic'
import { useTilt } from '../motion/useScrub'

export function Personas() {
  const { t } = useI18n()
  const [sel, setSel] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const stage = useRef<HTMLDivElement>(null)
  useTilt(stage)
  const n = PERSONAS.length

  const go = (i: number) => {
    setSel(i)
    tabs.current[i]?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    // leave browser shortcuts alone (Alt+← is Back)
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    const next: Record<string, number> = {
      ArrowRight: (sel + 1) % n,
      ArrowLeft: (sel + n - 1) % n,
      Home: 0,
      End: n - 1,
    }
    if (Object.hasOwn(next, e.key)) {
      e.preventDefault()
      go(next[e.key])
    }
  }

  return (
    <section className="mx-auto max-w-[1320px] px-5 pb-20 md:px-8 md:pb-28">
      <div className="bd-t pt-16 md:pt-20">
        <SectionTitle title={t('Horsemoon làm cho ba kiểu nhà đầu tư.')} />
        <div
          role="tablist"
          aria-label={t('Horsemoon làm cho ba kiểu nhà đầu tư.')}
          className="hm-panel relative mt-12 flex"
          style={{ '--sel': sel } as CSSProperties}
          onKeyDown={onKey}
        >
          {PERSONAS.map((x, i) => (
            <button
              key={x.tag}
              ref={(el) => {
                tabs.current[i] = el
              }}
              type="button"
              role="tab"
              id={`persona-tab-${i}`}
              aria-selected={i === sel}
              aria-controls="persona-panel"
              tabIndex={i === sel ? 0 : -1}
              onClick={() => setSel(i)}
              className={`f-mono min-h-[52px] min-w-0 flex-1 px-2 py-4 text-[11px] tracking-[0.08em] transition-colors sm:px-4 sm:text-[12px] sm:tracking-[0.12em] ${
                i === sel ? 'c-lime' : 'c-muted hv-lime'
              }`}
            >
              {t(x.tag)}
            </button>
          ))}
          <div
            aria-hidden
            className="ps-bar bg-lime absolute bottom-[-1px] left-0 h-[2px]"
            style={{ width: `${100 / n}%` }}
          />
        </div>
        <div ref={stage} className="ps-stage">
          {PERSONAS.map((x, i) => {
            // three cards on a ring: 0 is in front, 1 to its right, −1 to its left
            const pos = ((i - sel + n + 1) % n) - 1
            const front = pos === 0
            const Icon = x.icon
            return (
              <div
                key={x.tag}
                data-persona
                data-pos={pos}
                className="ps-card"
                style={{ '--pos': pos, '--abs': Math.abs(pos) } as CSSProperties}
                // the side cards are a mouse shortcut; the tabs above serve keyboard and AT
                {...(front
                  ? {
                      role: 'tabpanel',
                      id: 'persona-panel',
                      'aria-labelledby': `persona-tab-${i}`,
                      tabIndex: 0,
                    }
                  : { 'aria-hidden': true, onClick: () => setSel(i) })}
              >
                <div className="ps-card-in hm-panel">
                  <div className="ps-figure">
                    <span
                      data-persona-stat
                      data-long={x.stat.length > 3 || undefined}
                      className="ps-stat f-head"
                    >
                      {x.stat}
                    </span>
                    <span className="ps-unit f-mono">{t(x.unit)}</span>
                  </div>
                  <div className="ps-copy">
                    <Icon size={20} className="c-lime" aria-hidden />
                    <h3 className="lp-h2 f-head mt-4 text-[clamp(24px,2.6vw,36px)] leading-[1.08]">
                      {t(x.title)}
                    </h3>
                    <p className="c-muted mt-4 max-w-[46ch] text-[15px] leading-relaxed">
                      {t(x.text)}
                    </p>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
