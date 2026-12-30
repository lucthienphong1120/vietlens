/**
 * Bộ lọc (prototype §7.8.4 `ScreenerPage`): combine technical, fundamental, flow and
 * sector criteria; a funnel shows how much each criterion narrows the universe; screens
 * can be saved (per-tier limit) and flagged to notify on new matches.
 *
 * The criteria run on the Gateway over the whole scored universe (runScreener); the page
 * only holds the controls. Tier rules (server-side): Free sees VN30 matches, the rest is a
 * count behind Locked; saved screens per entitlements.yaml screener.saved (Free 0 / Pro 3 /
 * Max 30). Saved screens persist in the workspace (`screens`); the "notify on new matches"
 * flag is stored for the alert service to pick up.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { Lock, RotateCcw, Save, Trash2 } from 'lucide-react'
import { TIERS } from '../../lib/domain'
import { cx, fmtInt, fmtP } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import { message, useApp } from '../../lib/AppProvider'
import type { SavedScreen, Workspace } from '../../lib/workspace'
import { runScreener } from '../../lib/market/api'
import { viewClosedAt } from '../stocks/stock-view'
import type { ScreenResult, View } from '../../lib/market/types'
import { TickerLogo } from '../../components/TickerLogo'
import {
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Freshness,
  Locked,
  ErrorMessage,
  PageTitle,
  Panel,
  Pct,
  Pill,
  Switch,
  VerdictPill,
  Input,
} from '../../components/ui'
import {
  CRIT_MAP,
  SCR_CRIT,
  SCR_LIMIT,
  SCR_PRESETS,
  critPayload,
  presetCrit,
  type CritMap,
  type CritOn,
} from './criteria'
import { BacktestPanel } from './BacktestPanel'

const GROUPS = [...new Set(SCR_CRIT.map((c) => c.g))]

/** Route loader: the first preset, screened on the server. */
export const DEFAULT_CRITERIA = critPayload(presetCrit(SCR_PRESETS[0].on))
export const loadScreener = () => runScreener({ data: { criteria: DEFAULT_CRITERIA } })

/** Re-runs the screen on the server 250 ms after the criteria settle; keeps the last result meanwhile. */
function useScreen(initial: View<ScreenResult>, criteria: CritOn) {
  const [res, setRes] = useState(initial)
  const [pending, setPending] = useState(false)
  const key = JSON.stringify(criteria)
  const first = useRef(key)
  useEffect(() => {
    if (key === first.current) {
      setRes(initial)
      return
    }
    let live = true
    setPending(true)
    const h = setTimeout(() => {
      runScreener({ data: { criteria: JSON.parse(key) as CritOn } })
        .then((r) => live && setRes(r))
        .catch(
          () => live && setRes({ ...initial, meta: { ...initial.meta, missing: ['screener'] } }),
        )
        .finally(() => live && setPending(false))
    }, 250)
    return () => {
      live = false
      clearTimeout(h)
    }
  }, [key, initial])
  return { res, pending }
}

/** Current match count of a saved screen (same server rules as the live funnel). */
function SavedCount({ criteria }: { criteria: CritOn }) {
  const t = useT()
  // undefined = loading, null = could not run (gateway down)
  const [n, setN] = useState<number | null | undefined>(undefined)
  const key = JSON.stringify(criteria)
  useEffect(() => {
    let live = true
    runScreener({ data: { criteria: JSON.parse(key) as CritOn } })
      .then((r) => live && setN(r.meta.missing.length ? null : r.data.total))
      .catch(() => live && setN(null))
    return () => {
      live = false
    }
  }, [key])
  return (
    <Pill size="sm" color="var(--lime)">
      {n === undefined ? '…' : n === null ? '—' : t('{n} mã khớp').replace('{n}', String(n))}
    </Pill>
  )
}

