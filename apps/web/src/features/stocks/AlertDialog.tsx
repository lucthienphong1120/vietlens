/**
 * "Báo cho tôi khi…" (prototype `AlertDialog`). Channels and quota follow
 * TIERS[tier] (01 §4.2).
 *
 * Rules are persisted by the alerts backend. Channels not yet delivered in the MVP
 * are still recorded, but the dialog must not imply that they will send.
 */
import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { Lock } from 'lucide-react'
import { ALL_CHANNELS, TIERS } from '../../lib/domain'
import { cx, fmtP } from '../../lib/format'
import { message, useApp } from '../../lib/AppProvider'
import { useHm } from '../../lib/hm-state'
import { useI18n } from '../../lib/i18n'
import { Button, Dialog, Field, Input, Select } from '../../components/ui'
import { createAlert } from '../alerts/api'
import { CH_DELIVERED, type AlertRuleInput, type Channel } from '../alerts/meta'

type Cond = 'above' | 'below' | 'vol' | 'verdict'
const CONDS: { v: Cond; l: string; verb: string }[] = [
  { v: 'above', l: 'Giá vượt lên', verb: 'vượt' },
  { v: 'below', l: 'Giá thủng xuống', verb: 'thủng' },
  { v: 'vol', l: 'Khối lượng gấp (×TB20)', verb: 'có khối lượng gấp' },
  { v: 'verdict', l: 'Đổi kết luận', verb: 'đổi kết luận' },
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
  const router = useRouter()
  const { tier, upgrade } = useHm()
  const app = useApp()
  const [cond, setCond] = useState<Cond>('above')
  const [val, setVal] = useState(fmtP(refPrice))
  const [ch, setCh] = useState<string[]>(['Email'])
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [saving, setSaving] = useState(false)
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

  const noValue = cond === 'verdict'
  const onCond = (c: Cond) => {
    setCond(c)
    setVal(c === 'verdict' ? '' : c === 'vol' ? '1.5' : fmtP(refPrice))
  }
  const submit = async () => {
    if (saving) return
    const v = noValue ? null : parseNum(val)
    if (v !== null && (!Number.isFinite(v) || v <= 0))
      return setError(
        cond === 'vol'
          ? t('Nhập hệ số khối lượng lớn hơn 0, ví dụ 1.5.')
          : t('Nhập ngưỡng giá lớn hơn 0 (nghìn ₫).'),
      )
    if (v !== null && cond !== 'vol' && v > 1_000_000)
      return setError(t('Ngưỡng giá không hợp lệ.'))
    if (!ch.length) return setError(t('Chọn ít nhất một kênh nhận.'))
    setError('')
    setSaving(true)
    try {
      const input: AlertRuleInput = {
        kind: cond,
        target: symbol,
        value: v,
        note: '',
        channels: ch as Channel[],
        once: !noValue,
      }
      await createAlert({ data: input })
      setDone(true)
      app.notify(t('Đã lưu cảnh báo {s}.').replace('{s}', symbol))
      void router.invalidate().catch((e) => app.notify(message(e)))
    } catch (e) {
      setError(message(e))
    } finally {
      setSaving(false)
    }
  }
  const condMeta = CONDS.find((c) => c.v === cond)!
  const delivered = ch.filter((c) => CH_DELIVERED.has(c as Channel))
  const skipped = ch.filter((c) => !CH_DELIVERED.has(c as Channel))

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
            <Button onClick={submit} disabled={saving}>
              {saving ? t('Đang lưu…') : t('Lưu cảnh báo')}
            </Button>
          </>
        )
      }
    >
      {done ? (
        <p className="text-[14px] c-muted" role="status">
          {t('Đã lưu cảnh báo cho')} <span className="c-fg">{symbol}</span> {t('khi')}{' '}
          {t(condMeta.verb)}
          {!noValue && (
            <>
              {' '}
              <span className="num c-fg">{cond === 'vol' ? `${val}× ${t('TB20')}` : val}</span>
            </>
          )}
          .{' '}
          {delivered.length > 0 ? (
            <>
              {t('Kênh đang hoạt động')}: <span className="c-fg">{delivered.join(', ')}</span>.
            </>
          ) : (
            t('Hiện chưa có kênh gửi nào được hỗ trợ.')
          )}{' '}
          {skipped.length > 0 && (
            <span className="block mt-2">
              {t('Các kênh này đã lưu nhưng chưa gửi trong MVP')}: {skipped.join(', ')}.
            </span>
          )}{' '}
          {noValue
            ? t('Mỗi lần đổi sẽ báo một lần, khi có dữ liệu cuối ngày.')
            : t('Quy tắc sẽ tự tạm dừng sau lần kích hoạt đầu tiên.')}{' '}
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
            <Field
              label={noValue ? t('Ngưỡng') : cond === 'vol' ? t('Hệ số') : t('Ngưỡng (nghìn ₫)')}
            >
              <Input
                className={noValue ? 'text-[13px]' : 'num text-right'}
                value={noValue ? t('Mọi lần đổi kết luận') : val}
                readOnly={noValue}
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
          {skipped.length > 0 && (
            <p className="text-[12px] c-muted" role="note">
              {t('MVP hiện chỉ gửi Email; các kênh khác sẽ được lưu nhưng chưa gửi.')}
            </p>
          )}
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
