/**
 * Cảnh báo (prototype §7.8.8 `AlertsPage`): quota per tier, alert rules with on/off,
 * delivery channels (gated by tier) and the delivery log.
 *
 * Rules and deliveries live in app.alert_rules / app.alert_deliveries (server fns in
 * ./api). Quota counts *enabled* rules against TIERS[tier].alerts; the server enforces the
 * same limit and channel whitelist and its Vietnamese messages are shown as-is. MVP sends
 * Email and in-app only; other channels are recorded as "skipped".
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useMemo, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { Lock, Plus, Trash2 } from 'lucide-react'
import { ALL_CHANNELS, TIERS, tierAtLeast, type Tier } from '../../lib/domain'
import { cx, mix } from '../../lib/format'
import { message, useApp } from '../../lib/AppProvider'
import { useHm } from '../../lib/hm-state'
import { useT } from '../../lib/i18n'
import {
  Dialog,
  EmptyState,
  ErrorMessage,
  Field,
  PageTitle,
  Panel,
  Pill,
  Switch,
  Input,
  Select,
} from '../../components/ui'
import { searchSymbols } from '../workspace/api'
import { createAlert, deleteAlert, getAlertsPage, updateAlert } from './api'
import {
  ALERT_KINDS,
  CH_DELIVERED,
  CH_TIER,
  NO_VALUE,
  WATCHLIST,
  channelLabel,
  type AlertKind,
  type AlertRuleInput,
  type AlertRuleView,
  type Channel,
  type DeliveryView,
} from './meta'
import { ChannelIcon } from './ChannelIcon'

type PageData = Awaited<ReturnType<typeof getAlertsPage>>

interface Draft {
  kind: AlertKind
  t: string
  v: string
  ch: Channel[]
  once: boolean
}

const defaultValue = (kind: AlertKind) => (kind === 'vol' ? '1.5' : kind === 'score' ? '80' : '')

/** dd/mm HH:mm in Asia/Ho_Chi_Minh. */
function fmtTs(iso: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  )
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`
}

const STATUS: Record<DeliveryView['status'], { l: string; c: string }> = {
  sent: { l: 'Đã gửi', c: 'var(--lime)' },
  queued: { l: 'Chờ gửi', c: 'var(--gold)' },
  failed: { l: 'Lỗi', c: 'var(--coral)' },
  skipped: { l: 'Bỏ qua', c: 'var(--subtle)' },
}

/** `id` comes from the wrapping Field, so the label names the input. */
function SymbolPicker({
  id,
  value,
  onChange,
}: {
  id?: string
  value: string
  onChange: (s: string) => void
}) {
  const [hits, setHits] = useState<{ symbol: string; name: string }[]>([])
  useEffect(() => {
    const q = value.trim()
    if (!q) return setHits([])
    let live = true
    const id = setTimeout(() => {
      searchSymbols({ data: { q, limit: 6 } })
        .then((r) => live && setHits(r))
        .catch(() => live && setHits([]))
    }, 250)
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [value])
  const exact = hits.length === 1 && hits[0].symbol === value.trim().toUpperCase()
  return (
    <div>
      <Input
        id={id}

        value={value}
        maxLength={10}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value.toUpperCase())}
      />
      {!exact && hits.length > 0 && (
        <ul className="bd mt-1">
          {hits.map((h) => (
            <li key={h.symbol}>
              <button
                type="button"
                className="row-h flex w-full gap-2 px-2.5 py-1.5 text-left text-[13px]"
                onClick={() => onChange(h.symbol)}
              >
                <span className="f-mono">{h.symbol}</span>
                <span className="truncate c-muted">{h.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function NewAlertDialog({
  open,
  onClose,
  onSave,
  sectors,
}: {
  open: boolean
  onClose: () => void
  onSave: (d: Draft) => Promise<void>
  sectors: PageData['sectors']
}) {
  const { tier, watch } = useHm()
  const t = useT()
  const initial = (): Draft => ({ kind: 'above', t: '', v: '', ch: ['Email'], once: true })
  const [f, setF] = useState<Draft>(initial)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (open) {
      setF(initial())
      setErr('')
    }
  }, [open]) // reset only when the dialog opens
  const k = ALERT_KINDS[f.kind]
  const allowed = TIERS[tier].channels
  const setKind = (kind: AlertKind) =>
    setF((x) => ({
      ...x,
      kind,
      t:
        ALERT_KINDS[kind].target === 'sector'
          ? (sectors[0]?.id ?? '')
          : k.target === 'sector' || x.t === WATCHLIST
            ? ''
            : x.t,
      v: defaultValue(kind),
      // A change of conclusion is worth every occurrence; levels default to the first one.
      once: kind !== 'verdict',
    }))
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={t('CẢNH BÁO MỚI')}
      title={t('Báo cho tôi khi…')}
      width={500}
      footer={
        <>
          <button
            type="button"
            className={cn(buttonVariants({ variant: 'ghost' }))}
            onClick={onClose}
          >
            {t('Huỷ')}
          </button>
          <button
            type="button"
            className={cn(buttonVariants())}
            disabled={!f.ch.length || !f.t}
            onClick={() => onSave(f).catch((e) => setErr(message(e)))}
          >
            {t('Lưu cảnh báo')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <ErrorMessage message={err} />
        <Field label={t('Loại tín hiệu')}>
          <Select value={f.kind} onChange={(e) => setKind(e.target.value as AlertKind)}>
            {(Object.keys(ALERT_KINDS) as AlertKind[]).map((v) => (
              <option key={v} value={v}>
                {t(ALERT_KINDS[v].l)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={k.target === 'sector' ? t('Ngành') : t('Mã')}>
            {k.target === 'sector' ? (
              <Select value={f.t} onChange={(e) => setF((x) => ({ ...x, t: e.target.value }))}>
                {sectors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {t(s.name)}
                  </option>
                ))}
              </Select>
            ) : f.t === WATCHLIST ? (
              <Input className="text-[13px]" value={t('Cả watchlist')} readOnly />
            ) : (
              <SymbolPicker value={f.t} onChange={(s) => setF((x) => ({ ...x, t: s }))} />
            )}
          </Field>
          <Field label={`${t('Ngưỡng')} ${t(k.unit)}`.trim()}>
            {f.kind === 'phase' ? (
              <Input className="text-[13px]" value={t('Mọi lần đổi pha')} readOnly />
            ) : f.kind === 'news' ? (
              <Input className="text-[13px]" value={t('Mọi tin mức Cao')} readOnly />
            ) : f.kind === 'verdict' ? (
              <Input className="text-[13px]" value={t('Mọi lần đổi')} readOnly />
            ) : (
              <Input
                className="num text-right"
                value={f.v}
                onChange={(e) => setF((x) => ({ ...x, v: e.target.value }))}
                inputMode="decimal"
              />
            )}
          </Field>
        </div>
        {f.kind === 'verdict' && (
          <label className="flex cursor-pointer items-start gap-2 text-[13px]">
            <input
              type="checkbox"
              className="mt-1"
              disabled={!watch.length}
              checked={f.t === WATCHLIST}
              onChange={(e) => setF((x) => ({ ...x, t: e.target.checked ? WATCHLIST : '' }))}
            />
            <span>
              {t('Cả watchlist ({n} mã)').replace('{n}', String(watch.length))}
              <span className="block text-[12px] c-muted">
                {watch.length
                  ? t(
                      'Mỗi phiên tối đa một tin từ 19:30, gộp mọi mã đổi kết luận. Mã thêm vào sau cũng được tính.',
                    )
                  : t('Watchlist đang trống. Thêm mã vào watchlist trước.')}
              </span>
            </span>
          </label>
        )}
        <fieldset>
          <legend className="f-mono mb-2 text-micro uppercase tracking-[0.12em] c-subtle">
            {t('Kênh nhận')}
          </legend>
          <div className="grid grid-cols-3 gap-2">
            {ALL_CHANNELS.map((c) => {
              const ok = allowed.includes(c)
              const on = f.ch.includes(c as Channel)
              return (
                <label
                  key={c}
                  className={cx(
                    'bd flex h-9 items-center gap-2 px-2.5 text-[13px]',
                    ok ? 'cursor-pointer' : 'opacity-50',
                  )}
                  title={ok ? undefined : `${t('Gói')} ${TIERS[CH_TIER[c as Channel]].name}`}
                  style={on ? { borderColor: 'rgba(var(--lime-rgb),.4)' } : undefined}
                >
                  <input
                    type="checkbox"
                    disabled={!ok}
                    checked={on}
                    onChange={() =>
                      setF((x) => ({
                        ...x,
                        ch: on ? x.ch.filter((y) => y !== c) : [...x.ch, c as Channel],
                      }))
                    }
                  />
                  {c}
                  {!ok && <Lock size={10} className="ml-auto" aria-label={t('Bị khóa')} />}
                </label>
              )
            })}
          </div>
          {f.ch.some((c) => !CH_DELIVERED.has(c)) && (
            <p className="mt-2 text-[12px] c-muted">
              {t("Zalo/Push/Webhook: chưa gửi trong MVP (ghi nhận 'bỏ qua').")}
            </p>
          )}
        </fieldset>
        <label className="flex cursor-pointer items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={f.once}
            onChange={(e) => setF((x) => ({ ...x, once: e.target.checked }))}
          />
          {t('Chỉ báo lần đầu, sau đó tự tạm dừng')}
        </label>
      </div>
    </Dialog>
  )
}

export function AlertsPage({ data }: { data: PageData }) {
  const { tier, upgrade } = useHm()
  const app = useApp()
  const router = useRouter()
  const t = useT()
  const [dlg, setDlg] = useState(false)
  const [error, setError] = useState('')
  const { rules, deliveries, notify, sectors, quotes } = data
  const sectorName = useMemo(() => new Map(sectors.map((s) => [s.id, s.name])), [sectors])
  const price = useMemo(() => new Map(quotes.map((q) => [q.symbol, q.price])), [quotes])
  const limit = TIERS[tier].alerts
  const used = rules.filter((a) => a.enabled).length
  const full = used >= limit
  const nextTier: Tier = tier === 'free' ? 'pro' : 'max'
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn()
      setError('')
      if (ok) app.notify(ok)
      await router.invalidate()
    } catch (e) {
      setError(message(e))
    }
  }
  if (!data.signedIn || !notify)
    return (
      <>
        <PageTitle eyebrow="Cảnh báo" title={t('Để tín hiệu tìm bạn.')} />
        <EmptyState
          title={t('Đăng nhập để tạo cảnh báo')}
          action={
            <Link to="/sign-in" className={cn(buttonVariants())}>
              {t('Đăng nhập')}
            </Link>
          }
        />
      </>
    )
  const label = (a: AlertRuleView) =>
    a.target === WATCHLIST
      ? t('Cả watchlist')
      : ALERT_KINDS[a.kind].target === 'sector'
        ? t(sectorName.get(a.target) ?? a.target)
        : a.target
  const cond = (a: AlertRuleView) => {
    const k = ALERT_KINDS[a.kind]
    if (NO_VALUE.has(a.kind)) return t(k.l)
    return `${t(k.l)} ${a.value ?? '—'}${t(k.unit)}`
  }
  const save = async (f: Draft) => {
    const input: AlertRuleInput = {
      kind: f.kind,
      target: f.t.trim(),
      value: NO_VALUE.has(f.kind) ? null : Number(f.v.replace(',', '.')),
      note: '',
      channels: f.ch,
      once: f.once,
    }
    await createAlert({ data: input })
    app.notify(t('Đã lưu cảnh báo.'))
    setDlg(false)
    await router.invalidate()
  }
  const toggle = (a: AlertRuleView, enabled: boolean) => {
    if (enabled && full) return
    void run(() => updateAlert({ data: { id: a.id, patch: { enabled } } }))
  }
  const linked = new Set(notify.linked.map((l) => l.channel))
  return (
    <>
      <PageTitle
        eyebrow="Cảnh báo"
        title={t('Để tín hiệu tìm bạn.')}
        desc={t(
          'Cảnh báo giá, khối lượng, điểm hội tụ, đổi kết luận, chuyển pha ngành và tin tác động cao, gửi qua kênh bạn chọn. Đặt một lần, VietLens báo khi điều kiện xảy ra.',
        )}
        right={
          <button type="button" className={cn(buttonVariants())} onClick={() => setDlg(true)}>
            <Plus size={13} aria-hidden /> {t('Tạo cảnh báo')}
          </button>
        }
      />
      {error && (
        <div className="mb-3">
          <ErrorMessage message={error} />
        </div>
      )}
      <div className="grid grid-cols-12 gap-3">
        <div className="hm-panel col-span-12 flex flex-wrap items-center gap-x-6 gap-y-3 p-4 md:p-5">
          <div>
            <div className="eyebrow">{t('ĐANG DÙNG')}</div>
            <div className="num mt-2 text-[28px] leading-none">
              {used}
              <span className="text-[16px] c-subtle"> / {limit}</span>
            </div>
          </div>
          <div className="min-w-[200px] flex-1">
            <div
              className="h-2"
              style={{ background: 'rgba(var(--hl),.08)' }}
              role="meter"
              aria-valuenow={used}
              aria-valuemin={0}
              aria-valuemax={limit}
              aria-label={t('Số cảnh báo đang bật')}
            >
              <div
                className="h-full"
                style={{
                  width: `${Math.min(100, (used / limit) * 100)}%`,
                  background: full ? 'var(--gold)' : 'var(--lime)',
                }}
              />
            </div>
            <div className="f-mono mt-1.5 text-micro c-subtle">
              {limit} {t('cảnh báo')} · {TIERS[tier].channels.join(', ')}
            </div>
          </div>
          {tier !== 'max' && (
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline' }))}
              onClick={() => upgrade(nextTier)}
            >
              {tier === 'free' ? t('Pro: 30 cảnh báo + Telegram') : t('Max: 200 cảnh báo + Zalo')}
            </button>
          )}
        </div>

        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow={t('01 / CẢNH BÁO CỦA BẠN')}
          title={`${rules.length} ${t('điều kiện')}`}
          noPad
        >
          {full && tier !== 'max' && (
            <div
              className="bd-b flex items-center gap-2 px-4 py-2.5 text-[13px] md:px-5"
              style={{ background: mix('var(--gold)', 7) }}
            >
              <Lock size={13} className="c-gold" aria-hidden />{' '}
              {t(
                'Đã dùng hết {n} cảnh báo của gói {p}. Tắt bớt một cảnh báo hoặc nâng cấp để bật thêm.',
              )
                .replace('{n}', String(limit))
                .replace('{p}', TIERS[tier].name)}
            </div>
          )}
          <div className="scroll-thin overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Bật')}</th>
                  <th>{t('Đối tượng')}</th>
                  <th>{t('Điều kiện')}</th>
                  <th className="r">{t('Giá hiện tại')}</th>
                  <th>{t('Kênh')}</th>
                  <th>{t('Lần gần nhất')}</th>
                  <th className="r">{t('Đã báo')}</th>
                  <th className="r">
                    <span className="sr-only">{t('Xoá')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rules.map((a) => (
                  <tr key={a.id} className={cx('row-h', !a.enabled && 'opacity-60')}>
                    <td>
                      <Switch
                        on={a.enabled}
                        disabled={!a.enabled && full}
                        onChange={(v) => toggle(a, v)}
                        label={`${t('Bật cảnh báo')} ${label(a)}`}
                      />
                    </td>
                    <td>
                      {a.target === WATCHLIST ? (
                        <Link to="/dashboard/watchlist" className="hv-lime text-[13px]">
                          {label(a)}
                        </Link>
                      ) : ALERT_KINDS[a.kind].target === 'stock' ? (
                        <Link
                          to="/dashboard/stocks/$symbol"
                          params={{ symbol: a.target.toLowerCase() }}
                          className="f-mono hv-lime text-[13px]"
                        >
                          {a.target}
                        </Link>
                      ) : (
                        <span className="text-[13px]">{label(a)}</span>
                      )}
                    </td>
                    <td className="text-[13px]">{cond(a)}</td>
                    <td className="r num text-[13px] c-muted">
                      {ALERT_KINDS[a.kind].target === 'stock' ? (price.get(a.target) ?? '—') : '—'}
                    </td>
                    <td>
                      <span className="inline-flex gap-1.5 c-muted">
                        {a.channels.map((c) => (
                          <ChannelIcon key={c} channel={c} size={16} />
                        ))}
                      </span>
                    </td>
                    <td className="text-[12px]">
                      {a.firedAt ? (
                        <span className="c-muted">{fmtTs(a.firedAt)}</span>
                      ) : (
                        <span className="c-subtle">{t('Chưa kích hoạt')}</span>
                      )}
                    </td>
                    <td className="r num c-muted">{a.fired ? t('Rồi') : '—'}</td>
                    <td className="r">
                      <button
                        type="button"
                        className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), '!px-2')}
                        aria-label={`${t('Xoá cảnh báo')} ${label(a)}`}
                        onClick={() =>
                          void run(() => deleteAlert({ data: { id: a.id } }), t('Đã xoá cảnh báo.'))
                        }
                      >
                        <Trash2 size={13} aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
                {!rules.length && (
                  <tr>
                    <td colSpan={8}>
                      <EmptyState
                        title={t('Chưa có cảnh báo nào')}
                        desc={t(
                          'Bắt đầu với một cảnh báo giá vượt pivot cho mã bạn đang theo dõi.',
                        )}
                        action={
                          <button
                            type="button"
                            className={cn(buttonVariants())}
                            onClick={() => setDlg(true)}
                          >
                            <Plus size={13} aria-hidden /> {t('Tạo cảnh báo')}
                          </button>
                        }
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-4 xl:row-span-2"
          eyebrow={t('02 / KÊNH NHẬN')}
          title={t('Gửi tới đâu')}
          noPad
        >
          <ul>
            {ALL_CHANNELS.map((c) => {
              const ch = c as Channel
              const ok = tierAtLeast(tier, CH_TIER[ch])
              const on = ch === 'Email' || linked.has(ch)
              return (
                <li
                  key={c}
                  className="bd-t flex items-center gap-3 px-4 py-3 first:border-0 md:px-5"
                >
                  <span className={on ? 'shrink-0' : 'shrink-0 opacity-40 grayscale'}>
                    <ChannelIcon channel={c} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px]">{c}</div>
                    <div className="f-mono truncate text-micro c-subtle">
                      {!ok
                        ? `${t('Cần gói')} ${TIERS[CH_TIER[ch]].name}`
                        : ch === 'Email'
                          ? notify.email
                          : on
                            ? t('Đã kết nối')
                            : t('Chưa kết nối')}
                    </div>
                  </div>
                  {!ok ? (
                    <button
                      type="button"
                      className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                      onClick={() => upgrade(CH_TIER[ch])}
                    >
                      <Lock size={11} aria-hidden /> {TIERS[CH_TIER[ch]].name}
                    </button>
                  ) : ch === 'Email' ? (
                    <Pill size="sm" color="var(--lime)">
                      {t('ĐÃ XÁC MINH')}
                    </Pill>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <p className="bd-t px-4 py-3 text-[12px] c-muted md:px-5">
            {t("Zalo/Push/Webhook: chưa gửi trong MVP (ghi nhận 'bỏ qua').")}
          </p>
          <div className="bd-t px-4 py-4 md:px-5">
            <div className="text-[13px]">{t('Giờ yên lặng')}</div>
            <div className="f-mono text-micro c-subtle">
              {notify.quietFrom && notify.quietTo
                ? `${notify.quietFrom} – ${notify.quietTo}`
                : t('Chưa bật')}{' '}
              ·{' '}
              <Link to="/dashboard/settings" className="c-lime">
                {t('Chỉnh trong Cài đặt')}
              </Link>
            </div>
          </div>
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow={t('03 / ĐÃ GỬI GẦN ĐÂY')}
          title={t('Lịch sử cảnh báo')}
          noPad
        >
          {deliveries.length ? (
            <ul>
              {deliveries.map((n) => (
                <li
                  key={n.id}
                  className="bd-t grid grid-cols-[72px_10px_1fr_auto] items-start gap-3 px-4 py-3 first:border-0 md:px-5"
                >
                  <span className="num text-[12px] leading-tight c-subtle">{fmtTs(n.ts)}</span>
                  <span
                    aria-hidden
                    className="mt-1.5 h-2 w-2"
                    style={{ background: STATUS[n.status].c }}
                  />
                  <div className="min-w-0" title={n.error ?? undefined}>
                    <div className="text-[14px]">{n.title}</div>
                    <div className="text-[12px] c-muted">{n.body}</div>
                    {n.error && <div className="text-[12px] c-subtle">{n.error}</div>}
                  </div>
                  <span className="f-mono text-right text-micro c-subtle">
                    {t(channelLabel(n.channel))}
                    <span className="block">{t(STATUS[n.status].l)}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={t('Chưa có cảnh báo nào được gửi.')} />
          )}
        </Panel>
      </div>
      <NewAlertDialog open={dlg} onClose={() => setDlg(false)} onSave={save} sectors={sectors} />
    </>
  )
}
