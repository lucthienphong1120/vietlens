/**
 * Regime-driven blocks of Chiến lược chỉ số (prototype §7.8.1): current regime and exposure,
 * the exposure ladder, distribution days, 6-month regime history under the VNINDEX chart,
 * sector allocation for the regime (allocPlan) and a fixed-risk position-size calculator.
 * Reads MarketContext + the Gateway regime history (Max); capital defaults to the workspace
 * setting. Free gets the exposure locked by the Gateway (regime.exposure), so the number and
 * the allocation plan built from it are shown locked.
 */
import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { AlertTriangle } from 'lucide-react'
import { PHASES, REGIMES, type RegimeKey } from '../../lib/domain'
import { fmtInt, fmtP, mix, scoreColor } from '../../lib/format'
import { useApp } from '../../lib/AppProvider'
import { useHm } from '../../lib/hm-state'
import { useI18n } from '../../lib/i18n'
import { allocPlan, positionSize } from '../../lib/allocation'
import type { MarketContext } from '../../lib/market/context'
import { isLocked, type RegimeScreenView, type StockRow } from '../../lib/market/types'
import { IndexChart } from '../../components/charts/IndexChart'
import {
  Disclaimer,
  EmptyState,
  ErrorState,
  Field,
  Locked,
  Panel,
  PhasePill,
  Pill,
  Select,
  Input,
} from '../../components/ui'

interface Rung {
  key: RegimeKey
  lo: number
  hi: number
  pos: string
  risk: number
  rule: string
}
/** Bands and risk multipliers of docs/10 §8, the same ones the analytics pipeline applies. */
export const REGIME_LADDER: Rung[] = [
  {
    key: 'confirmed_uptrend',
    lo: 80,
    hi: 100,
    pos: '6–8',
    risk: 1,
    rule: 'Giải ngân theo điểm mua, ưu tiên ngành Sóng mạnh và Khởi sóng.',
  },
  {
    key: 'uptrend_pressure',
    lo: 40,
    hi: 60,
    pos: '4–5',
    risk: 0.75,
    rule: 'Không mở vị thế mới khi ngày phân phối ≥ 4; chốt bớt mã đã chạy xa.',
  },
  {
    key: 'correction',
    lo: 10,
    hi: 30,
    pos: '2–3',
    risk: 0.5,
    rule: 'Chỉ giữ mã còn trên MA50, chờ ngày follow-through để quay lại.',
  },
  {
    key: 'downtrend',
    lo: 0,
    hi: 10,
    pos: '0–1',
    risk: 0,
    rule: 'Ưu tiên tiền mặt; theo dõi các mã giữ RS cao để chuẩn bị cho sóng sau.',
  },
]

/** Runs of the same regime over the VNINDEX series, from the daily history (dd/mm keys). */
function regimeSegments(
  dates: string[],
  history: RegimeScreenView['history'],
): [number, number, RegimeKey][] {
  if (isLocked(history) || !history.length) return []
  const byDay = new Map(history.map((h) => [h.d, h.key]))
  const out: [number, number, RegimeKey][] = []
  dates.forEach((d, i) => {
    const k = byDay.get(d)
    if (!k) return
    const last = out[out.length - 1]
    if (last && last[2] === k && last[1] === i - 1) last[1] = i
    else out.push([last && last[1] === i - 1 ? last[1] : i, i, k])
  })
  return out.filter(([a, b]) => b > a)
}

const planStop = (r: StockRow) =>
  r.pivot != null && r.pivot < r.price ? Math.min(r.pivot * 0.97, r.price * 0.93) : r.price * 0.93

