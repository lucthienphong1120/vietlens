/**
 * Hiệu suất tín hiệu: public (every tier, guests included). First the simulated result of
 * the verdicts early / entry / pullback, then walk-forward and hold-out
 * results of the factor portfolio, plus the paper book once it exists. The copy is
 * deliberately plain: no robust edge, and the hold-out trails VNINDEX. Only the first
 * sentence is static; every number comes from the data (holdoutVerdict).
 * Data: Gateway /performance/public through getPublicPerformance.
 */
import { useRouter } from '@tanstack/react-router'
import { Disclaimer, EmptyState, ErrorState, PageTitle, Panel } from '../../components/ui'
import { fmtPct } from '../../lib/format'
import { useT } from '../../lib/i18n'
import {
  holdoutVerdict,
  type BacktestRow,
  type PaperV,
  type VerdictPerfV,
} from '../../lib/market/factor-view'
import type { View } from '../../lib/market/types'
import { AsOf, HeadlineTable, NavPanel } from './parts'
import { VerdictPerf } from './VerdictPerf'

type Perf = View<{ backtests: BacktestRow[]; paper: PaperV[]; verdicts: VerdictPerfV | null }>

export function SignalPerfPage({ perf }: { perf: Perf }) {
  const t = useT()
  const router = useRouter()
  const { backtests, paper, verdicts } = perf.data
  const failed = perf.meta.freshness === 'down'
  const hold = backtests.filter((b) => b.kind === 'holdout')
  const walk = backtests.filter((b) => b.kind === 'walk_forward')
  const { trails } = holdoutVerdict(backtests)
  const vni = hold[0]?.vnindex.totalReturn
  const statement = t('Trong giai đoạn hold-out, danh mục nhân tố đạt {a}, thấp hơn VNINDEX {b}.')
    .replace(
      '{a}',
      hold
        .map((r) => (r.portfolio.totalReturn == null ? '—' : fmtPct(r.portfolio.totalReturn, 1)))
        .join(' / '),
    )
    .replace('{b}', vni == null ? '—' : fmtPct(vni, 1))

  return (
    <>
      <PageTitle
        eyebrow={t('Hiệu suất tín hiệu')}
        title={t('Kết quả tín hiệu, kiểm định thẳng thắn.')}
        desc={t(
          'Kết quả mô phỏng của từng kết luận, rồi kiểm định walk-forward và hold-out của danh mục nhân tố. Công khai cho mọi người.',
        )}
        right={failed ? undefined : <AsOf asOf={perf.meta.asOf} />}
      />
      <div className="grid grid-cols-12 gap-3">
        {failed ? (
          <div className="hm-panel col-span-12 p-4">
            <ErrorState
              text={t('Chưa tải được dữ liệu kiểm định')}
              onRetry={() => void router.invalidate()}
            />
          </div>
        ) : (
          <>
            <VerdictPerf
              perf={verdicts}
              down={perf.meta.missing.includes('verdict_performance')}
              className="col-span-12"
            />
            <Panel
              className="col-span-12"
              eyebrow={t('Danh mục nhân tố')}
              title={t('Chưa có lợi thế ổn định')}
            >
              <p className="text-[15px] leading-relaxed">
                {t('Kết quả kiểm định chưa cho thấy lợi thế ổn định.')} {trails && statement}
              </p>
              <Disclaimer className="mt-3" />
            </Panel>
            <Panel
              className="col-span-12"
              eyebrow={t('Hold-out')}
              title={t('Giai đoạn giữ lại, chạy một lần')}
            >
              {hold.length ? (
                <HeadlineTable rows={hold} caption={t('Kết quả hold-out')} />
              ) : (
                <EmptyState title={t('Chưa có kết quả hold-out')} />
              )}
            </Panel>
            <Panel
              className="col-span-12"
              eyebrow={t('Walk-forward')}
              title={t('Kiểm định cuốn chiếu')}
            >
              {walk.length ? (
                <HeadlineTable rows={walk} caption={t('Kết quả walk-forward')} />
              ) : (
                <EmptyState title={t('Chưa có kết quả walk-forward')} />
              )}
            </Panel>
            <Panel className="col-span-12" eyebrow={t('Sổ giấy')} title={t('Giá trị tài sản ròng')}>
              {paper.length ? (
                <div className="space-y-6">
                  {paper.map((p, i) => (
                    <div key={i}>
                      <div className="eyebrow mb-2">
                        {p.useRegime
                          ? t('Lọc theo chế độ thị trường')
                          : t('Không lọc chế độ thị trường')}
                      </div>
                      <NavPanel view={p.view} />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title={t('Sổ giấy chưa bắt đầu')}
                  desc={t('Sổ giấy bắt đầu từ phiên giao dịch kế tiếp.')}
                  kind="bars"
                />
              )}
              <Disclaimer className="mt-3" />
            </Panel>
          </>
        )}
      </div>
    </>
  )
}
