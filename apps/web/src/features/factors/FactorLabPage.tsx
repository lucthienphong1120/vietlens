/**
 * Factor Lab (Pro): factor library with IC and decay, the ensemble with market regime and
 * latest cycle, the four frozen backtests with their NAV, the paper book, and (Max) the
 * custom backtest. Free and guests get a Locked block per section; the Gateway sends no
 * numbers for them. Data: getFactorLab, getBacktestNav through the Gateway.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Disclaimer, EmptyState, PageTitle, Panel, Segmented } from '../../components/ui'
import { useT } from '../../lib/i18n'
import { asOfDay, type EnsembleV } from '../../lib/market/factor-view'
import { getBacktestNav, getFactorLab } from '../../lib/market/factors'
import { isLocked } from '../../lib/market/types'
import { FactorTable } from './FactorTable'
import { JobPanel } from './JobPanel'
import { AsOf, Block, HeadlineTable, NavPanel, cycleLabel, num, regimeLabel } from './parts'

type Lab = Awaited<ReturnType<typeof getFactorLab>>

function Ensemble({ e }: { e: EnsembleV }) {
  const t = useT()
  if (!e.members.length)
    return (
      <EmptyState title={t('Chưa có tổ hợp nhân tố')} desc={t('Chu kỳ chọn nhân tố chưa chạy.')} />
    )
  const m = e.market
  const c = e.cycle
  return (
    <div className="space-y-4">
      <dl className="f-mono grid grid-cols-2 gap-x-6 gap-y-2 text-micro sm:grid-cols-4">
        {[
          [t('Chế độ thị trường'), m?.regimeState ? regimeLabel(t, m.regimeState) : '—'],
          [t('Mức phơi nhiễm'), m?.exposurePct == null ? '—' : `${num(m.exposurePct, 0)}%`],
          [t('Xu hướng'), num(m?.trend, 2)],
          [t('Độ rộng'), num(m?.breadth, 2)],
          [t('Chu kỳ gần nhất'), c ? (asOfDay(c.d) ?? t('Chưa có ngày')) : '—'],
          [t('Trạng thái chu kỳ'), c ? cycleLabel(t, c.status) : '—'],
          [t('Hoàn tất lúc'), c?.finishedAt ? c.finishedAt.slice(0, 16).replace('T', ' ') : '—'],
          [t('Cờ phản hồi'), c ? String(c.feedbackFlags) : '—'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="c-subtle">{k}</dt>
            <dd className="num mt-0.5 text-[14px]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-[13px]">
          <caption className="sr-only">{t('Thành viên tổ hợp nhân tố')}</caption>
          <thead>
            <tr className="f-mono text-micro c-subtle">
              <th scope="col" className="py-2 pr-3 text-left font-normal">
                {t('Nhân tố')}
              </th>
              {['Kỳ giữ', 'Trọng số', 'Hướng', 'RankICIR'].map((h) => (
                <th key={h} scope="col" className="px-2 py-2 text-right font-normal">
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {e.members.map((x) => (
              <tr key={`${x.factor}-${x.horizon}`} className="border-t border-border">
                <th scope="row" className="f-mono py-1.5 pr-3 text-left font-normal">
                  {x.factor}
                </th>
                <td className="num px-2 py-1.5 text-right">{x.horizon}</td>
                <td className="num px-2 py-1.5 text-right">{num(x.weight, 3)}</td>
                <td className="num px-2 py-1.5 text-right">{x.direction > 0 ? '+' : '−'}</td>
                <td className="num px-2 py-1.5 text-right">{num(x.rankIcir, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function FactorLabPage({ lab }: { lab: Lab }) {
  const t = useT()
  const [nav, setNav] = useState(lab.nav)
  const [navBusy, setNavBusy] = useState(false)
  const backtests = isLocked(lab.backtests.data) ? [] : lab.backtests.data
  const navId = !isLocked(nav.data) ? nav.data.backtestId : 0
  const seq = useRef(0)
  // a retry or invalidate gives new loader data: take it, and drop any older response
  useEffect(() => {
    seq.current++
    setNav(lab.nav)
    setNavBusy(false)
  }, [lab.nav])
  const pick = (id: number) => {
    const mine = ++seq.current
    setNavBusy(true)
    getBacktestNav({ data: { id } })
      .then((r) => mine === seq.current && setNav(r))
      .catch(
        () =>
          mine === seq.current &&
          setNav({ data: nav.data, meta: { ...nav.meta, freshness: 'down', missing: ['nav'] } }),
      )
      .finally(() => mine === seq.current && setNavBusy(false))
  }
  const label = (b: (typeof backtests)[number]) =>
    `${b.kind === 'holdout' ? 'Hold-out' : 'Walk-forward'} · ${b.useRegime ? t('có lọc') : t('không lọc')}`

  return (
    <>
      <PageTitle
        eyebrow={t('Factor Lab')}
        title={t('Phòng thí nghiệm nhân tố.')}
        desc={
          <>
            {t('Thư viện nhân tố, tổ hợp hiện hành, backtest đã đóng băng và sổ giấy.')}{' '}
            <Link to="/dashboard/hieu-suat-tin-hieu" className="c-lime hover:underline">
              {t('Xem kết quả công khai')}
            </Link>
          </>
        }
      />
      <div className="grid grid-cols-12 gap-3">
        <Panel
          className="col-span-12 lg:col-span-7"
          eyebrow={t('Tổ hợp nhân tố')}
          title={t('Tổ hợp, chế độ thị trường và chu kỳ')}
          right={isLocked(lab.ensemble.data) ? undefined : <AsOf asOf={lab.ensemble.meta.asOf} />}
        >
          <Block
            part={lab.ensemble}
            benefit={t('Tổ hợp nhân tố hiện hành, chế độ thị trường và chu kỳ cập nhật gần nhất.')}
            rows={2}
          >
            {(e) => <Ensemble e={e} />}
          </Block>
          <Disclaimer className="mt-3" />
        </Panel>
        <Panel
          className="col-span-12 lg:col-span-5"
          eyebrow={t('Sổ giấy')}
          title={t('Sổ giấy theo thời gian thực')}
        >
          <Block
            part={lab.paper}
            benefit={t('Đường giá trị ròng của sổ giấy so với cân bằng đều và VNINDEX.')}
            rows={2}
          >
            {(paper) =>
              paper.length ? (
                <div className="space-y-5">
                  {paper.map((p, i) => (
                    <div key={i}>
                      <div className="eyebrow mb-2">
                        {p.useRegime
                          ? t('Có lọc chế độ thị trường')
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
              )
            }
          </Block>
          <Disclaimer className="mt-3" />
        </Panel>
        <Panel
          className="col-span-12"
          eyebrow={t('Backtest đã đóng băng')}
          title={t('Bốn backtest và đường hiệu suất')}
        >
          <Block
            part={lab.backtests}
            benefit={t('Bốn backtest walk-forward và hold-out với đường hiệu suất so với VNINDEX.')}
            rows={2}
          >
            {(rows) =>
              rows.length ? (
                <div className="space-y-5">
                  <HeadlineTable rows={rows} caption={t('Bốn backtest đã đóng băng')} />
                  <Segmented
                    label={t('Chọn backtest')}
                    value={navId}
                    onChange={pick}
                    options={rows.flatMap((b) => (b.id == null ? [] : [{ v: b.id, l: label(b) }]))}
                    size="sm"
                  />
                  <div aria-busy={navBusy}>
                    <Block part={nav} benefit={t('Đường hiệu suất của backtest.')}>
                      {(n) => <NavPanel view={n} />}
                    </Block>
                  </div>
                </div>
              ) : (
                <EmptyState title={t('Chưa có backtest')} />
              )
            }
          </Block>
          <Disclaimer className="mt-3" />
        </Panel>
        <FactorTable factors={lab.factors} ic={lab.ic} />
        <JobPanel job={lab.job} />
      </div>
    </>
  )
}
