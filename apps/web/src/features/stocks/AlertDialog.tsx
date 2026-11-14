/**
 * "Báo cho tôi khi…" (prototype `AlertDialog`). Channels and quota follow
 * TIERS[tier] (01 §4.2).
 *
 * TODO(alerts): submit is a client-side stub. Persist through the alerts backend
 * behind /dashboard/alerts (count real alerts for the quota, deliver per channel).
 */
import { useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import { ALL_CHANNELS, TIERS } from '../../lib/domain'
import { cx, fmtP } from '../../lib/format'
import { useApp } from '../../lib/AppProvider'
import { useHm } from '../../lib/hm-state'
import { useI18n } from '../../lib/i18n'
import { Button, Dialog, Field, Input, Select } from '../../components/ui'

type Cond = 'above' | 'below' | 'vol'
const CONDS: { v: Cond; l: string; verb: string }[] = [
  { v: 'above', l: 'Giá vượt lên', verb: 'vượt' },
  { v: 'below', l: 'Giá thủng xuống', verb: 'thủng' },
  { v: 'vol', l: 'Khối lượng gấp (×TB20)', verb: 'có khối lượng gấp' },
]
const MAX_CHANNELS = new Set(['Zalo', 'Webhook'])

/** Accepts "33.20", "33,20" or "1,5". */
const parseNum = (s: string) => {
  const t = s.trim().replace(/\s/g, '').replace(',', '.')
  return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN
}

export function AlertDialog({
  open,
  onClose,
  symbol,
  refPrice,
}: {
  open: boolean
  onClose: () => void
  symbol: string
  /** Default threshold: pivot when the stock has a base, else the last price. Never a plan level. */
  refPrice: number
}) {
  const { t, lang } = useI18n()
  const { tier, upgrade } = useHm()
  const app = useApp()
  const [cond, setCond] = useState<Cond>('above')
  const [val, setVal] = useState(fmtP(refPrice))
  const [ch, setCh] = useState<string[]>(['Email'])
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const plan = TIERS[tier]
  const allowed = plan.channels

  useEffect(() => {
    if (!open) return
    setDone(false)
    setError('')
    setCond('above')
    setVal(fmtP(refPrice))
  }, [open, refPrice])
  // A downgrade must not keep channels the tier no longer has.
  useEffect(() => {
    setCh((x) => {
      const kept = x.filter((c) => allowed.includes(c))
      return kept.length ? kept : ['Email']
    })
  }, [allowed])

  const onCond = (c: Cond) => {
    setCond(c)
    setVal(c === 'vol' ? '1.5' : fmtP(refPrice))
  }
  const submit = () => {
    const v = parseNum(val)
    if (!Number.isFinite(v) || v <= 0)
      return setError(
        cond === 'vol'
          ? t('Nhập hệ số khối lượng lớn hơn 0, ví dụ 1.5.')
          : t('Nhập ngưỡng giá lớn hơn 0 (nghìn ₫).'),
      )
    if (cond !== 'vol' && v > 1_000_000) return setError(t('Ngưỡng giá không hợp lệ.'))
    if (!ch.length) return setError(t('Chọn ít nhất một kênh nhận.'))
    setError('')
    setDone(true)
    app.notify(t('Đã đặt cảnh báo {s}.').replace('{s}', symbol))
  }
  const condMeta = CONDS.find((c) => c.v === cond)!

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={`${t('CẢNH BÁO')} · ${symbol}`}
      title={done ? t('Đã đặt cảnh báo') : t('Báo cho tôi khi…')}
      footer={
        done ? (
          <Button onClick={onClose}>{t('Xong')}</Button>
        ) : (
          <>
            <Button ghost onClick={onClose}>
              {t('Hủy')}
            </Button>
            <Button onClick={submit}>{t('Lưu cảnh báo')}</Button>
          </>
        )
      }
    >
      {done ? (
        <p className="text-[14px] c-muted" role="status">
          {t('Horsemoon sẽ gửi qua')} <span className="c-fg">{ch.join(', ')}</span> {t('khi')}{' '}
          {symbol} {t(condMeta.verb)}{' '}
          <span className="num c-fg">{cond === 'vol' ? `${val}× ${t('TB20')}` : val}</span>.{' '}
          {lang === 'en'
            ? `The ${plan.name} plan allows up to ${plan.alerts} alerts.`
            : `Gói ${plan.name} đặt được tối đa ${plan.alerts} cảnh báo.`}
        </p>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
          noValidate
        >
          <div className="grid grid-cols-[1.4fr_1fr] gap-2">
            <Field label={t('Điều kiện')}>
              <Select value={cond} onChange={(e) => onCond(e.target.value as Cond)}>
                {CONDS.map((c) => (
                  <option key={c.v} value={c.v}>
                    {t(c.l)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={cond === 'vol' ? t('Hệ số') : t('Ngưỡng (nghìn ₫)')}>
              <Input
                className="num text-right"
                value={val}
                onChange={(e) => setVal(e.target.value)}
                inputMode="decimal"
                aria-invalid={!!error || undefined}
              />
            </Field>
          </div>
          <fieldset>
            <legend className="f-mono mb-2 text-micro uppercase tracking-[0.12em] c-subtle">
              {t('Kênh nhận')}
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ALL_CHANNELS.map((c) => {
                const ok = allowed.includes(c)
                const on = ch.includes(c)
                const need = MAX_CHANNELS.has(c) ? t('Gói Max') : t('Gói Pro')
                return (
                  <label
                    key={c}
                    className={cx(
                      'bd flex h-9 items-center gap-2 px-2.5 text-[13px]',
                      ok ? 'cursor-pointer' : 'opacity-50',
                    )}
                    title={ok ? undefined : need}
                    style={on ? { borderColor: 'rgba(var(--lime-rgb),.4)' } : undefined}
                  >
                    <input
                      type="checkbox"
                      disabled={!ok}
                      checked={on}
                      onChange={() => setCh((x) => (on ? x.filter((y) => y !== c) : [...x, c]))}
                    />
                    {t(c)}
                    {!ok && (
                      <span className="ml-auto inline-flex items-center">
                        <Lock size={10} aria-hidden />
                        <span className="sr-only">
                          {t('Bị khóa, cần')} {need}
                        </span>
                      </span>
                    )}
                  </label>
                )
              })}
            </div>
            {tier !== 'max' && (
              <p className="mt-2 text-[12px] c-muted">
                {tier === 'free'
                  ? t('Gói Free: {n} cảnh báo, chỉ Email. ').replace('{n}', String(plan.alerts))
                  : t('Gói Pro: {n} cảnh báo. ').replace('{n}', String(plan.alerts))}
                <button
                  type="button"
                  className="c-lime hover:underline"
                  onClick={() => upgrade(tier === 'free' ? 'pro' : 'max')}
                >
                  {tier === 'free' ? t('Pro thêm Telegram & Push') : t('Max thêm Zalo & Webhook')}
                </button>
              </p>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="text-[13px] c-coral">
              {error}
            </p>
          )}
        </form>
      )}
    </Dialog>
  )
}
