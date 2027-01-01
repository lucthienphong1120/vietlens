/**
 * Simulated result of each verdict (early, entry, pullback): trades, win rate, mean R. Bad
 * results are shown like good ones. While old sessions are still being scored only the progress is
 * shown (the Gateway sends no numbers then); `stalled` means the history stays shorter than planned.
 */
import { useRouter } from '@tanstack/react-router'
import { Disclaimer, EmptyState, ErrorState, Panel, VerdictPill } from '../../components/ui'
import { useT } from '../../lib/i18n'
import { asOfDay, type VerdictPerfV } from '../../lib/market/factor-view'
import { num } from './parts'

/** Share of the old sessions scored so far by calendar days, 0–100. */
export function fillPct(p: Pick<VerdictPerfV, 'targetFrom' | 'filledTo' | 'scoresFrom'>): number {
  if (!p.filledTo) return 0
  const at = (d: string) => Date.parse(d)
  const span = at(p.scoresFrom) - at(p.targetFrom)
  const done = ((at(p.filledTo) - at(p.targetFrom)) / span) * 100
  return span > 0 ? Math.round(Math.min(100, Math.max(0, done))) : 100
}

export function VerdictPerf({
  perf,
  down,
  className,
}: {
  perf: VerdictPerfV | null
  down: boolean
  className?: string
}) {
  const t = useT()
  const router = useRouter()
  return (
    <Panel
      className={className}
      eyebrow={t('Kết luận của VietLens')}
      title={t('Mua theo từng kết luận thì được gì?')}
    >
      {down ? (
        <ErrorState
          text={t('Chưa tải được kết quả của các kết luận')}
          onRetry={() => void router.invalidate()}
        />
      ) : !perf ? (
        <EmptyState
          title={t('Chưa có kết quả')}
          desc={t('Kết quả được tính mỗi sáng Chủ nhật.')}
          kind="bars"
        />
      ) : perf.history === 'filling' ? (
        <Filling perf={perf} />
      ) : (
        <Results perf={perf} />
      )}
    </Panel>
  )
}

function Filling({ perf }: { perf: VerdictPerfV }) {
  const t = useT()
  const pct = fillPct(perf)
  return (
    <div className="space-y-3 text-[13px]">
      <p>
        {t(
          'Đang chấm lại điểm các phiên cũ từ {from}. Đủ lịch sử thì số liệu mới hiện ở đây.',
        ).replace('{from}', asOfDay(perf.targetFrom) ?? '—')}
      </p>
      <div
        role="progressbar"
        aria-label={t('Tiến độ chấm lại lịch sử')}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 overflow-hidden rounded-full bg-border"
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, background: 'var(--mint)' }}
        />
      </div>
      <p className="c-muted">
        {perf.filledTo
          ? t('Đã tới phiên {d} ({p}%), cập nhật mỗi sáng Chủ nhật.')
              .replace('{d}', asOfDay(perf.filledTo) ?? '—')
              .replace('{p}', String(pct))
          : t('Chưa chấm phiên cũ nào, cập nhật mỗi sáng Chủ nhật.')}
      </p>
    </div>
  )
}

function Results({ perf }: { perf: VerdictPerfV }) {
  const t = useT()
  const heads = ['Số lệnh', 'Tỷ lệ thắng', 'R trung bình', 'Số phiên giữ']
  return (
    <>
      <p className="mb-3 text-[13px] c-muted">
        {t('Điểm từ {a} đến {b}, tính ngày {c}.')
          .replace('{a}', asOfDay(perf.scoresFrom) ?? '—')
          .replace('{b}', asOfDay(perf.scoresTo) ?? '—')
          .replace('{c}', asOfDay(perf.computedAt) ?? '—')}{' '}
        {perf.history === 'stalled' &&
          t('Chưa chấm lại đủ các phiên cũ, nên số liệu chỉ gồm khoảng này.')}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <caption className="sr-only">{t('Kết quả mô phỏng theo kết luận')}</caption>
          <thead>
            <tr className="f-mono text-micro c-subtle">
              <th scope="col" className="py-2 pr-2 text-left font-normal">
                {t('Kết luận')}
              </th>
              {heads.map((h) => (
                <th key={h} scope="col" className="px-1 py-2 text-right font-normal md:px-2">
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {perf.rows.map((r) => (
              <tr key={r.verdict} className="border-t border-border">
                <th scope="row" className="py-2 pr-2 text-left font-normal">
                  <VerdictPill v={r.verdict} />
                  {!r.enough && (
                    <span className="mt-1 block text-micro c-subtle">
                      {t('Chưa đủ dữ liệu để kết luận')}
                    </span>
                  )}
                </th>
                <td className="num px-1 py-2 text-right md:px-2">{r.trades}</td>
                <td className="num px-1 py-2 text-right md:px-2">
                  {r.winRate == null ? '—' : `${num(r.winRate * 100, 1)}%`}
                </td>
                <td className="num px-1 py-2 text-right md:px-2">{num(r.meanR)}</td>
                <td className="num px-1 py-2 text-right md:px-2">{num(r.meanSessions, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-4 text-[13px] c-muted">
        <li>
          {t(
            'R là lãi hoặc lỗ so với mức rủi ro đã định (từ giá vào tới điểm dừng lỗ). R âm là lỗ trung bình sau phí, thuế và trượt giá.',
          )}
        </li>
        <li>
          {t(
            'Đây là mô phỏng trên điểm tính lại cho quá khứ, không phải lệnh thật. Mua ở phiên sau khi mã đổi sang kết luận đó, giữ tối đa 20 phiên.',
          )}
        </li>
        <li>
          {t(
            'Các năm cũ có thể thiếu tin tức, dòng tiền và một phần giá trị giao dịch. Một số mã đã hủy niêm yết không có trong dữ liệu, nên kết quả có thể đẹp hơn thực tế.',
          )}
        </li>
        <li>{t('Dưới 200 lệnh hoặc chưa đủ 2 năm điểm thì chưa đủ dữ liệu để kết luận.')}</li>
      </ul>
      <Disclaimer className="mt-3" />
    </>
  )
}
