import { useState, type FormEvent } from 'react'
import { useApp } from '../../lib/AppProvider'
import { fmtVND as money } from '../../lib/format'
import { PageTitle, Panel, Field, Input, Select, Button, sectionLabel } from '../../components/ui'
import type { MarketContext } from '../../lib/market/context'
import type { RegimeScreenView } from '../../lib/market/types'
import { RegimeSection } from './RegimePanels'
import { useI18n } from '../../lib/i18n'
interface Plan {
  index: string
  instrument: string
  risk: string
  capital: number
  split: number
  shortLoss: number
  longLoss: number
}
export function StrategyPage({
  data,
  history,
}: {
  data: MarketContext
  history: RegimeScreenView['history']
}) {
  const app = useApp()
  const { t } = useI18n()
  const [form, setForm] = useState<Plan>({
      index: 'VN-Index',
      instrument: 'Cổ phiếu riêng lẻ',
      risk: 'Trung bình',
      capital: app.data.settings.capital,
      split: 40,
      shortLoss: 10,
      longLoss: 25,
    }),
    [report, setReport] = useState<Plan | null>(null)
  const set = <K extends keyof Plan>(key: K, value: Plan[K]) => setForm({ ...form, [key]: value })
  function submit(e: FormEvent) {
    e.preventDefault()
    setReport({ ...form })
  }
  const result = report || form
  const shortCapital = (result.capital * result.split) / 100,
    longCapital = result.capital - shortCapital
  return (
    <>
      <PageTitle
        eyebrow={t('Chiến lược chỉ số')}
        title={t('Một kế hoạch trước khi vào lệnh.')}
        description={t(
          'Chế độ thị trường quyết định bạn được cầm bao nhiêu cổ phiếu; từ đó chia vốn theo ngành dẫn sóng và tính khối lượng mỗi lệnh. Bên dưới là kế hoạch phân bổ và giới hạn tổn thất của riêng bạn.',
        )}
      />
      <RegimeSection data={data} history={history} />
      <div className="eyebrow mb-3 mt-6">{sectionLabel('06 / KẾ HOẠCH CỦA BẠN', t)}</div>
      <div className="grid items-start gap-3 xl:grid-cols-[.85fr_1.4fr]">
        <Panel title={t('Hồ sơ chiến lược')}>
          <form onSubmit={submit} className="space-y-5">
            <Field label={t('Chỉ số')}>
              <Select value={form.index} onChange={(e) => set('index', e.target.value)}>
                {['VN-Index', 'VN30', 'HNX-Index', 'UPCOM-Index'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('Công cụ')}>
              <Select value={form.instrument} onChange={(e) => set('instrument', e.target.value)}>
                {['Cổ phiếu riêng lẻ', 'ETF', 'Quỹ chỉ số', 'Chứng chỉ quỹ'].map((s) => (
                  <option key={s} value={s}>
                    {t(s)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('Khẩu vị rủi ro')}>
              <Select value={form.risk} onChange={(e) => set('risk', e.target.value)}>
                {['Thấp', 'Trung bình', 'Cao'].map((s) => (
                  <option key={s} value={s}>
                    {t(s)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('Vốn đầu tư (đồng)')}>
              <Input
                type="number"
                required
                min="1"
                max="1000000000000000"
                step="1"
                placeholder={`${t('Ví dụ:')} 100000000`}
                value={form.capital || ''}
                onChange={(e) => set('capital', Number(e.target.value))}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('Lỗ tối đa ngắn hạn (%)')}>
                <Input
                  required
                  type="number"
                  min="1"
                  max="60"
                  placeholder={`${t('Ví dụ:')} 10`}
                  value={form.shortLoss}
                  onChange={(e) => set('shortLoss', Number(e.target.value))}
                />
              </Field>
              <Field label={t('Lỗ tối đa dài hạn (%)')}>
                <Input
                  required
                  type="number"
                  min="1"
                  max="80"
                  placeholder={`${t('Ví dụ:')} 25`}
                  value={form.longLoss}
                  onChange={(e) => set('longLoss', Number(e.target.value))}
                />
              </Field>
            </div>
            <Field
              label={t('Vốn ngắn hạn {a}% / dài hạn {b}%')
                .replace('{a}', String(form.split))
                .replace('{b}', String(100 - form.split))}
            >
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={form.split}
                onChange={(e) => set('split', Number(e.target.value))}
                className="accent-lime"
              />
            </Field>
            <Button type="submit" className="w-full">
              {t('Tạo báo cáo mới')}
            </Button>
          </form>
        </Panel>
        <div className="space-y-3">
          <Panel
            title={
              report
                ? t('Kế hoạch {index}').replace('{index}', result.index)
                : t('Phân bổ vốn dự kiến')
            }
            eyebrow={t(result.instrument)}
            className="panel-glow"
          >
            <p className="font-heading text-4xl text-lime">{money(result.capital)}</p>
            <p className="mt-3 text-sm text-muted-foreground">
              {t(
                result.risk === 'Thấp'
                  ? 'Khẩu vị thấp'
                  : result.risk === 'Cao'
                    ? 'Khẩu vị cao'
                    : 'Khẩu vị trung bình',
              )}{' '}
              ·{' '}
              {report
                ? t('Đã áp dụng thông số trong biểu mẫu.')
                : t('Điều chỉnh biểu mẫu và tạo báo cáo để chốt kịch bản.')}
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div className="border border-line p-4">
                <h3 className="text-xs uppercase text-subtle">
                  {t('Ngắn hạn')} · {result.split}%
                </h3>
                <p className="my-3 text-2xl">{money(shortCapital)}</p>
                <p className="text-xs text-coral">
                  {t('Ngưỡng lỗ:')} {money((shortCapital * result.shortLoss) / 100)}
                </p>
              </div>
              <div className="border border-line p-4">
                <h3 className="text-xs uppercase text-subtle">
                  {t('Dài hạn')} · {100 - result.split}%
                </h3>
                <p className="my-3 text-2xl">{money(longCapital)}</p>
                <p className="text-xs text-coral">
                  {t('Ngưỡng lỗ:')} {money((longCapital * result.longLoss) / 100)}
                </p>
              </div>
            </div>
          </Panel>
          <Panel title={t('Kỷ luật thực hiện')} eyebrow={t('Risk budget')}>
            <ul className="space-y-4 text-sm leading-relaxed text-muted-foreground">
              <li>
                {t('Ngân sách rủi ro tham khảo mỗi lệnh:')}{' '}
                {money(
                  result.capital *
                    (result.risk === 'Thấp' ? 0.005 : result.risk === 'Cao' ? 0.02 : 0.01),
                )}{' '}
                ({result.risk === 'Thấp' ? '0.5' : result.risk === 'Cao' ? '2' : '1'}% {t('vốn')}).
              </li>
              <li>
                {t(
                  'Khối lượng tham khảo = ngân sách rủi ro / chênh lệch giữa giá mua và dừng lỗ. Làm tròn xuống lô 100 cổ phiếu.',
                )}
              </li>
              <li>
                {t(
                  'Đối chiếu điểm mua, dừng lỗ và thanh khoản trên trang phân tích từng mã trước khi lập lệnh mô phỏng.',
                )}
              </li>
              <li>
                {t(
                  'Không sử dụng đòn bẩy trong kịch bản này. Vốn và giới hạn tổn thất do bạn tự nhập; đây không phải dự báo lợi nhuận.',
                )}
              </li>
            </ul>
          </Panel>
        </div>
      </div>
    </>
  )
}
