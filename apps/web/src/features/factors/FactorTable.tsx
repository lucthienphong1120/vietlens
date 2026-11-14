/**
 * Factor library table (sortable by |RankICIR| at a horizon) with the IC panel of the
 * clicked factor: 60-session rolling RankIC and the mean RankIC per half-year (decay).
 * Data: getFactorLab (initial) and getFactorIc (on click), both through the Gateway.
 */
import { useEffect, useRef, useState } from 'react'
import { MultiLineChart } from '../../components/charts/MultiLineChart'
import { EmptyState, ErrorState, Panel, Pill, Segmented } from '../../components/ui'
import { toneColor } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { dropNulls, sortFactors, type FactorRow, type IcView } from '../../lib/market/factor-view'
import { getFactorIc } from '../../lib/market/factors'
import { isLocked, type LockedBlock, type Meta } from '../../lib/market/types'
import { AsOf, Block, num, statusLabel } from './parts'

type Horizon = 5 | 10 | 20
type Part<T> = { data: T | LockedBlock; meta: Meta }
export type IcPart = Part<IcView & { name: string; horizon: number }>

const HORIZONS: Horizon[] = [5, 10, 20]
const pctOf = (v: number | null | undefined) => (v == null ? '—' : (v * 100).toFixed(1) + '%')

function IcPanel({
  ic,
  expression,
}: {
  ic: IcView & { name: string; horizon: number }
  expression?: string
}) {
  const t = useT()
  if (!ic.name || !ic.labels.length)
    return <EmptyState title={t('Chưa có chuỗi IC')} desc={t('Chọn một nhân tố trong bảng.')} />
  const line = dropNulls(ic.labels, ic.rolling)
  const last = line.values[line.values.length - 1]
  const mx = Math.max(...ic.halves.map((h) => Math.abs(h.v)), 1e-9)
  const first = ic.halves[0]
  const end = ic.halves[ic.halves.length - 1]
  const summary = t(
    '{name} ({h} phiên): RankIC trung bình 60 phiên gần nhất {last}; theo nửa năm từ {a} ở {fa} đến {b} ở {fb}.',
  )
    .replace('{name}', ic.name)
    .replace('{h}', String(ic.horizon))
    .replace('{last}', num(last, 3))
    .replace('{a}', num(first?.v, 3))
    .replace('{fa}', first?.label ?? '—')
    .replace('{b}', num(end?.v, 3))
    .replace('{fb}', end?.label ?? '—')
  return (
    <div className="space-y-4">
      <MultiLineChart
        labels={line.labels}
        series={[
          { key: 'ic', label: t('RankIC 60 phiên'), color: 'var(--s1)', values: line.values },
        ]}
        height={220}
        baseline={0}
        fmt={(v) => num(v, 2)}
        endLabels={false}
        title={summary}
      />
      <p className="text-[13px] c-muted">{summary}</p>
      <div>
        <div className="eyebrow mb-2">{t('RankIC trung bình nửa năm')}</div>
        <div className="space-y-[7px]" aria-hidden>
          {ic.halves.map((h) => (
            <div key={h.label} className="grid grid-cols-[72px_1fr_64px] items-center gap-2">
              <span className="f-mono text-micro c-muted">{h.label}</span>
              <span className="relative h-[10px]">
                <span className="absolute top-0 bottom-0 left-1/2 w-px bg-border" />
                <span
                  className="absolute top-0 bottom-0"
                  style={{
                    left: h.v >= 0 ? '50%' : `${50 - (Math.abs(h.v) / mx) * 50}%`,
                    width: `${(Math.abs(h.v) / mx) * 50}%`,
                    background: toneColor(h.v),
                    opacity: 0.85,
                  }}
                />
              </span>
              <span className="num text-right text-[12px]" style={{ color: toneColor(h.v) }}>
                {num(h.v, 3)}
              </span>
            </div>
          ))}
        </div>
      </div>
      {expression && (
        <code className="f-mono block overflow-x-auto whitespace-pre-wrap break-all text-micro c-subtle">
          {expression}
        </code>
      )}
    </div>
  )
}

