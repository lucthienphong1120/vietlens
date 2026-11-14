/**
 * One of the six analysts (prototype `AnalystCard`). Free sees the score, verdict
 * bucket and summary; the numbered points are Pro (01 §4.2).
 */
import { ANALYSTS, scoreBucket } from '../../lib/domain'
import { scoreColor } from '../../lib/format'
import type { AnalystView } from '../../lib/market/types'
import { Locked, Pill, ScoreBar } from '../../components/ui'
import { useT } from '../../lib/i18n'

const BUCKET = {
  pos: { label: 'Tích cực', sign: '+', color: 'var(--lime)' },
  neu: { label: 'Trung lập', sign: '±', color: 'var(--gold)' },
  neg: { label: 'Tiêu cực', sign: '−', color: 'var(--coral)' },
} as const

export function AnalystCard({
  idx,
  analyst,
  locked,
}: {
  idx: number
  analyst: AnalystView
  locked: boolean
}) {
  const t = useT()
  const a = ANALYSTS[idx]
  const v = analyst.score
  const b = BUCKET[scoreBucket(v)]
  return (
    <article className="hm-panel flex flex-col p-4 md:p-5" aria-labelledby={`analyst-${a.key}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="eyebrow">
            {String(idx + 1).padStart(2, '0')} / {a.name.toUpperCase()}
          </div>
          <h3 id={`analyst-${a.key}`} className="f-head mt-1.5 text-[17px] leading-snug">
            {analyst.title || t(a.role)}
          </h3>
          {analyst.role && <div className="f-mono mt-0.5 text-micro c-subtle">{analyst.role}</div>}
        </div>
        <span
          className="f-head text-[30px] leading-none tracking-[-0.04em]"
          style={{ color: analyst.noScore ? 'var(--subtle)' : scoreColor(v) }}
          aria-hidden
        >
          {analyst.noScore ? '—' : v}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {analyst.noScore ? (
          <Pill size="sm">{t('Chưa đủ dữ liệu')}</Pill>
        ) : (
          <>
            <ScoreBar value={v} showValue={false} label={a.name} />
            <Pill size="sm" color={b.color}>
              <span aria-hidden>{b.sign}</span> {t(b.label)}
            </Pill>
          </>
        )}
      </div>
      <p className="mt-3 text-[13px] leading-relaxed">{analyst.summary}</p>
      <div className="mt-3 flex-1">
        {locked ? (
          <Locked
            rows={1}
            cols={2}
            benefit={t('Xem các luận cứ có số liệu phía sau điểm số của từng nhà phân tích.')}
          />
        ) : analyst.points.length ? (
          <ul className="space-y-1.5">
            {analyst.points.map((p, i) => (
              <li key={i} className="flex gap-2 text-[13px] c-muted">
                <span className="f-mono pt-[3px] text-micro c-subtle" aria-hidden>
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] c-subtle">{t('Chưa có luận cứ chi tiết.')}</p>
        )}
      </div>
    </article>
  )
}
