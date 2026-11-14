/**
 * Hồi & Điều chỉnh ranking board (prototype BounceTable 6975): the measurement table for
 * ranks 4+, with the "Tổng quan" and "Theo ngành" side panels. Measurements only, no labels.
 * Props-driven: the page owns the data and the filters.
 */
import { useNavigate } from '@tanstack/react-router'
import { EmptyState, Panel } from '../../components/ui'
import { cx, fmtP, toneColor } from '../../lib/format'
import { useT } from '../../lib/i18n'
import {
  LockedNote,
  ScrFootnote,
  ScrMethod,
  ScrPrice,
  ScrTicker,
  TempTag,
  stickyCell,
} from './QuickParts'
import { fmtR, type BounceResult, type BounceRow } from './quick'

const WINDOWS = ['1T', '1Th', '3Th'] as const
const KEYS = ['w1', 'm1', 'm3'] as const
const SUPPORT_KIND = { swing: 'Đáy', ma50: 'MA50', ma200: 'MA200' } as const

export function BounceBoard({
  result,
  rows,
  sector,
  sel,
  onSector,
}: {
  result: BounceResult
  /** Rows in rank order, top 3 included (they are cards on the page). */
  rows: BounceRow[]
  sector: string
  sel: string | null
  onSector: (id: string) => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const rest = rows.slice(3)
  const { overview: ov, sectors, lockedSymbols } = result
  const secMax = Math.max(0.0001, ...sectors.map((g) => Math.abs(g.avg ?? 0)))
  const open = (symbol: string) =>
    void navigate({ to: '/dashboard/stocks/$symbol', params: { symbol: symbol.toLowerCase() } })
  const temp = result.intraday && <TempTag />
  const overviewRows: [string, string][] = [
    ['Số mã trong bộ lọc', String(ov.n)],
    ['Trung vị giảm từ đỉnh 1Th', fmtR(ov.medianDip)],
    ['Giảm từ đỉnh ≥ 8%', String(ov.dip8)],
    ['Cách hỗ trợ ≤ 1 ATR', String(ov.nearSup)],
    ['Dưới MA200', String(ov.belowMa200)],
  ]
  return (
    <div className="grid grid-cols-12 gap-3">
      <Panel
        className="col-span-12 xl:col-span-8"
        eyebrow={rows.length > 3 ? `${t('HẠNG')} 4–${rows.length}` : `TOP ${rows.length}`}
        title={t('Bảng số đo')}
        right={temp}
        noPad
      >
        <div className="scroll-thin bd-b overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th rowSpan={2} className="w-10">
                  #
                </th>
                <th rowSpan={2} style={stickyCell}>
                  {t('Mã')}
                </th>
                <th rowSpan={2} className="r">
                  {t('Giá')}
                </th>
                <th rowSpan={2} className="r">
                  1D
                </th>
                <th colSpan={3} className="!pb-1 !text-center">
                  {t('Mức giảm từ đỉnh')}
                </th>
                <th colSpan={3} className="!pb-1 !text-center">
                  {t('Mức hồi từ đáy')}
                </th>
                <th rowSpan={2} className="r">
                  {t('Vị trí 1Th')}
                </th>
                <th rowSpan={2} className="r">
                  {t('Mức hỗ trợ')}
                </th>
                <th rowSpan={2} className="r">
                  {t('Hồi (ATR)')}
                </th>
                <th rowSpan={2} className="r">
                  RSI14
                </th>
              </tr>
              <tr>
                {[0, 1].flatMap((g) =>
                  WINDOWS.map((w) => (
                    <th key={`${g}${w}`} className="r !pt-1">
                      {t(w)}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {rest.map((x, j) => (
                <tr
                  key={x.symbol}
                  id={`bd-${x.symbol}`}
                  className={cx('row-h cursor-pointer', sel === x.symbol && 'hm-glow')}
                  onClick={() => open(x.symbol)}
                >
                  <td className="num text-[12px] c-subtle">{String(j + 4).padStart(2, '0')}</td>
                  <td style={stickyCell}>
                    <ScrTicker row={x} />
                  </td>
                  <td className="r">
                    <ScrPrice row={x} />
                  </td>
                  <td className="r num text-[12px]" style={{ color: toneColor(x.ret.d1 ?? 0) }}>
                    {fmtR(x.ret.d1)}
                  </td>
                  {KEYS.map((k) => (
                    <td
                      key={`d${k}`}
                      className="r num text-[12px]"
                      style={{
                        color: (x.dip[k] ?? 0) <= -8 ? 'var(--coral)' : 'var(--muted-foreground)',
                      }}
                    >
                      {fmtR(x.dip[k])}
                    </td>
                  ))}
                  {KEYS.map((k) => (
                    <td
                      key={`b${k}`}
                      className="r num text-[12px]"
                      style={{
                        color: (x.bounce[k] ?? 0) >= 5 ? 'var(--lime)' : 'var(--muted-foreground)',
                      }}
                    >
                      {fmtR(x.bounce[k])}
                    </td>
                  ))}
                  <td className="r num text-[12px]">
                    {x.pos.m1 == null ? '—' : `${Math.round(x.pos.m1 * 100)}%`}
                  </td>
                  <td className="r num text-[12px]">
                    {x.support ? (
                      <>
                        <span className="block">{fmtP(x.support.level)}</span>
                        <span className="block text-micro c-subtle">
                          {t(SUPPORT_KIND[x.support.kind])}
                          {x.support.kind === 'swing' && x.support.touches != null
                            ? ` ×${x.support.touches}`
                            : ''}{' '}
                          · {x.support.dist.toFixed(1)} ATR
                        </span>
                      </>
                    ) : (
                      <span className="c-subtle">—</span>
                    )}
                  </td>
                  <td className="r num text-[12px]">
                    {x.strength == null ? '—' : x.strength.toFixed(1)}
                  </td>
                  <td className="r num text-[12px]">{x.rsi == null ? '—' : x.rsi.toFixed(0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 0 && rows.length <= 3 && (
            <p className="px-4 py-4 text-[13px] c-muted md:px-5">
              {t('Cả {n} mã đã nằm ở nhóm dẫn đầu phía trên.').replace('{n}', String(rows.length))}
            </p>
          )}
          {!rows.length && (
            <div className="p-4">
              <EmptyState
                title={t('Không mã nào trong bộ lọc')}
                desc={t('Nới ngưỡng GTGD hoặc bỏ lọc sàn/ngành.')}
              />
            </div>
          )}
        </div>
        {lockedSymbols.length > 0 && (
          <p className="bd-b px-4 py-3 text-[12px] c-muted md:px-5">
            {t('Chưa xếp hạng vì có phiên khoá trần/sàn trong 3 phiên gần nhất')}:{' '}
            <span className="f-mono">{lockedSymbols.join(', ')}</span>.
          </p>
        )}
        <LockedNote n={result.lockedRest} universe={result.universe} action="xếp hạng" />
        <ScrFootnote thin={result.thin} />
        <ScrMethod
          items={[
            [
              'Giảm từ đỉnh / hồi từ đáy',
              'dip_n = C / HH_n − 1 · bounce_n = C / LL_n − 1, n = 5 · 21 · 63 phiên',
            ],
            [
              'Mức hỗ trợ',
              'Đáy swing (3 phiên mỗi bên) trong 120 phiên, gom các đáy cách nhau ≤ 1 ATR14; cùng MA50, MA200',
            ],
            [
              'Độ mạnh hồi',
              '(C − đáy 5 phiên) / ATR14, chỉ tính khi đáy cách hỗ trợ ≤ 0,5 ATR · vị trí đóng cửa trong biên độ phiên · KL so với TB20',
            ],
            ['Nhãn', 'Chỉ công bố sau kiểm định (docs/14 §6)'],
          ]}
        />
      </Panel>

      <div className="col-span-12 grid content-start gap-3 md:grid-cols-2 xl:col-span-4 xl:grid-cols-1">
        <Panel eyebrow={t('TỔNG QUAN')} title={t('Số đo của cả bộ lọc')}>
          <dl className="grid gap-2 text-[13px]">
            {overviewRows.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3">
                <dt className="c-muted">{t(k)}</dt>
                <dd className="num text-[15px]">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <Panel eyebrow={t('THEO NGÀNH')} title={t('Ngành nào giảm sâu nhất')} noPad>
          <ul>
            {sectors.map((g) => (
              <li key={g.id}>
                <button
                  className={cx(
                    'bd-t row-h grid w-full grid-cols-[1fr_90px_56px] items-center gap-3 px-4 py-2 text-left md:px-5',
                    sector === g.id && 'hm-glow',
                  )}
                  onClick={() => onSector(g.id)}
                  aria-pressed={sector === g.id}
                >
                  <span className="truncate text-[13px]">
                    {t(g.name)} <span className="text-micro c-subtle">· {g.n}</span>
                  </span>
                  <span className="bg-panel2 relative h-2" aria-hidden>
                    <span
                      className="absolute inset-y-0 left-0"
                      style={{
                        width: `${(Math.abs(g.avg ?? 0) / secMax) * 100}%`,
                        background: toneColor(g.avg ?? 0),
                        opacity: 0.8,
                      }}
                    />
                  </span>
                  <span
                    className="num text-right text-[12px]"
                    style={{ color: toneColor(g.avg ?? 0) }}
                  >
                    {fmtR(g.avg)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="f-mono bd-t px-4 py-2.5 text-micro c-subtle md:px-5">
            {t('Bấm một ngành để lọc bảng. Số bên phải là mức giảm từ đỉnh 1Th trung bình.')}
          </p>
        </Panel>
      </div>
    </div>
  )
}