export function ScreenerPage({ data }: { data: View<ScreenResult> }) {
  const t = useT()
  const { tier, upgrade } = useHm()
  const navigate = useNavigate()
  const router = useRouter()
  const [crit, setCrit] = useState<CritMap>(() => presetCrit(SCR_PRESETS[0].on))
  const [preset, setPreset] = useState<string | null>('brk')
  const app = useApp()
  const saved = app.data.screens
  const [error, setError] = useState('')
  const setSaved = async (update: (xs: SavedScreen[]) => SavedScreen[], ok?: string) => {
    try {
      await app.save((w: Workspace) => ({ ...w, screens: update(w.screens) }))
      setError('')
      if (ok) app.notify(ok)
      return true
    } catch (e) {
      setError(message(e))
      return false
    }
  }
  const [dlg, setDlg] = useState(false)
  const [name, setName] = useState('')

  const set = (k: string, patch: Partial<CritMap[string]>) => {
    setPreset(null)
    setCrit((c) => ({ ...c, [k]: { ...c[k], ...patch } }))
  }
  const active = useMemo(() => SCR_CRIT.filter((c) => crit[c.k].on), [crit])
  const payload = useMemo(() => critPayload(crit), [crit])
  const { res, pending } = useScreen(data, payload)
  const failed = res.meta.missing.length > 0
  const universe = res.data.universe
  const funnel = res.data.funnel
  const matched = res.data.total
  // Server-shaped: Free gets VN30 rows and only a count of the rest.
  const visible = res.data.items
  const lockedN = res.data.lockedRest
  const limit = SCR_LIMIT[tier]
  const full = saved.length >= limit
  const nextTier = tier === 'free' ? 'pro' : 'max'
  const cols = 4 + active.length

  const applyOn = (on: CritOn, id: string | null) => {
    setPreset(id)
    setCrit(presetCrit(on))
  }
  const doSave = async () => {
    const criteria: CritOn = Object.fromEntries(
      active.map((c) => [c.k, c.def != null ? crit[c.k].v : 1]),
    )
    const screen: SavedScreen = {
      id: 's' + Date.now(),
      name: name.trim() || t('Bộ lọc mới'),
      criteria,
      notify: true,
      createdAt: new Date().toISOString(),
    }
    if (
      await setSaved(
        (x) => [screen, ...x],
        t('Đã lưu bộ lọc “{name}”.').replace('{name}', screen.name),
      )
    ) {
      setDlg(false)
      setName('')
    }
  }
  const open = (symbol: string) =>
    void navigate({ to: '/dashboard/stocks/$symbol', params: { symbol: symbol.toLowerCase() } })

  return (
    <>
      <PageTitle
        eyebrow="Bộ lọc"
        title={t('Bộ lọc của riêng bạn.')}
        desc={t(
          'Kết hợp tiêu chí kỹ thuật, cơ bản, dòng tiền và ngành. Lưu lại để VietLens báo khi có mã mới khớp.',
        )}
        right={
          <button
            type="button"
            className={cn(buttonVariants())}
            disabled={!active.length}
            onClick={() => setDlg(true)}
          >
            <Save size={13} aria-hidden /> {t('Lưu bộ lọc')}
          </button>
        }
      />

      <div
        className="scroll-thin mb-3 flex gap-2 overflow-x-auto pb-1"
        role="group"
        aria-label={t('Bộ lọc mẫu')}
      >
        {SCR_PRESETS.map((p) => (
          <button
            type="button"
            key={p.id}
            aria-pressed={preset === p.id}
            onClick={() => applyOn(p.on, p.id)}
            className={cx(
              'bd hv-border min-w-[200px] px-3 py-2.5 text-left transition-colors',
              preset === p.id && 'hm-glow',
            )}
          >
            <div className="text-[13px]">{t(p.l)}</div>
            <div className="f-mono mt-0.5 text-micro c-subtle">{t(p.d)}</div>
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-3">
          <ErrorMessage message={error} />
        </div>
      )}
      <div className="grid grid-cols-12 gap-3">
        <Panel
          className="col-span-12 lg:col-span-4"
          eyebrow={t('01 / TIÊU CHÍ')}
          title={t('{n} tiêu chí đang bật').replace('{n}', String(active.length))}
          right={
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              onClick={() => applyOn({}, null)}
            >
              <RotateCcw size={12} aria-hidden /> {t('Xoá hết')}
            </button>
          }
          noPad
        >
          {GROUPS.map((g) => (
            <fieldset key={g} className="bd-t px-4 py-3 first:border-0 md:px-5">
              <legend className="f-mono pt-3 text-micro uppercase tracking-[0.12em] c-subtle">
                {t(g)}
              </legend>
              <div className="mt-2 space-y-2.5">
                {SCR_CRIT.filter((c) => c.g === g).map((c) => {
                  const st = crit[c.k]
                  return (
                    <div key={c.k} className={cx(!st.on && 'opacity-70')}>
                      <div className="flex items-center gap-2.5">
                        <Switch on={st.on} onChange={(v) => set(c.k, { on: v })} label={t(c.l)} />
                        <span className="flex-1 text-[13px]">{t(c.l)}</span>
                        {res.data.locked.includes(c.k) && (
                          <button
                            type="button"
                            className="f-mono inline-flex items-center gap-1 text-micro c-gold"
                            title={t('Dòng tiền khối ngoại theo ngành thuộc gói Max')}
                            onClick={() => upgrade('max')}
                          >
                            <Lock size={10} aria-hidden /> Max
                          </button>
                        )}
                        {c.def != null && (
                          <span
                            className="num text-[12px]"
                            style={{ color: st.on ? 'var(--foreground)' : 'var(--subtle)' }}
                          >
                            {st.v}
                            {c.unit ?? ''}
                          </span>
                        )}
                      </div>
                      {c.def != null && st.on && (
                        <input
                          type="range"
                          className="mt-1.5"
                          min={c.min}
                          max={c.max}
                          step={c.step}
                          value={st.v}
                          onChange={(e) => set(c.k, { v: +e.target.value })}
                          aria-label={t(c.l)}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </fieldset>
          ))}
        </Panel>

        <div className="col-span-12 grid content-start gap-3 lg:col-span-8">
          <Panel
            eyebrow={t('02 / PHỄU LỌC')}
            title={t('{n} mã khớp').replace('{n}', String(matched))}
            right={
              <Freshness
                small
                state={viewClosedAt(res.meta) ? res.meta.freshness : undefined}
                closedAt={viewClosedAt(res.meta)}
              />
            }
          >
            {failed ? (
              <ErrorState
                text={t('Chưa chạy được bộ lọc')}
                onRetry={() => void router.invalidate()}
              />
            ) : active.length ? (
              <ol className="space-y-1.5" aria-busy={pending}>
                <li className="grid grid-cols-[minmax(0,200px)_1fr_40px] items-center gap-3 text-[12px]">
                  <span className="c-muted">{t('Toàn bộ mã đang phân tích')}</span>
                  <span className="h-3" style={{ background: 'rgba(var(--hl),.14)' }} />
                  <span className="num text-right">{universe}</span>
                </li>
                {funnel.map(({ k, n }) => {
                  const c = CRIT_MAP[k]
                  if (!c || !crit[k]) return null
                  return (
                    <li
                      key={k}
                      className="grid grid-cols-[minmax(0,200px)_1fr_40px] items-center gap-3 text-[12px]"
                    >
                      <span className="truncate c-muted" title={t(c.l)}>
                        {t(c.l)}
                        {c.def != null ? ` ${crit[k].v}${c.unit ?? ''}` : ''}
                      </span>
                      <span className="relative h-3" style={{ background: 'rgba(var(--hl),.05)' }}>
                        <span
                          className="absolute inset-y-0 left-0"
                          style={{
                            width: `${(n / Math.max(1, universe)) * 100}%`,
                            background: n ? 'var(--lime)' : 'var(--coral)',
                            opacity: n ? 0.75 : 1,
                            minWidth: 2,
                          }}
                        />
                      </span>
                      <span className="num text-right">{n}</span>
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="text-[13px] c-muted">
                {t('Bật ít nhất một tiêu chí ở cột bên trái, hoặc chọn một bộ lọc mẫu phía trên.')}
              </p>
            )}
          </Panel>

          <BacktestPanel criteria={payload} />

          <Panel eyebrow={t('03 / KẾT QUẢ')} title={t('Xếp theo điểm hội tụ')} noPad>
            <div className="scroll-thin overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t('Mã')}</th>
                    <th className="r">{t('Giá')}</th>
                    <th className="r">+/−</th>
                    {active.map((c) => (
                      <th key={c.k} className="r" title={t(c.l)}>
                        {t(c.col)}
                      </th>
                    ))}
                    <th>{t('Kết luận')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((s) => (
                    <tr
                      key={s.symbol}
                      className="row-h cursor-pointer"
                      tabIndex={0}
                      onClick={() => open(s.symbol)}
                      onKeyDown={(e) => e.key === 'Enter' && open(s.symbol)}
                      aria-label={`${s.symbol}, ${s.name}`}
                    >
                      <td>
                        <span className="f-mono text-[13px]">{s.symbol}</span>{' '}
                        <TickerLogo symbol={s.symbol} />
                        <span className="ml-1 text-micro c-subtle">{t(s.sector)}</span>
                      </td>
                      <td className="r num">{fmtP(s.price)}</td>
                      <td className="r">
                        <Pct v={s.change} />
                      </td>
                      {active.map((c) => (
                        <td key={c.k} className="r num text-[12px] c-muted">
                          {t(c.show(s)).replace(/ tỷ$/, t(' tỷ'))}
                        </td>
                      ))}
                      <td>
                        <VerdictPill v={s.verdict} size="sm" />
                      </td>
                    </tr>
                  ))}
                  {!failed && !matched && active.length > 0 && (
                    <tr>
                      <td colSpan={cols}>
                        <EmptyState
                          title={t('Chưa có mã nào khớp')}
                          desc={t(
                            'Tiêu chí đang quá chặt. Xem phễu lọc phía trên để biết tiêu chí nào loại nhiều mã nhất.',
                          )}
                        />
                      </td>
                    </tr>
                  )}
                  {lockedN > 0 && (
                    <tr>
                      <td colSpan={cols} className="!p-3">
                        <Locked
                          plan="pro"
                          rows={1}
                          cols={4}
                          className="whitespace-normal"
                          benefit={t(
                            'Còn {n} mã ngoài VN30 khớp bộ lọc. Gói Pro lọc trên toàn bộ {total} mã đang phân tích.',
                          )
                            .replace('{n}', String(lockedN))
                            .replace('{total}', fmtInt(universe))}
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel eyebrow={t('04 / BỘ LỌC ĐÃ LƯU')} title={`${saved.length} / ${limit}`} noPad>
            <ul>
              {saved.map((x) => (
                <li
                  key={x.id}
                  className="bd-t flex items-center gap-3 px-4 py-3 first:border-0 md:px-5"
                >
                  <button
                    type="button"
                    className="group min-w-0 flex-1 text-left"
                    onClick={() => applyOn(x.criteria, null)}
                  >
                    <div className="text-[14px] ghv-lime">{t(x.name)}</div>
                    <div className="f-mono truncate text-micro c-subtle">
                      {Object.keys(x.criteria)
                        .map((k) => CRIT_MAP[k]?.l)
                        .filter((l): l is string => Boolean(l))
                        .map((l) => t(l))
                        .join(' · ')}
                    </div>
                  </button>
                  <SavedCount criteria={x.criteria} />
                  <span className="hidden text-[12px] c-muted sm:inline">
                    {t('Báo khi có mã mới')}
                  </span>
                  <Switch
                    on={x.notify}
                    onChange={(v) =>
                      void setSaved((xs) =>
                        xs.map((y) => (y.id === x.id ? { ...y, notify: v } : y)),
                      )
                    }
                    label={`${t('Báo khi có mã mới khớp')} ${x.name}`}
                  />
                  <button
                    type="button"
                    className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
                    aria-label={`${t('Xoá')} ${x.name}`}
                    onClick={() =>
                      void setSaved(
                        (xs) => xs.filter((y) => y.id !== x.id),
                        t('Đã xoá “{name}”.').replace('{name}', x.name),
                      )
                    }
                  >
                    <Trash2 size={13} aria-hidden />
                  </button>
                </li>
              ))}
              {!saved.length && (
                <li className="px-5 py-6 text-[13px] c-muted">{t('Chưa lưu bộ lọc nào.')}</li>
              )}
            </ul>
          </Panel>
        </div>
      </div>

      <Dialog
        open={dlg}
        onClose={() => setDlg(false)}
        eyebrow={t('BỘ LỌC')}
        title={
          full
            ? t('Đã đủ {n} bộ lọc của gói {plan}')
                .replace('{n}', String(limit))
                .replace('{plan}', TIERS[tier].name)
            : t('Lưu bộ lọc')
        }
        footer={
          full ? (
            <>
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost' }))}
                onClick={() => setDlg(false)}
              >
                {t('Đóng')}
              </button>
              {tier !== 'max' && (
                <button
                  type="button"
                  className={cn(buttonVariants())}
                  onClick={() => {
                    upgrade(nextTier)
                    setDlg(false)
                  }}
                >
                  {t('Nâng cấp')} {TIERS[nextTier].name}
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost' }))}
                onClick={() => setDlg(false)}
              >
                {t('Huỷ')}
              </button>
              <button type="button" className={cn(buttonVariants())} onClick={() => void doSave()}>
                {t('Lưu')}
              </button>
            </>
          )
        }
      >
        {full ? (
          <p className="text-[14px] c-muted">
            {t('Xoá bớt một bộ lọc cũ')}
            {tier !== 'max' &&
              t(', hoặc nâng cấp để lưu tới {n} bộ lọc và nhận cảnh báo qua {channels}')
                .replace('{n}', String(SCR_LIMIT[nextTier]))
                .replace(
                  '{channels}',
                  TIERS[nextTier].channels
                    .slice(1)
                    .map((c) => t(c))
                    .join(', '),
                )}
            .
          </p>
        ) : (
          <div className="space-y-3">
            <Field label={t('Tên bộ lọc')}>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('Ví dụ: Breakout ngành mạnh')}
                maxLength={60}
                onKeyDown={(e) => e.key === 'Enter' && void doSave()}
              />
            </Field>
            <p className="text-[13px] c-muted">
              {active.length} {t('tiêu chí · hiện có')} <span className="num c-fg">{matched}</span>{' '}
              {t('mã khớp. VietLens quét lại')}{' '}
              {tier === 'max'
                ? t('mỗi 60 giây')
                : tier === 'pro'
                  ? t('mỗi 15 phút')
                  : t('cuối mỗi ngày')}{' '}
              {t('và báo qua')} {TIERS[tier].channels.map((c) => t(c)).join(', ')}.
            </p>
          </div>
        )}
      </Dialog>
    </>
  )
}
