/** Pullback legs from the base high under the Tích lũy detail chart. Measurements only, no label. */
import { fmtP, fmtPct, fmtVol } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { baseLegs } from './accBase'
import { boxStart } from './charts'
import type { AccRow } from './quick'
import { useDailyBars } from './useQuick'

export function AccBaseLegs({ row }: { row: AccRow }) {
  const t = useT()
  const { bars } = useDailyBars(row.symbol)
  const r = bars ? baseLegs(bars, boxStart(bars, row.box.from)) : null
  // Loading/failed states belong to AccChart; once bars are in, always say something.
  if (!bars) return null
  if (!r) return <div className="f-mono mt-3 text-micro c-subtle">—</div>
  const top = bars[r.start]
  return (
    <div className="f-mono mt-3 text-micro c-subtle">
      <div className="uppercase tracking-[0.08em]">
        {t('Các nhịp điều chỉnh từ đỉnh nền {d} {p}')
          .replace('{d}', top.d)
          .replace('{p}', fmtP(top.h))}
      </div>
      {r.short && <div>{t('Nền ngắn hơn 60 phiên')}</div>}
      {r.legs.length ? (
        <ul role="list" className="mt-1 grid gap-0.5 c-muted">
          {r.legs.map((l) => (
            <li key={l.iHi}>
              {fmtPct(l.depth * 100, 1)} · {t('KL TB')} {fmtVol(l.vol)}
              {l.open && ` · ${t('đang chạy')}`}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-1">—</div>
      )}
      <div className="mt-1">
        {t('Co hẹp liên tiếp')}: {r.contractions} · {t('nhỏ hơn nhịp trước')}: {r.smaller}/
        {r.legs.length} · {t('ngưỡng đảo chiều 3%')}
      </div>
    </div>
  )
}