export function RegimeSection({
  data,
  history,
}: {
  data: MarketContext
  history: RegimeScreenView['history']
}) {
  const app = useApp()
  const { tier } = useHm()
  const { t } = useI18n()
  const { regime, vnindex, sectors, rows } = data
  const rung = REGIME_LADDER.find((r) => r.key === regime.key) ?? REGIME_LADDER[0]
  const exposure = regime.exposure
  const [capital, setCapital] = useState(app.data.settings.capital || 500_000_000)
  const plan = useMemo(() => allocPlan(sectors, rows, exposure), [sectors, rows, exposure])
  const candidates = useMemo(
    () => rows.filter((r) => r.verdict === 'early' || r.verdict === 'entry'),
    [rows],
  )
  const [sym, setSym] = useState(candidates[0]?.symbol ?? rows[0]?.symbol ?? '')
  const row = rows.find((r) => r.symbol === sym) ?? rows[0]
  const stop = row ? +planStop(row).toFixed(2) : 0
  const size = row ? positionSize(capital, rung.risk, row.price, stop) : null
  const ftd = vnindex.findIndex((p) => p.d === regime.since)
  const segs = regimeSegments(
    vnindex.map((p) => p.d),
    history,
  )
  const span = Math.max(1, vnindex.length - 1)
  const window = regime.distributionWindow
  const expLock = regime.exposureLock
  const freeRows = 2
  const locked = tier === 'free' && plan.alloc.length > freeRows

  // No regime row (or the Gateway is down): every block below depends on it, so show one state.
  if (data.meta.missing.includes('regime'))
    return (
      <Panel className="mb-3" eyebrow={t('01 / CHẾ ĐỘ HIỆN TẠI')} title={t('Chế độ thị trường')}>
        {data.meta.freshness === 'down' ? (
          <ErrorState text={t('Chưa tải được chế độ thị trường')} />
        ) : (
          <EmptyState
            title={t('Chưa có dữ liệu chế độ thị trường')}
            desc={t('Chế độ, tỷ trọng và kế hoạch phân bổ được tính lại sau mỗi phiên.')}
          />
        )}
      </Panel>
    )

  return (
    <div className="mb-3 grid grid-cols-12 gap-3">
      <Panel
        glow
        className="col-span-12 lg:col-span-5"
        eyebrow={t('01 / CHẾ ĐỘ HIỆN TẠI')}
        title={t(regime.label)}
        right={
          <span className="f-mono text-micro c-subtle">
            {t('Từ')} {regime.since} · {regime.sessions} {t('phiên')}
          </span>
        }
      >
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <div className="f-mono text-micro c-subtle">{t('TỶ TRỌNG CỔ PHIẾU KHUYẾN NGHỊ')}</div>
            {expLock ? (
              <Locked variant="inline" plan={expLock.upgrade} className="mt-3" />
            ) : (
              <div className="num mt-2 text-[56px] leading-none c-lime">{exposure}%</div>
            )}
          </div>
          <div className="pb-1.5 text-[13px] c-muted">
            {t('Khung {lo}–{hi}% · {pos} vị thế · rủi ro {risk}% vốn mỗi lệnh')
              .replace('{lo}', String(rung.lo))
              .replace('{hi}', String(rung.hi))
              .replace('{pos}', rung.pos)
              .replace('{risk}', String(rung.risk))}
          </div>
        </div>
        <div
          className="bd relative mt-5 h-3"
          role="img"
          aria-label={
            expLock
              ? t('Tỷ trọng cổ phiếu khuyến nghị: đã khoá')
              : t('Tỷ trọng {n}% trên thang 0 đến 100').replace('{n}', String(exposure))
          }
        >
          {REGIME_LADDER.map((r) => (
            <span
              key={r.key}
              className="absolute inset-y-0"
              style={{
                left: `${r.lo}%`,
                width: `${r.hi - r.lo}%`,
                background: mix(REGIMES[r.key].color, 30),
              }}
            />
          ))}
          {!expLock && (
            <span
              className="absolute -bottom-1.5 -top-1.5 w-[2px]"
              style={{ left: `${exposure}%`, background: 'var(--foreground)' }}
            />
          )}
        </div>
        <div className="f-mono mt-1.5 flex justify-between text-micro c-subtle">
          <span>0%</span>
          <span>50%</span>
          <span>100%</span>
        </div>
        <ul className="mt-5 space-y-3">
          {regime.reasons.map((r) => (
            <li key={r.k} className="grid grid-cols-[92px_1fr] gap-3 text-[13px]">
              <span className="f-mono c-subtle">
                {t(r.k)} <span className="num mt-0.5 block text-[15px] c-fg">{r.v}</span>
              </span>
              <span className="leading-relaxed c-muted">{t(r.text)}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel
        className="col-span-12 lg:col-span-7"
        eyebrow={t('02 / BẬC THANG TỶ TRỌNG')}
        title={t('Mỗi chế độ, một giới hạn')}
        noPad
      >
        <div className="scroll-thin overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>{t('Chế độ')}</th>
                <th className="r">{t('Cổ phiếu')}</th>
                <th className="r">{t('Vị thế')}</th>
                <th className="r">{t('Rủi ro/lệnh')}</th>
                <th>{t('Quy tắc')}</th>
              </tr>
            </thead>
            <tbody>
              {REGIME_LADDER.map((r) => {
                const cur = r.key === regime.key
                return (
                  <tr
                    key={r.key}
                    style={cur ? { background: 'var(--sidebar-accent)' } : undefined}
                    aria-current={cur ? 'true' : undefined}
                  >
                    <td>
                      <span className="inline-flex items-center gap-2">
                        <span
                          aria-hidden
                          className="h-2 w-2"
                          style={{ background: REGIMES[r.key].color }}
                        />
                        <span className={cur ? 'c-fg' : 'c-muted'}>{t(REGIMES[r.key].label)}</span>
                        {cur && (
                          <Pill size="sm" color="var(--lime)">
                            {t('HIỆN TẠI')}
                          </Pill>
                        )}
                      </span>
                    </td>
                    <td className="r num">
                      {r.lo}–{r.hi}%
                    </td>
                    <td className="r num">{r.pos}</td>
                    <td className="r num">{r.risk}%</td>
                    <td className="min-w-[200px] !whitespace-normal text-[13px] c-muted">
                      {t(r.rule)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="bd-t px-4 py-4 md:px-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
              {t('Ngày phân phối · {n} phiên gần nhất').replace('{n}', String(window))}
            </span>
            <span className="num text-[12px]">
              <span className="c-coral">{regime.distributionDays}</span>
              <span className="c-subtle">
                {' '}
                / {t('ngưỡng')} {regime.distributionThreshold}
              </span>
            </span>
          </div>
          <div
            className="grid gap-[2px]"
            style={{ gridTemplateColumns: `repeat(${window},minmax(0,1fr))` }}
            role="img"
            aria-label={t('{n} ngày phân phối trong {window} phiên, ngưỡng cảnh báo {max}')
              .replace('{n}', String(regime.distributionDays))
              .replace('{window}', String(window))
              .replace('{max}', String(regime.distributionThreshold))}
          >
            {Array.from({ length: window }, (_, i) => (
              <span
                key={i}
                className="h-6"
                style={{
                  background: i < regime.distributionDays ? 'var(--coral)' : 'rgba(var(--hl),.08)',
                }}
              />
            ))}
          </div>
        </div>
      </Panel>

      <Panel
        className="col-span-12"
        eyebrow={t('03 / LỊCH SỬ CHẾ ĐỘ · 6 THÁNG')}
        title={t('Tỷ trọng đổi theo chế độ thị trường')}
      >
        <IndexChart data={vnindex} marker={ftd} height={220} asOf={data.meta.asOf} />
        {isLocked(history) ? (
          <Locked
            plan={history.upgrade}
            rows={1}
            cols={4}
            className="mt-3"
            benefit={t('Gói Max mở lịch sử chế độ thị trường theo từng phiên.')}
          />
        ) : !segs.length ? (
          <p className="mt-3 text-[13px] c-muted">
            {t('Chưa có đủ lịch sử chế độ thị trường cho giai đoạn này.')}
          </p>
        ) : (
          <div
            className="mt-3 flex h-7"
            style={{ marginLeft: 8, marginRight: 48 }}
            role="img"
            aria-label={segs
              .map(([a, b, k]) => `${vnindex[a].d}–${vnindex[b].d}: ${t(REGIMES[k].label)}`)
              .join('; ')}
          >
            {segs[0] && segs[0][0] > 0 && (
              <span aria-hidden style={{ width: `${(segs[0][0] / span) * 100}%` }} />
            )}
            {segs.map(([a, b, k], i) => (
              <span
                key={i}
                title={`${vnindex[a].d} → ${vnindex[b].d} · ${t(REGIMES[k].label)}`}
                className="f-mono flex items-center overflow-hidden whitespace-nowrap px-2 text-micro"
                style={{
                  width: `${((b - a) / span) * 100}%`,
                  background: mix(REGIMES[k].color, 22),
                  borderRight: i < segs.length - 1 ? '2px solid var(--panel)' : 0,
                }}
              >
                {(b - a) / span > 0.11 ? t(REGIMES[k].label) : ''}
              </span>
            ))}
          </div>
        )}
        <div className="f-mono mt-3 flex flex-wrap gap-x-4 gap-y-1 text-micro c-subtle">
          {REGIME_LADDER.map((r) => (
            <span key={r.key} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-2" style={{ background: REGIMES[r.key].color }} />
              {t(REGIMES[r.key].label)}
            </span>
          ))}
        </div>
      </Panel>

      <Panel
        className="col-span-12 xl:col-span-8"
        eyebrow={t('04 / PHÂN BỔ VỐN THEO NGÀNH')}
        title={t('Tiền nên nằm ở đâu')}
        noPad
      >
        {expLock ? (
          <div className="p-4 md:p-5">
            <Locked
              plan={expLock.upgrade}
              rows={3}
              cols={4}
              benefit={t(
                'Gói Pro mở tỷ trọng cổ phiếu khuyến nghị và kế hoạch phân bổ vốn theo từng ngành.',
              )}
            />
          </div>
        ) : (
          <>
            <div className="px-4 pb-4 md:px-5">
              <div className="max-w-[260px]">
                <Field label={t('Tổng vốn phân bổ (đồng)')}>
                  <Input
                    className="num text-right"
                    type="number"
                    min="0"
                    step="1000000"
                    value={capital || ''}
                    onChange={(e) => setCapital(Math.max(0, Number(e.target.value)))}
                  />
                </Field>
              </div>
              <div
                className="bd mt-4 flex h-4"
                role="img"
                aria-label={
                  plan.alloc.map((a) => `${t(a.sector.short)} ${a.weight.toFixed(0)}%`).join(', ') +
                  `, ${t('tiền mặt')} ${plan.cash.toFixed(0)}%`
                }
              >
                {plan.alloc.map((a) => (
                  <span
                    key={a.sector.id}
                    title={`${t(a.sector.short)} · ${a.weight.toFixed(1)}%`}
                    style={{
                      width: `${a.weight}%`,
                      background: PHASES[a.sector.phase].color,
                      borderRight: '2px solid var(--panel)',
                    }}
                  />
                ))}
                <span
                  title={`${t('Tiền mặt')} · ${plan.cash.toFixed(1)}%`}
                  style={{ width: `${plan.cash}%`, background: 'rgba(var(--hl),.1)' }}
                />
              </div>
            </div>
            <div className="scroll-thin bd-t overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t('Ngành')}</th>
                    <th>{t('Pha')}</th>
                    <th className="r">{t('Điểm')}</th>
                    <th className="r">{t('Tỷ trọng')}</th>
                    <th className="r">{t('Số tiền')}</th>
                    <th>{t('Mã ưu tiên')}</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.alloc.slice(0, locked ? freeRows : undefined).map((a) => (
                    <tr key={a.sector.id} className="row-h">
                      <td>{t(a.sector.name)}</td>
                      <td>
                        <PhasePill p={a.sector.phase} size="sm" />
                      </td>
                      <td className="r num" style={{ color: scoreColor(a.sector.score) }}>
                        {a.sector.score}
                      </td>
                      <td className="r num">{a.weight.toFixed(1)}%</td>
                      <td className="r num">{fmtInt((capital * a.weight) / 100)}</td>
                      <td>
                        <span className="flex gap-1.5">
                          {a.picks.map((p) => (
                            <Link
                              key={p.symbol}
                              to="/dashboard/stocks/$symbol"
                              params={{ symbol: p.symbol.toLowerCase() }}
                              className="f-mono bd hv-lime hv-border px-1.5 py-0.5 text-micro"
                            >
                              {p.symbol}
                            </Link>
                          ))}
                          {!a.picks.length && (
                            <span className="text-[12px] c-subtle">{t('Chưa có mã đạt')}</span>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {locked && (
                    <tr>
                      <td colSpan={6} className="!p-3">
                        <Locked
                          plan="pro"
                          rows={1}
                          cols={4}
                          benefit={t(
                            'Còn {n} ngành trong kế hoạch phân bổ. Gói Pro mở toàn bộ tỷ trọng và mã ưu tiên theo từng ngành.',
                          ).replace('{n}', String(plan.alloc.length - freeRows))}
                        />
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td className="c-muted">{t('Tiền mặt')}</td>
                    <td />
                    <td />
                    <td className="r num">{plan.cash.toFixed(1)}%</td>
                    <td className="r num">{fmtInt((capital * plan.cash) / 100)}</td>
                    <td className="text-[12px] c-subtle">{t('Dự phòng cho điểm mua mới')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="bd-t px-4 py-3 text-[12px] c-muted md:px-5">
              {t(
                'Mỗi ngành tối đa 30% vốn. Chỉ ngành ở pha Sóng mạnh hoặc Khởi sóng được phân bổ; trọng số theo điểm ngành.',
              )}
            </p>
          </>
        )}
      </Panel>

      <Panel
        className="col-span-12 xl:col-span-4"
        eyebrow={t('05 / KHỐI LƯỢNG MỖI LỆNH')}
        title={t('Rủi ro cố định, khối lượng thay đổi')}
      >
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('Mã')}>
            <Select value={sym} onChange={(e) => setSym(e.target.value)}>
              {(candidates.length ? candidates : rows).map((r) => (
                <option key={r.symbol}>{r.symbol}</option>
              ))}
            </Select>
          </Field>
          <div className="flex min-w-0 flex-col">
            <span className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
              {t('Rủi ro / lệnh')}
            </span>
            <div className="flex h-9 w-full items-center bg-input/50 px-3 text-sm num mt-1.5 justify-end">
              {rung.risk}% {t('vốn')}
            </div>
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
              {t('Giá vào')}
            </span>
            <div className="flex h-9 w-full items-center bg-input/50 px-3 text-sm num mt-1.5 justify-end">
              {fmtP(row?.price)}
            </div>
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
              {t('Dừng lỗ')}
            </span>
            <div className="flex h-9 w-full items-center bg-input/50 px-3 text-sm num mt-1.5 justify-end c-coral">
              {fmtP(stop)}
            </div>
          </div>
        </div>
        {size && (
          <dl className="bd mt-4 divide-y" style={{ borderColor: 'var(--line)' }}>
            {(
              [
                ['Số tiền chấp nhận mất', fmtInt(size.risk) + ' ₫'],
                ['Khối lượng (lô 100)', fmtInt(size.shares) + t(' cp')],
                ['Giá trị vị thế', fmtInt(size.value) + ' ₫'],
                ['% tổng vốn', size.pct.toFixed(1) + '%'],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between px-3 py-2.5 text-[13px]">
                <dt className="c-muted">{t(k)}</dt>
                <dd className="num">{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {size && size.pct > 25 && (
          <p className="mt-3 flex gap-2 text-[12px]">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 c-gold" aria-hidden />
            <span className="c-muted">
              {t('Vị thế vượt 25% vốn vì dừng lỗ rất gần. Cân nhắc giới hạn ở 12–15% vốn.')}
            </span>
          </p>
        )}
        <Disclaimer className="mt-3" />
      </Panel>
    </div>
  )
}