export function FactorTable({ factors, ic }: { factors: Part<FactorRow[]>; ic: IcPart }) {
  const t = useT()
  const [h, setH] = useState<Horizon>(5)
  const [filter, setFilter] = useState<'active' | 'all'>('active')
  const [cur, setCur] = useState<IcPart>(ic)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  const seq = useRef(0)

  // a retry or invalidate gives new loader data: take it, and drop any older response
  useEffect(() => {
    seq.current++
    setCur(ic)
    setErr(false)
    setBusy(false)
  }, [ic])

  const load = (name: string, horizon: Horizon) => {
    const id = ++seq.current
    setBusy(true)
    setErr(false)
    getFactorIc({ data: { name, horizon } })
      .then((r) => id === seq.current && setCur(r as IcPart))
      .catch(() => id === seq.current && setErr(true))
      .finally(() => id === seq.current && setBusy(false))
  }
  const selected = !isLocked(cur.data) && cur.data.name ? cur.data.name : ''

  return (
    <Panel
      className="col-span-12"
      eyebrow={t('Thư viện nhân tố')}
      title={t('Nhân tố và IC')}
      right={isLocked(factors.data) ? undefined : <AsOf asOf={factors.meta.asOf} />}
    >
      <Block
        part={factors}
        benefit={t('Bảng nhân tố với IC, RankICIR, tỷ lệ đúng hướng và độ phủ theo từng kỳ giữ.')}
        rows={3}
      >
        {(rows) => {
          const list = sortFactors(rows, h, filter)
          const expr = rows.find((f) => f.name === selected)?.expression
          return (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <div className="min-w-0">
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <Segmented
                    label={t('Kỳ giữ')}
                    value={h}
                    onChange={(x) => {
                      setH(x)
                      if (selected) load(selected, x)
                    }}
                    options={HORIZONS.map((x) => ({ v: x, l: `${x} ${t('phiên')}` }))}
                    size="sm"
                  />
                  <Segmented
                    label={t('Lọc nhân tố')}
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { v: 'active', l: t('Đang dùng') },
                      { v: 'all', l: t('Tất cả') },
                    ]}
                    size="sm"
                  />
                  <span className="f-mono text-micro c-subtle">
                    {list.length} {t('nhân tố')}
                  </span>
                </div>
                <div className="max-h-[520px] overflow-auto">
                  <table className="w-full min-w-[720px] text-[13px]">
                    <caption className="sr-only">{t('Thư viện nhân tố')}</caption>
                    <thead className="sticky top-0 bg-card">
                      <tr className="f-mono text-micro c-subtle">
                        <th scope="col" className="py-2 pr-3 text-left font-normal">
                          {t('Nhân tố')}
                        </th>
                        <th scope="col" className="px-2 py-2 text-left font-normal">
                          {t('Trạng thái')}
                        </th>
                        {['Hướng', 'IC', 'RankIC', 'RankICIR', 'Đúng hướng', 'Độ phủ', 'Đạt'].map(
                          (c) => (
                            <th key={c} scope="col" className="px-2 py-2 text-right font-normal">
                              {t(c)}
                            </th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((f) => {
                        const m = f.metrics.find((x) => x.horizon === h)
                        return (
                          <tr
                            key={f.name}
                            className={`cursor-pointer border-t border-border hover:bg-panel2 ${f.name === selected ? 'bg-panel2' : ''}`}
                            onClick={() => load(f.name, h)}
                          >
                            <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                              <button
                                type="button"
                                className="f-mono text-left hover:underline"
                                aria-pressed={f.name === selected}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  load(f.name, h)
                                }}
                              >
                                {f.name}
                              </button>
                            </th>
                            <td className="px-2 py-1.5">
                              <Pill
                                size="sm"
                                color={f.status === 'active' ? 'var(--lime)' : undefined}
                              >
                                {statusLabel(t, f.status)}
                              </Pill>
                            </td>
                            <td className="num px-2 py-1.5 text-right">
                              {m ? (m.direction > 0 ? '+' : '−') : '—'}
                            </td>
                            <td className="num px-2 py-1.5 text-right">{num(m?.ic, 3)}</td>
                            <td className="num px-2 py-1.5 text-right">{num(m?.rankIc, 3)}</td>
                            <td className="num px-2 py-1.5 text-right">{num(m?.rankIcir, 2)}</td>
                            <td className="num px-2 py-1.5 text-right">{pctOf(m?.hit)}</td>
                            <td className="num px-2 py-1.5 text-right">{pctOf(m?.coverage)}</td>
                            <td className="num px-2 py-1.5 text-right">
                              {m ? (m.accepted ? t('Có') : t('Không')) : '—'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="min-w-0" aria-busy={busy}>
                {err || cur.meta.freshness === 'down' ? (
                  <ErrorState text={t('Chưa tải được chuỗi IC')} />
                ) : isLocked(cur.data) ? null : (
                  <IcPanel ic={cur.data} expression={expr} />
                )}
              </div>
            </div>
          )
        }}
      </Block>
    </Panel>
  )
}
