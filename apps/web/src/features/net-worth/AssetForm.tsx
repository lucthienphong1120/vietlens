import { useState, type FormEvent } from 'react'
import { Button, ErrorMessage, Field, Input, Modal, Select } from '../../components/ui'
import { message } from '../../lib/AppProvider'
import { fmtVND } from '../../lib/format'
import { useT } from '../../lib/i18n'
import {
  AMOUNT_KINDS,
  amountVnd,
  ASSET_KINDS,
  assetInputSchema,
  KIND_LABEL,
  PRICED_KINDS,
  type AssetInput,
  type AssetKind,
} from '../../lib/net-worth'
import type { NetWorthView } from '../../server/net-worth.server'
import { putAsset } from './api'

const MANUAL = ''

export function AssetForm({
  asset,
  prices,
  onClose,
  onSaved,
}: {
  asset?: AssetInput
  prices: NetWorthView['prices']
  onClose: () => void
  onSaved: () => void
}) {
  const t = useT()
  const [id] = useState(() => asset?.id ?? crypto.randomUUID())
  const [kind, setKind] = useState<AssetKind>(asset?.kind ?? 'fund')
  const [name, setName] = useState(asset?.name ?? '')
  const [quantity, setQuantity] = useState(asset ? String(asset.quantity) : '')
  const [code, setCode] = useState(asset?.code ?? MANUAL)
  const [unitPrice, setUnitPrice] = useState(asset?.unitPrice ? String(asset.unitPrice) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const amountOnly = AMOUNT_KINDS.has(kind)
  const sources = PRICED_KINDS.has(kind) ? prices.filter((p) => p.kind === kind) : []
  const source = sources.find((p) => p.code === code)
  const manual = !PRICED_KINDS.has(kind) || code === MANUAL
  const qty = amountOnly ? 1 : Number(quantity)
  const price = manual ? Number(unitPrice) : (source?.price ?? 0)
  const unit = kind === 'fund' ? t('chứng chỉ quỹ') : t('chỉ')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const data = assetInputSchema.parse({
        id,
        kind,
        name,
        quantity: qty,
        code: manual ? null : code,
        unitPrice: manual ? Number(unitPrice) : null,
      })
      await putAsset({ data })
      onSaved()
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  return (
    <Modal title={asset ? t('Sửa tài sản') : t('Thêm tài sản')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('Loại tài sản')}>
          <Select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as AssetKind)
              setCode(MANUAL)
            }}
          >
            {ASSET_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(KIND_LABEL[k])}
              </option>
            ))}
          </Select>
        </Field>
        {PRICED_KINDS.has(kind) && (
          <Field
            label={t('Nguồn giá')}
            hint={
              kind === 'gold'
                ? t('Giá tiệm mua vào, lấy từ vang.today.')
                : t('Giá trị tài sản ròng, lấy từ Fmarket.')
            }
          >
            <Select
              value={code}
              onChange={(e) => {
                const next = sources.find((p) => p.code === e.target.value)
                setCode(e.target.value)
                if (next && !name.trim()) setName(kind === 'fund' ? next.code : next.name)
              }}
            >
              <option value={MANUAL}>{t('Tự nhập giá')}</option>
              {sources.map((p) => (
                <option key={p.code} value={p.code}>
                  {kind === 'fund' ? p.code : p.name} ({fmtVND(p.price)})
                </option>
              ))}
              {/* A code the source dropped stays visible instead of silently becoming manual. */}
              {code !== MANUAL && !source && <option value={code}>{code}</option>}
            </Select>
          </Field>
        )}
        <Field label={t('Tên')}>
          <Input
            required
            maxLength={80}
            autoComplete="off"
            placeholder={t('Ví dụ: Sổ 12 tháng')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {!amountOnly && (
          <Field label={`${t('Số lượng')} (${unit})`}>
            <Input
              required
              type="number"
              inputMode="decimal"
              min="0.0001"
              step="0.0001"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </Field>
        )}
        {manual && (
          <Field label={amountOnly ? t('Số tiền (đồng)') : `${t('Giá (đồng)')} / ${unit}`}>
            <Input
              required
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </Field>
        )}
        <p className="flex justify-between gap-3 border border-line p-4 text-sm">
          {kind === 'debt' ? t('Trừ vào tổng') : t('Cộng vào tổng')}
          <strong className="num">
            {qty > 0 && price > 0 && qty <= 1e9 && price <= 1e12
              ? fmtVND(amountVnd(qty, price))
              : '—'}
          </strong>
        </p>
        <ErrorMessage message={error} />
        <div className="flex justify-end gap-3">
          <Button secondary onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? t('Đang lưu…') : t('Lưu')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
