import { useEffect, useState, type FormEvent } from 'react'
import { useApp, message } from '../../lib/AppProvider'
import { fmtVND } from '../../lib/format'
import { getQuotes, searchSymbols } from './api'
import { tradeSchema, type Trade } from '../../lib/workspace'
import { useT } from '../../lib/i18n'
import { Modal, Field, Input, Button, ErrorMessage } from '../../components/ui'
type SymbolHit = Awaited<ReturnType<typeof searchSymbols>>[number]

/** Debounced (200 ms) server symbol search for the pickers; empty query → no hits. */
export function useSymbolSearch(q: string, enabled = true) {
  const [hits, setHits] = useState<SymbolHit[]>([])
  useEffect(() => {
    const query = q.trim()
    if (!enabled || !query) {
      setHits([])
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      searchSymbols({ data: { q: query, limit: 8 } })
        .then((r) => alive && setHits(r))
        .catch(() => alive && setHits([]))
    }, 200)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [q, enabled])
  return hits
}

export function TradeForm({ trade, onClose }: { trade?: Trade; onClose: () => void }) {
  const app = useApp()
  const t = useT()
  const [form, setForm] = useState<Trade>(() =>
    trade
      ? { ...trade }
      : {
          id: crypto.randomUUID(),
          symbol: '',
          side: 'buy',
          quantity: 100,
          price: 0,
          fees: 0,
          date: new Date().toLocaleDateString('en-CA'),
          note: '',
        },
  )
  const [error, setError] = useState('')
  const hits = useSymbolSearch(form.symbol, !trade)
  // Prefill the price from the latest quote once an exact symbol is picked.
  useEffect(() => {
    if (trade || form.price || !hits.some((h) => h.symbol === form.symbol)) return
    let alive = true
    getQuotes({ data: { symbols: [form.symbol] } })
      .then((v) => {
        const q = v.data[0]
        if (alive && q)
          setForm((f) => (f.symbol === q.symbol && !f.price ? { ...f, price: q.price } : f))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [hits, form.symbol, form.price, trade])
  const set = <K extends keyof Trade>(key: K, value: Trade[K]) => setForm({ ...form, [key]: value })
  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      const next = tradeSchema.parse(form)
      await app.save((w) => ({
        ...w,
        trades: trade ? w.trades.map((x) => (x.id === trade.id ? next : x)) : [...w.trades, next],
      }))
      app.notify(t('Đã ghi giao dịch mô phỏng.'))
      onClose()
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Modal title={trade ? t('Sửa giao dịch') : t('Ghi giao dịch mô phỏng')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex gap-2">
          {(['buy', 'sell'] as const).map((side) => (
            <Button
              key={side}
              secondary={form.side !== side}
              aria-pressed={form.side === side}
              onClick={() => set('side', side)}
            >
              {side === 'buy' ? t('Mua') : t('Bán')}
            </Button>
          ))}
        </div>
        <Field label={t('Mã cổ phiếu')}>
          <Input
            required
            className="f-mono uppercase"
            autoComplete="off"
            list="trade-symbols"
            maxLength={10}
            placeholder={t('Chọn mã cổ phiếu')}
            value={form.symbol}
            onChange={(e) => set('symbol', e.target.value.trim().toUpperCase())}
          />
        </Field>
        <datalist id="trade-symbols">
          {hits.map((h) => (
            <option key={h.symbol} value={h.symbol}>
              {h.name}
            </option>
          ))}
        </datalist>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('Khối lượng (cổ phiếu)')}>
            <Input
              required
              type="number"
              min="100"
              max="100000000"
              step="100"
              placeholder={t('Ví dụ: 100')}
              value={form.quantity}
              onChange={(e) => set('quantity', Number(e.target.value))}
            />
          </Field>
          <Field label={t('Giá (nghìn đồng)')}>
            <Input
              required
              type="number"
              min="0.01"
              max="1000000"
              step="0.01"
              placeholder={t('Ví dụ: 25.5')}
              value={form.price || ''}
              onChange={(e) => set('price', Number(e.target.value))}
            />
          </Field>
          <Field label={t('Ngày giao dịch')}>
            <Input
              required
              type="date"
              value={form.date}
              onChange={(e) => set('date', e.target.value)}
            />
          </Field>
          <Field label={t('Phí và thuế (đồng)')}>
            <Input
              required
              type="number"
              min="0"
              step="1"
              placeholder={t('Ví dụ: 2500')}
              value={form.fees}
              onChange={(e) => set('fees', Number(e.target.value))}
            />
          </Field>
        </div>
        <Field label={t('Ghi chú')}>
          <Input
            placeholder={t('Ví dụ: Mua theo kế hoạch')}
            value={form.note}
            maxLength={2000}
            onChange={(e) => set('note', e.target.value)}
          />
        </Field>
        <p className="border border-line p-4 text-sm">
          {t('Giá trị giao dịch')}{' '}
          <strong className="float-right text-lime">
            {fmtVND(form.quantity * form.price * 1000)}
          </strong>
        </p>
        <ErrorMessage message={error} />
        <div className="flex justify-end gap-3">
          <Button secondary onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button type="submit" disabled={app.busy}>
            {app.busy
              ? t('Đang lưu…')
              : form.side === 'buy'
                ? t('Ghi lệnh mua')
                : t('Ghi lệnh bán')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
