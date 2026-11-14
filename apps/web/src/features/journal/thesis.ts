/**
 * Thesis-journal logic (prototype §7.8.7): critique of a thesis against market data,
 * breach detection and closed-trade statistics. Pure functions — no React.
 */
import { PHASES, VERDICTS } from '../../lib/domain'
import { fmtP, fmtPct } from '../../lib/format'
import type { PartialStockRow as StockRow } from '../../lib/workspace-market'
import type { JournalNote } from '../../lib/workspace'
import { translate, type Lang } from '../../lib/i18n'

export type Outcome = NonNullable<JournalNote['outcome']>
export const OUTCOMES: Record<Outcome, { label: string; color: string }> = {
  right: { label: 'Luận điểm đúng', color: 'var(--lime)' },
  wrong: { label: 'Luận điểm sai', color: 'var(--coral)' },
  early: { label: 'Đóng sớm', color: 'var(--gold)' },
}

export interface CritiqueItem {
  k: string
  ok: boolean
  text: string
}

/** Risk/reward of a plan, null when stop/target are missing or inconsistent. */
export function rewardRisk(entry: number | null, stop: number | null, target: number | null) {
  if (entry == null || stop == null || target == null || entry <= stop || target <= entry)
    return null
  return (target - entry) / (entry - stop)
}

/**
 * "AI phản biện" — scripted check of a thesis against the analysis desk: sector phase,
 * distance to pivot, R:R ≥ 2 and convergence. Replace with the analytics service when it
 * exposes a critique endpoint; the item shape stays the same.
 */
export function critique(
  row: StockRow | undefined,
  entry: number | null,
  stop: number | null,
  target: number | null,
  lang: Lang = 'vi',
): CritiqueItem[] {
  if (!row) return []
  const tr = (vi: string) => translate(lang, vi)
  const price = entry ?? row.price
  const strong = row.phase === 'leading' || row.phase === 'improving'
  const rr = rewardRisk(price, stop, target)
  const dist = row.pivot ? (price / row.pivot - 1) * 100 : null
  return [
    {
      k: tr('Ngành'),
      ok: strong,
      text: !row.phase
        ? `${tr(row.sector || row.symbol)}: ${tr('chưa có dữ liệu pha ngành.')}`
        : `${tr(row.sector)} ${tr('đang ở pha')} ${tr(PHASES[row.phase].label)}${
            strong
              ? tr(', đúng quy tắc chỉ mua ngành Sóng mạnh/Khởi sóng.')
              : tr(', trái quy tắc chỉ mua ngành Sóng mạnh/Khởi sóng.')
          }`,
    },
    {
      k: tr('Điểm mua'),
      ok: dist != null && dist >= -3 && dist <= 5,
      text:
        dist == null || row.pivot == null
          ? tr('Mã chưa có nền giá rõ ràng (không có pivot) nên chưa có điểm mua theo phương pháp.')
          : `${tr('Giá vào')} ${fmtP(price)} ${tr('cách pivot')} ${fmtP(row.pivot)} ${fmtPct(dist, 1)}${
              dist > 5
                ? tr('. Đang mua đuổi, rủi ro tăng.')
                : dist < -3
                  ? tr('. Còn xa pivot, nền giá chưa hoàn thiện.')
                  : tr('. Đang trong vùng mua.')
            }`,
    },
    {
      k: tr('Lợi nhuận / rủi ro'),
      ok: rr != null && rr >= 2,
      text:
        rr == null
          ? tr('Chưa có dừng lỗ hoặc mục tiêu hợp lệ (dừng lỗ < giá vào < mục tiêu).')
          : `R:R = 1:${rr.toFixed(2)}${
              rr >= 2
                ? tr(', đạt mức tối thiểu 1:2.')
                : tr(', dưới mức 1:2. Cân nhắc lại mục tiêu hoặc dừng lỗ.')
            }`,
    },
    {
      k: tr('Hội tụ'),
      ok: row.convergence >= 70,
      text: `${tr('Điểm hội tụ')} ${row.convergence}/100, ${tr('kết luận hiện tại:')} ${tr(VERDICTS[row.verdict].label)}.`,
    },
  ]
}

/** An open thesis whose stop has been hit by the current price. */
export function isBreached(note: JournalNote, price: number | undefined) {
  return note.status !== 'Đã đóng' && note.stop != null && price != null && price <= note.stop
}

/** Closed notes that carry a numeric result. */
export const closedWithResult = (notes: JournalNote[]) =>
  notes.filter(
    (n): n is JournalNote & { result: number } => n.status === 'Đã đóng' && n.result != null,
  )

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

export function journalStats(notes: JournalNote[]) {
  const closed = closedWithResult(notes)
  const wins = closed.filter((n) => n.result > 0)
  const losses = closed.filter((n) => n.result <= 0)
  const avgWin = avg(wins.map((n) => n.result))
  const avgLoss = avg(losses.map((n) => n.result))
  const tags = [...new Set(closed.flatMap((n) => n.tags.map((t) => t.trim()).filter(Boolean)))]
  return {
    closed: closed.length,
    wins: wins.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    avgWin,
    avgLoss,
    payoff: avgLoss ? avgWin / Math.abs(avgLoss) : null,
    byTag: tags
      .map((tag) => {
        const js = closed.filter((n) => n.tags.map((t) => t.trim()).includes(tag))
        return {
          tag,
          n: js.length,
          wins: js.filter((n) => n.result > 0).length,
          avg: avg(js.map((n) => n.result)),
        }
      })
      .sort((a, b) => b.avg - a.avg),
  }
}
