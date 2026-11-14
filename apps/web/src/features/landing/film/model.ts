/** Motion film model (prototype §8.3): 5 scenes × 6 s, built from the landing data. */
import { PHASES, VERDICTS } from '../../../lib/domain'
import { translate } from '../../../lib/i18n'
import { fmtInt, fmtP, fmtPct, hash } from '../../../lib/format'
import type { SectorWave, StockRow } from '../../../lib/market/types'
import { showcaseSector, type LandingData, type Showcase } from '../data'

export const SCENE_LEN = 6
export const FW = 1280
export const FH = 720

export interface FilmChapter {
  id: 'noise' | 'rrg' | 'desk' | 'chart' | 'plan'
  label: string
  cap: [string, string]
}

export interface FilmCtx {
  sc: Showcase
  sector: SectorWave | undefined
  sectors: SectorWave[]
  /** RRG axis domain (symmetric around 100). */
  rrg: { lo: number; span: number }
  /** 32 cells for the noise scene + which indices stay lit. */
  cells: StockRow[]
  keep: number[]
  totalTickers: number
}

export function rrgDomain(sectors: SectorWave[]) {
  let dev = 4
  for (const s of sectors)
    for (const [x, y] of s.tail) dev = Math.max(dev, Math.abs(x - 100), Math.abs(y - 100))
  const half = Math.ceil(dev * 1.1 * 2) / 2
  return { lo: 100 - half, span: half * 2 }
}

export function buildFilmCtx(data: LandingData): FilmCtx {
  const sc = data.showcase
  const cells = data.rows
    .slice()
    .sort((a, b) => hash(a.symbol) - hash(b.symbol))
    .slice(0, 32)
  const scRow = data.rows.find((r) => r.symbol === sc.symbol)
  if (scRow && !cells.includes(scRow)) cells[5] = scRow
  // Lit cells: the showcase + the strongest "Mua sớm" names in the grid (max 4).
  const ranked = cells
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.verdict === 'early')
    .sort(
      (a, b) =>
        (b.r.symbol === sc.symbol ? 1 : 0) - (a.r.symbol === sc.symbol ? 1 : 0) ||
        b.r.early - a.r.early,
    )
  return {
    sc,
    sector: showcaseSector(sc, data.sectors),
    sectors: data.sectors,
    rrg: rrgDomain(data.sectors),
    cells,
    keep: ranked.slice(0, 4).map((x) => x.i),
    totalTickers: data.totalTickers,
  }
}

/** `en` switches captions to English; ids stay the same. */
export function buildFilm(ctx: FilmCtx, en = false): FilmChapter[] {
  const { sc, sector } = ctx
  const plan = sc.plan
  if (en)
    return [
      {
        id: 'noise',
        label: 'Market',
        cap: [
          `${ctx.totalTickers ? `${fmtInt(ctx.totalTickers)} tickers` : 'Every ticker'}. Thousands of signals every minute.`,
          'Most of it is noise. Horsemoon helps you hear the right rhythm.',
        ],
      },
      {
        id: 'rrg',
        label: 'Sector waves',
        cap: [
          'Step 1 · Every sector rotates through four phases, clockwise.',
          sector
            ? `${translate('en', sector.name)} is in the ${translate('en', PHASES[sector.phase].label)} phase: money is flowing in.`
            : 'Money rotates between sectors.',
        ],
      },
      {
        id: 'desk',
        label: 'Analysis desk',
        cap: [
          'Step 2 · Six independent analysts score every ticker.',
          `The lead analyst combines them: ${sc.symbol}, ${VERDICT_EN[sc.verdict]}, convergence ${sc.convergence}.`,
        ],
      },
      {
        id: 'chart',
        label: 'Buy point',
        cap: [
          sc.pivot != null
            ? `Step 3 · Wait for price to clear the ${fmtP(sc.pivot)} pivot on confirming volume.`
            : 'Step 3 · Wait for the base to complete on confirming volume.',
          plan
            ? `Breakout on ${sc.volX.toFixed(2)}× volume, buy zone ${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}.`
            : `Price ${fmtPct(sc.change)} on ${sc.volX.toFixed(2)}× the 20-session average volume.`,
        ],
      },
      {
        id: 'plan',
        label: 'Discipline',
        cap: [
          plan
            ? `Step 4 · Know in advance when you are wrong: stop ${fmtP(plan.stop)}, R:R 1:${plan.rr.toFixed(2)}.`
            : 'Step 4 · Know in advance when you are wrong: always set a stop before you buy.',
          'Sector waves → Leading stocks → Buy point → Discipline.',
        ],
      },
    ]
  return [
    {
      id: 'noise',
      label: 'Thị trường',
      cap: [
        `${ctx.totalTickers ? `${fmtInt(ctx.totalTickers)} mã` : 'Toàn bộ mã'}. Hàng nghìn tín hiệu mỗi phút.`,
        'Phần lớn là tiếng ồn. Horsemoon giúp bạn nghe đúng nhịp.',
      ],
    },
    {
      id: 'rrg',
      label: 'Sóng ngành',
      cap: [
        'Bước 1 · Mỗi ngành xoay vòng qua bốn pha, theo chiều kim đồng hồ.',
        sector
          ? `${sector.name} đang ở pha ${PHASES[sector.phase].label}: dòng tiền đang đến đây.`
          : 'Dòng tiền xoay vòng giữa các ngành.',
      ],
    },
    {
      id: 'desk',
      label: 'Bàn phân tích',
      cap: [
        'Bước 2 · Sáu nhà phân tích độc lập chấm điểm từng mã.',
        `Trưởng phân tích hợp nhất: ${sc.symbol}, ${VERDICTS[sc.verdict].label}, điểm hội tụ ${sc.convergence}.`,
      ],
    },
    {
      id: 'chart',
      label: 'Điểm mua',
      cap: [
        sc.pivot != null
          ? `Bước 3 · Chờ giá vượt pivot ${fmtP(sc.pivot)} với khối lượng xác nhận.`
          : 'Bước 3 · Chờ nền giá hoàn thành với khối lượng xác nhận.',
        plan
          ? `Breakout với khối lượng ${sc.volX.toFixed(2)}×, vùng mua ${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}.`
          : `Giá ${fmtPct(sc.change)} với khối lượng ${sc.volX.toFixed(2)}× trung bình 20 phiên.`,
      ],
    },
    {
      id: 'plan',
      label: 'Kỷ luật',
      cap: [
        plan
          ? `Bước 4 · Biết trước khi nào mình sai: dừng lỗ ${fmtP(plan.stop)}, R:R 1:${plan.rr.toFixed(2)}.`
          : 'Bước 4 · Biết trước khi nào mình sai: luôn có dừng lỗ trước khi mua.',
        'Sóng ngành → Cổ phiếu dẫn dắt → Điểm mua → Kỷ luật.',
      ],
    },
  ]
}

const VERDICT_EN: Record<keyof typeof VERDICTS, string> = {
  early: 'Early buy',
  entry: 'Wait for entry',
  pullback: 'Wait for pullback',
  watch: 'Watch',
  out: 'Stay out',
}
