/**
 * "Ghi lại giao dịch đã thực hiện" (prototype `TradeLogDialog`). Writes a real
 * trade into the persisted workspace (lib/workspace.ts `tradeSchema`). Horsemoon
 * only keeps a journal: no order routing, no brokerage connection.
 */
import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { fmtP } from '../../lib/format'
import { message, useApp } from '../../lib/AppProvider'
import { tradeSchema, type Trade } from '../../lib/workspace'
import { Button, Dialog, Field, Input, Select, Textarea } from '../../components/ui'
import { useT } from '../../lib/i18n'

/** yyyy-mm-dd in Vietnam time. */
function todayVN() {
  const d = new Date()
  const vn = new Date(d.getTime() + (d.getTimezoneOffset() + 420) * 60000)
  return `${vn.getFullYear()}-${String(vn.getMonth() + 1).padStart(2, '0')}-${String(vn.getDate()).padStart(2, '0')}`
}
/** "2.000" / "2 000" / "2000" → 2000. */
const parseInt_ = (s: string) => {
  const t = s.replace(/[.\s,]/g, '')
  return /^\d+$/.test(t) ? parseInt(t, 10) : NaN
}
/** "34.85" / "34,85" → 34.85 (nghìn ₫). */
const parseDec = (s: string) => {
  const t = s.trim().replace(',', '.')
  return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN
}
const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `t-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

export function TradeLogDialog({
  open,
  onClose,
  symbol,
  price,
}: {
  open: boolean
  onClose: () => void
  symbol: string
  /** Last price in nghìn ₫, used as the default fill price. */
  price: number
}) {
  const t = useT()
  const app = useApp()
  const [side, setSide] = useState<Trade['side']>('buy')
  const [px, setPx] = useState(fmtP(price))
  const [qty, setQty] = useState('1.000')
  const [fees, setFees] = useState('0')
  const [date, setDate] = useState(todayVN)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!open) return
    setDone(false)
    setError('')
    setSide('buy')
    setPx(fmtP(price))
    setQty('1.000')
    setFees('0')
    setDate(todayVN())
    setNote('')
    // Reset only when the dialog opens; live price ticks must not overwrite user input.
  }, [open])

  async function submit() {
    const quantity = parseInt_(qty)
    if (Number.isFinite(quantity) && quantity % 100 !== 0)
      return setError(t('Khối lượng phải là bội số của 100 cổ phiếu.'))
    const parsed = tradeSchema.safeParse({
      id: newId(),
      symbol,
      side,
      quantity,
      price: parseDec(px),
      fees: parseInt_(fees || '0'),
      date,
      note: note.trim(),
    })
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0]
      return setError(
        field === 'quantity'
          ? t('Nhập khối lượng là số nguyên dương, bội số của 100.')
          : field === 'price'
            ? t('Nhập giá khớp lớn hơn 0 (nghìn ₫).')
            : field === 'fees'
              ? t('Phí phải là số không âm (₫).')
              : field === 'date'
                ? t('Chọn ngày giao dịch hợp lệ.')
                : field === 'note'
                  ? t('Luận điểm tối đa 2.000 ký tự.')
                  : parsed.error.issues[0]?.message || t('Dữ liệu chưa hợp lệ.'),
      )
    }
    try {
      setError('')
      await app.save((w) => ({ ...w, trades: [...w.trades, parsed.data] }))
      setDone(true)
      app.notify(
        (side === 'buy' ? t('Đã ghi giao dịch mua {s}.') : t('Đã ghi giao dịch bán {s}.')).replace(
          '{s}',
          symbol,
        ),
      )
    } catch (e) {
      setError(message(e))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={`${t('NHẬT KÝ')} · ${symbol}`}
      title={done ? t('Đã ghi vào danh mục') : t('Ghi lại giao dịch đã thực hiện')}
      footer={
        done ? (
          <Button onClick={onClose}>{t('Xong')}</Button>
        ) : (
          <>
            <Button ghost onClick={onClose}>
              {t('Hủy')}
            </Button>
            <Button onClick={() => void submit()} disabled={app.busy}>
              {app.busy ? t('Đang lưu…') : t('Ghi nhật ký')}
            </Button>
          </>
        )
      }
    >
      {done ? (
        <div className="space-y-3" role="status">
          <p className="text-[14px] c-muted">
            {t(
              'Giao dịch đã được thêm vào Danh mục, luận điểm được lưu kèm lệnh để bạn xem lại khi đóng vị thế.',
            )}
          </p>
          <Link to="/dashboard/portfolio" className="f-mono text-micro c-lime hover:underline">
            {t('Mở Danh mục')}
          </Link>
        </div>
      ) : (
        <form
          className="space-y-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="grid grid-cols-3 gap-2">
            <Field label={t('Loại')}>
              <Select value={side} onChange={(e) => setSide(e.target.value as Trade['side'])}>
                <option value="buy">{t('Mua')}</option>
                <option value="sell">{t('Bán')}</option>
              </Select>
            </Field>
            <Field label={t('Giá (nghìn ₫)')}>
              <Input
                className="num text-right"
                value={px}
                onChange={(e) => setPx(e.target.value)}
                inputMode="decimal"
              />
            </Field>
            <Field label={t('Khối lượng')}>
              <Input
                className="num text-right"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                inputMode="numeric"
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('Ngày')}>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                max={todayVN()}
              />
            </Field>
            <Field label={t('Phí (₫)')}>
              <Input
                className="num text-right"
                value={fees}
                onChange={(e) => setFees(e.target.value)}
                inputMode="numeric"
              />
            </Field>
          </div>
          <Field label={t('Luận điểm (vì sao mua?)')}>
            <Textarea
              className="!h-20 resize-none py-2"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={2000}
              placeholder={t('Ví dụ: breakout nền 6 tuần, ngành Sóng mạnh…')}
            />
          </Field>
          {error && (
            <p role="alert" className="text-[13px] c-coral">
              {error}
            </p>
          )}
          <p className="f-mono text-micro c-subtle">
            {t('Horsemoon chỉ ghi nhật ký, không đặt lệnh, không kết nối tài khoản chứng khoán.')}
          </p>
        </form>
      )}
    </Dialog>
  )
}
