/**
 * Hỏi AI rule engine (docs/13 D3: no LLM). Runs on the server (server/ai.server.ts) over a context
 * built from real mkt.* rows; the client only renders the AiResponse. Every number in an answer
 * comes from the context (scores_daily, sector_waves, market_regime, ratios_quarterly, prices);
 * when a block has no data the answer says so instead of estimating.
 *
 * Intent is rule-based (`compare`, `fin`, `risk`, `stock`, `market`, `help`) from the symbols
 * in the question and keywords. Deterministic, no network.
 */
import { ANALYSTS, PHASES, VERDICTS, type AnalystKey, type Tier } from '../../lib/domain'
import { fmtP, fmtPct, norm } from '../../lib/format'
import type {
  PartialStockRow as StockRow,
  RegimeLockView,
  SectorView as SectorWave,
} from '../../lib/workspace-market'
import { translate, type Lang } from '../../lib/i18n'
import { asOfDay, holdoutVerdict, type BacktestRow } from '../../lib/market/factor-view'

export type AiMode = 'fast' | 'deep'
export type AiIntent = 'compare' | 'fin' | 'risk' | 'stock' | 'market' | 'factor' | 'help'
export type AiAgent = AnalystKey | 'lead'
export type AiTarget =
  | { page: 'compare'; symbols: string[] }
  | { page: 'stock'; symbol: string }
  | { page: 'sectors' }
  | { page: 'factor-lab' }

export type AiPart =
  | { type: 'p' | 'h' | 'note' | 'lock'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'cta'; label: string; target: AiTarget }
  | { type: 'scores' | 'stock' | 'fin'; t: string }
  | { type: 'cmp'; ts: string[] }
  | { type: 'sectors' }

export interface AiSource {
  l: string
  sub: string
}
/** Latest quarterly ratios from mkt.ratios_quarterly (null fields = not reported). */
export interface FundRatios {
  period: string
  pe: number | null
  pb: number | null
  roe: number | null
  roa: number | null
  eps: number | null
  epsYoY: number | null
  revYoY: number | null
  de: number | null
}
/** What the blocks render; travels with the answer so the client needs no market data. */
export interface AiData {
  rows: StockRow[]
  sectors: SectorWave[]
  fund: Record<string, FundRatios | null>
  asOf: string
}

export interface AiResponse {
  intent: AiIntent
  tickers: string[]
  agents: AiAgent[]
  steps: string[]
  parts: AiPart[]
  sources: AiSource[]
  follow: string[]
  data: AiData
}

/** Read-only view of the market the engine reasons over (built on the server). */
export interface AiContext {
  rows: StockRow[]
  bySymbol: Map<string, StockRow>
  sectors: SectorWave[]
  sectorById: Map<string, SectorWave>
  regime: RegimeLockView | null
  /** Every listed symbol mentioned in the question (mkt.symbols), scored or not. */
  known: Set<string>
  fund: Record<string, FundRatios | null>
  asOf: string
  /** Public factor-backtest metrics (percent), null when the Gateway has none. */
  factors?: { backtests: BacktestRow[]; paper: unknown[]; asOf?: string } | null
  /** The Gateway did not answer (as opposed to having no factor data). */
  factorsDown?: boolean
}

/** Factor / backtest wording, matched on the accent-free question. */
export const isFactorQuestion = (q: string) =>
  /nhan to|factor|tin hieu|backtest|kiem dinh|so giay|paper|hold.?out|walk.?forward/.test(norm(q))

export const AI_SUGGEST = [
  { k: 'PHÂN TÍCH MÃ', q: 'Phân tích HPG' },
  { k: 'SO SÁNH', q: 'So sánh HPG, HSG và NKG' },
  { k: 'BÁO CÁO TÀI CHÍNH', q: 'Chỉ số tài chính của FPT' },
  { k: 'THỊ TRƯỜNG', q: 'Ngành nào đang dẫn sóng tuần này?' },
  { k: 'RỦI RO', q: 'Rủi ro lớn nhất của SSI là gì?' },
  { k: 'SO SÁNH', q: 'SSI hay VCI đáng mua hơn?' },
]

/** Candidate symbols in free text (3–10 capital letters/digits); filter with `known`. */
export function symbolTokens(text: string) {
  return [...new Set(text.toUpperCase().match(/\b[A-Z][A-Z0-9]{2,9}\b/g) ?? [])]
}

const fmtN = (v: number | null, digits = 1, suffix = '') =>
  v == null ? '—' : `${v.toFixed(digits)}${suffix}`

function leadFor(s: StockRow, ctx: AiContext, lang: Lang) {
  const E = lang === 'en'
  const tr = (x: string) => translate(lang, x)
  const sec = ctx.sectorById.get(s.sectorId)
  const scored = s.scores.filter((v) => v != null)
  const pos = scored.filter((v) => v >= 70).length
  const phase = sec ? tr(PHASES[sec.phase].label) : null
  const verdict = tr(VERDICTS[s.verdict].label).toLowerCase()
  const weak = ANALYSTS.map((a, i) => [a, s.scores[i]] as const).filter(
    ([, v]) => v != null && v < 55,
  )
  const unscored = ANALYSTS.filter((_, i) => s.scores[i] == null).map((a) => tr(a.name))
  return {
    summary: E
      ? `${pos} of ${scored.length} scored analysts are at 70+. Stage "${tr(s.stage)}"${phase ? `, ${tr(s.sector)} sector in the ${phase} phase` : ''}. Verdict: ${verdict}.`
      : `${pos} trên ${scored.length} nhà phân tích đã chấm đạt từ 70. Giai đoạn "${s.stage}"${phase ? `, ngành ${s.sector} ở pha ${phase}` : ''}. Kết luận: ${verdict}.`,
    points: [
      E
        ? `Convergence ${s.convergence}/100, early score ${s.early ?? '—'}/100.`
        : `Điểm hội tụ ${s.convergence}/100, Early ${s.early ?? '—'}/100.`,
      s.volX == null
        ? tr('Chưa có dữ liệu khối lượng so với trung bình 20 phiên.')
        : E
          ? `Volume ${s.volX.toFixed(2)}× the 20-session average.`
          : `Khối lượng ${s.volX.toFixed(2)}× trung bình 20 phiên.`,
      s.pivotDist == null
        ? tr('Chưa có nền giá (pivot).')
        : E
          ? `${fmtPct(s.pivotDist, 1)} from the pivot${s.pivot ? ` ${fmtP(s.pivot)}` : ''}.`
          : `Cách pivot ${fmtPct(s.pivotDist, 1)}${s.pivot ? ` (${fmtP(s.pivot)})` : ''}.`,
      !ctx.regime
        ? tr('Chưa có dữ liệu chế độ thị trường.')
        : ctx.regime.exposureLock
          ? E
            ? `Market regime: ${tr(ctx.regime.label)}.`
            : `Chế độ thị trường: ${ctx.regime.label}.`
          : E
            ? `Market regime: ${tr(ctx.regime.label)}, max exposure ${ctx.regime.exposure}%.`
            : `Chế độ thị trường: ${ctx.regime.label}, tỷ trọng tối đa ${ctx.regime.exposure}%.`,
    ],
    weak: weak.map(([a, v]) => `${tr(a.name)} ${v}`),
    unscored,
  }
}

/** One analyst's score sentence; a missing score is said, not shown as 0. */
function scoreLine(s: StockRow, i: number, E: boolean) {
  const v = s.scores[i] as number | null
  const name = ANALYSTS[i].name
  if (v == null)
    return E
      ? `The ${translate('en', name)} analyst has not scored it yet.`
      : `Nhà phân tích ${name} chưa chấm điểm.`
  return E
    ? `The ${translate('en', name)} analyst scores it **${v}/100**.`
    : `Nhà phân tích ${name} chấm **${v}/100**.`
}

const topPeers = (s: StockRow, ctx: AiContext, n = 2) =>
  ctx.rows
    .filter((x) => x.sectorId && x.sectorId === s.sectorId && x.symbol !== s.symbol)
    .slice(0, n)

const scoreSource = (ctx: AiContext, lang: Lang): AiSource => ({
  l: translate(lang, 'Bàn phân tích Horsemoon'),
  sub: `mkt.scores_daily · ${ctx.asOf || '—'}`,
})

export function aiRespond(
  q: string,
  tier: Tier,
  mode: AiMode,
  ctx: AiContext,
  lang: Lang = 'vi',
): AiResponse {
  const E = lang === 'en'
  const tr = (x: string) => translate(lang, x)
  const n = norm(q)
  const mentioned = symbolTokens(q).filter((t) => ctx.known.has(t))
  const ts = mentioned.filter((t) => ctx.bySymbol.has(t))
  const noData = mentioned.filter((t) => !ctx.bySymbol.has(t))
  const deep = mode === 'deep'
  const S = (t: string) => ctx.bySymbol.get(t)!
  const data = (rows: StockRow[], sectors: SectorWave[] = []): AiData => ({
    rows: [...new Map(rows.map((r) => [r.symbol, r])).values()],
    sectors,
    fund: Object.fromEntries(rows.map((r) => [r.symbol, ctx.fund[r.symbol] ?? null])),
    asOf: ctx.asOf,
  })
  const missingNote = noData.length
    ? [
        {
          type: 'note' as const,
          text: E
            ? `No analysis data yet for ${noData.join(', ')}.`
            : `Chưa có dữ liệu phân tích cho ${noData.join(', ')}.`,
        },
      ]
    : []

  let intent: AiIntent = 'help'
  if (
    ts.length >= 2 ||
    (ts.length && /so sanh|doi chieu| vs |hay hon|nen chon|compare|versus|better/.test(` ${n} `))
  )
    intent = 'compare'
  else if (
    ts.length &&
    /bctc|bao cao|tai chinh|doanh thu|loi nhuan|ket qua kinh doanh|quy \d|quy\d|bien loi|chi so|financial|earnings|revenue|profit|q\d|margin|ratio/.test(
      n,
    )
  )
    intent = 'fin'
  else if (ts.length && /rui ro|nguy co|dung lo|risk|stop loss/.test(n)) intent = 'risk'
  else if (ts.length) intent = 'stock'
  else if (!ts.length && isFactorQuestion(q)) intent = 'factor'
  else if (
    !noData.length &&
    /thi truong|vnindex|nganh|song|dong tien|vi mo|market|sector|wave|money flow|macro/.test(n)
  )
    intent = 'market'

  if (intent === 'compare') {
    const base =
      ts.length >= 2 ? ts.slice(0, 4) : [ts[0], ...topPeers(S(ts[0]), ctx).map((x) => x.symbol)]
    const list = base.map(S)
    const ranked = [...list].sort((a, b) => b.convergence - a.convergence)
    const lead = ranked[0]
    return {
      intent,
      tickers: base,
      agents: ['tech', 'fund', 'flow'],
      steps: [
        E
          ? `Identify ${list.length} tickers: ${base.join(', ')}`
          : `Nhận diện ${list.length} mã: ${base.join(', ')}`,
        tr('Lấy điểm 6 nhà phân tích cho từng mã'),
        tr('Xếp hạng theo điểm hội tụ'),
      ],
      parts: [
        {
          type: 'p',
          text: E
            ? `**${base.join(' · ')}** side by side on the six analyst scores. Highest convergence: **${lead.symbol}** (${lead.convergence}/100, ${tr(VERDICTS[lead.verdict].label).toLowerCase()}). [1]`
            : `Đặt **${base.join(' · ')}** cạnh nhau theo điểm 6 nhà phân tích. Hội tụ cao nhất: **${lead.symbol}** (${lead.convergence}/100, ${VERDICTS[lead.verdict].label.toLowerCase()}). [1]`,
        },
        { type: 'cmp', ts: base },
        {
          type: 'list',
          items: ranked.map((s) =>
            E
              ? `**${s.symbol}**: convergence ${s.convergence}, early ${s.early ?? '—'}, ${tr(s.stage)}, ${fmtPct(s.change, 2)} in the latest session.`
              : `**${s.symbol}**: hội tụ ${s.convergence}, Early ${s.early ?? '—'}, ${s.stage}, ${fmtPct(s.change, 2)} phiên gần nhất.`,
          ),
        },
        ...(new Set(list.map((s) => s.sectorId)).size > 1
          ? [
              {
                type: 'note' as const,
                text: tr('Các mã khác ngành nhau, nên so sánh điểm chỉ mang tính tham khảo.'),
              },
            ]
          : []),
        ...missingNote,
        {
          type: 'cta',
          label: tr('Mở bảng so sánh đầy đủ'),
          target: { page: 'compare', symbols: base },
        },
      ],
      sources: [scoreSource(ctx, lang)],
      follow: E
        ? [`Analyze ${lead.symbol}`, `${lead.symbol} financial ratios`]
        : [`Phân tích ${lead.symbol}`, `Chỉ số tài chính của ${lead.symbol}`],
      data: data(list),
    }
  }

  if (intent === 'fin') {
    const s = S(ts[0])
    const f = ctx.fund[s.symbol] ?? null
    return {
      intent,
      tickers: [s.symbol],
      agents: ['fund'],
      steps: [
        E
          ? `Load the latest quarterly ratios · ${s.symbol}`
          : `Tải chỉ số tài chính quý gần nhất · ${s.symbol}`,
        tr('So với điểm Cơ bản của nhà phân tích'),
      ],
      parts: f
        ? [
            {
              type: 'p',
              text: E
                ? `Latest reported quarter for **${s.symbol}**: **${f.period}**. P/E ${fmtN(f.pe)}, P/B ${fmtN(f.pb)}, ROE ${fmtN(f.roe, 1, '%')}. ${scoreLine(s, 1, E)} [1]`
                : `Quý gần nhất của **${s.symbol}**: **${f.period}**. P/E ${fmtN(f.pe)}, P/B ${fmtN(f.pb)}, ROE ${fmtN(f.roe, 1, '%')}. ${scoreLine(s, 1, E)} [1]`,
            },
            { type: 'fin', t: s.symbol },
            {
              type: 'list',
              items: [
                E
                  ? `EPS growth YoY ${fmtN(f.epsYoY, 1, '%')}, revenue YoY ${fmtN(f.revYoY, 1, '%')}.`
                  : `EPS cùng kỳ ${fmtN(f.epsYoY, 1, '%')}, doanh thu cùng kỳ ${fmtN(f.revYoY, 1, '%')}.`,
                E
                  ? `Debt / equity ${fmtN(f.de, 2)}, ROA ${fmtN(f.roa, 1, '%')}.`
                  : `Nợ / vốn chủ ${fmtN(f.de, 2)}, ROA ${fmtN(f.roa, 1, '%')}.`,
              ],
            },
            {
              type: 'cta',
              label: E ? `Open ${s.symbol}` : `Mở ${s.symbol}`,
              target: { page: 'stock', symbol: s.symbol },
            },
          ]
        : [
            {
              type: 'p',
              text: E
                ? `No financial statement data (BCTC) for **${s.symbol}** yet, so I won't estimate it. ${scoreLine(s, 1, E)}`
                : `Chưa có dữ liệu BCTC của **${s.symbol}** nên mình không ước tính. ${scoreLine(s, 1, E)}`,
            },
            {
              type: 'cta',
              label: E ? `Open ${s.symbol}` : `Mở ${s.symbol}`,
              target: { page: 'stock', symbol: s.symbol },
            },
          ],
      sources: f
        ? [
            { l: tr('Chỉ số tài chính quý'), sub: `mkt.ratios_quarterly · ${f.period}` },
            scoreSource(ctx, lang),
          ]
        : [scoreSource(ctx, lang)],
      follow: E
        ? [`Analyze ${s.symbol}`, `What is ${s.symbol}'s biggest risk?`]
        : [`Phân tích ${s.symbol}`, `Rủi ro lớn nhất của ${s.symbol} là gì?`],
      data: data([s]),
    }
  }

  if (intent === 'risk') {
    const s = S(ts[0])
    const v = s.scores[5] as number | null
    const band =
      v == null ? '' : v >= 70 ? 'Rủi ro thấp.' : v >= 45 ? 'Rủi ro trung bình.' : 'Rủi ro cao.'
    return {
      intent,
      tickers: [s.symbol],
      agents: ['risk'],
      steps: [
        E ? `Identify ticker ${s.symbol}` : `Nhận diện mã ${s.symbol}`,
        tr('Đọc điểm nhà phân tích Rủi ro'),
      ],
      parts: [
        {
          type: 'p',
          text:
            v == null
              ? E
                ? `The risk analyst has not scored **${s.symbol}** yet.`
                : `Nhà phân tích Rủi ro chưa chấm **${s.symbol}**.`
              : E
                ? `**${s.symbol}** has a risk score of **${v}/100** (higher is safer). ${tr(band)} [1]`
                : `Điểm rủi ro của **${s.symbol}** là **${v}/100** (càng cao càng an toàn). ${band} [1]`,
        },
        {
          type: 'list',
          items: [
            s.pivotDist == null
              ? tr('Chưa có nền giá (pivot) để đặt điểm dừng lỗ theo nền.')
              : E
                ? `Price is ${fmtPct(s.pivotDist, 1)} from the pivot; a close back under the base invalidates the setup.`
                : `Giá cách pivot ${fmtPct(s.pivotDist, 1)}; đóng cửa lại dưới nền là tín hiệu sai.`,
            E ? `Stage: ${tr(s.stage)}.` : `Giai đoạn: ${s.stage}.`,
          ],
        },
        tier === 'free'
          ? {
              type: 'lock',
              text: E
                ? `The trade plan with stop and size for ${s.symbol} is in the Pro plan.`
                : `Kế hoạch giao dịch (dừng lỗ, tỷ trọng) của ${s.symbol} thuộc gói Pro.`,
            }
          : {
              type: 'cta',
              label: E ? `Open ${s.symbol} trade plan` : `Mở kế hoạch giao dịch ${s.symbol}`,
              target: { page: 'stock', symbol: s.symbol },
            },
      ],
      sources: [scoreSource(ctx, lang)],
      follow: E ? [`Analyze ${s.symbol}`] : [`Phân tích ${s.symbol}`],
      data: data([s]),
    }
  }

  if (intent === 'stock') {
    const s = S(ts[0])
    const lead = leadFor(s, ctx, lang)
    const peers = topPeers(s, ctx)
    return {
      intent,
      tickers: [s.symbol],
      agents: ['lead', 'tech', 'fund', 'flow', 'macro', 'news', 'risk'],
      steps: [
        E ? `Identify ticker ${s.symbol}` : `Nhận diện mã ${s.symbol}`,
        tr('Lấy điểm 6 nhà phân tích'),
        tr('Trưởng phân tích tổng hợp'),
        ...(deep ? [tr('Đối chiếu với ngành và chế độ thị trường')] : []),
      ],
      parts: [
        {
          type: 'p',
          text: E
            ? `**${s.symbol}** ${fmtP(s.price)} (${fmtPct(s.change, 2)}). ${lead.summary} [1]`
            : `**${s.symbol}** ${fmtP(s.price)} (${fmtPct(s.change, 2)}). ${lead.summary} [1]`,
        },
        { type: 'scores', t: s.symbol },
        { type: 'list', items: lead.points },
        ...(lead.weak.length
          ? [
              {
                type: 'note' as const,
                text: (E ? 'Below 55: ' : 'Dưới 55: ') + lead.weak.join(', ') + '.',
              },
            ]
          : []),
        ...(lead.unscored.length
          ? [
              {
                type: 'note' as const,
                text: (E ? 'Not scored yet: ' : 'Chưa có điểm: ') + lead.unscored.join(', ') + '.',
              },
            ]
          : []),
        ...(deep && peers.length
          ? [
              {
                type: 'p' as const,
                text: E
                  ? `**Sector peers:** ${peers.map((p) => `${p.symbol} ${p.convergence}`).join(', ')} (convergence).`
                  : `**Cùng ngành:** ${peers.map((p) => `${p.symbol} ${p.convergence}`).join(', ')} (điểm hội tụ).`,
              },
            ]
          : []),
        { type: 'stock', t: s.symbol },
        ...(tier === 'free'
          ? [{ type: 'lock' as const, text: tr('Kế hoạch giao dịch chi tiết thuộc gói Pro.') }]
          : []),
        ...missingNote,
        {
          type: 'cta',
          label: E ? `Open ${s.symbol}` : `Mở ${s.symbol}`,
          target: { page: 'stock', symbol: s.symbol },
        },
      ],
      sources: [
        scoreSource(ctx, lang),
        ...(ctx.regime
          ? [
              {
                l: tr('Chế độ thị trường Horsemoon'),
                sub: `mkt.market_regime · ${ctx.asOf || '—'}`,
              },
            ]
          : []),
      ],
      follow: E
        ? [
            `${s.symbol} financial ratios`,
            `What is ${s.symbol}'s biggest risk?`,
            ...(peers[0] ? [`Compare ${s.symbol} with ${peers[0].symbol}`] : []),
          ]
        : [
            `Chỉ số tài chính của ${s.symbol}`,
            `Rủi ro lớn nhất của ${s.symbol} là gì?`,
            ...(peers[0] ? [`So sánh ${s.symbol} với ${peers[0].symbol}`] : []),
          ],
      data: data([s, ...peers]),
    }
  }

  if (intent === 'factor') {
    const hold = (ctx.factors?.backtests ?? []).filter((b) => b.kind === 'holdout')
    const pct = (v: number | null) => (v == null ? '—' : fmtPct(v, 1))
    const { trails } = holdoutVerdict(hold)
    return {
      intent,
      tickers: [],
      agents: [],
      steps: [tr('Đọc kết quả kiểm định nhân tố'), tr('So với VNINDEX và danh mục đều')],
      parts: [
        ...(hold.length
          ? [
              {
                type: 'p' as const,
                text: E
                  ? 'Hold-out result of the factor portfolio against equal weight and VNINDEX: [1]'
                  : 'Kết quả hold-out của danh mục nhân tố so với danh mục đều và VNINDEX: [1]',
              },
              {
                type: 'list' as const,
                items: hold.map((b) =>
                  E
                    ? `${b.useRegime ? 'With' : 'Without'} market regime: portfolio **${pct(b.portfolio.totalReturn)}**, equal weight ${pct(b.equalWeight.totalReturn)}, VNINDEX ${pct(b.vnindex.totalReturn)}.`
                    : `${b.useRegime ? 'Có' : 'Không'} chế độ thị trường: danh mục **${pct(b.portfolio.totalReturn)}**, danh mục đều ${pct(b.equalWeight.totalReturn)}, VNINDEX ${pct(b.vnindex.totalReturn)}.`,
                ),
              },
              {
                type: 'p' as const,
                text: trails
                  ? tr('Chưa có lợi thế bền vững: danh mục nhân tố thua VNINDEX trên hold-out.')
                  : tr('Chưa đủ cơ sở kết luận có lợi thế bền vững; cần thêm dữ liệu ngoài mẫu.'),
              },
            ]
          : [
              {
                type: 'note' as const,
                text: ctx.factorsDown
                  ? tr('Máy chủ dữ liệu không phản hồi. Thử lại sau.')
                  : tr('Chưa có dữ liệu kiểm định nhân tố.'),
              },
            ]),
        { type: 'note' as const, text: tr('Không phải khuyến nghị đầu tư.') },
        { type: 'cta' as const, label: tr('Mở Factor Lab'), target: { page: 'factor-lab' } },
      ],
      sources: hold.length
        ? [
            {
              l: 'Factor Lab Horsemoon',
              sub: `mkt.portfolio_backtests · ${asOfDay(ctx.factors?.asOf ?? '') ?? '—'}`,
            },
          ]
        : [],
      follow: [],
      data: data([]),
    }
  }

  if (intent === 'market') {
    const ranked = [...ctx.sectors].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    const leaders = (sec: SectorWave) =>
      ctx.rows
        .filter((x) => x.sectorId === sec.id)
        .slice(0, 3)
        .map((x) => x.symbol)
    const top = ctx.rows.slice(0, 5)
    return {
      intent,
      tickers: [],
      agents: ['macro', 'flow'],
      steps: [
        tr('Đọc chế độ thị trường'),
        tr('Xếp hạng ngành theo sóng'),
        tr('Lọc mã có điểm hội tụ cao'),
      ],
      parts: [
        ctx.regime
          ? {
              type: 'p',
              text: E
                ? `The market is in a **${tr(ctx.regime.label)}** regime (since ${ctx.regime.since} · ${ctx.regime.sessions} sessions)${ctx.regime.exposureLock ? '' : `; suggested max equity exposure **${ctx.regime.exposure}%**`}. [1]`
                : `Thị trường ở chế độ **${ctx.regime.label}** (từ ${ctx.regime.since} · ${ctx.regime.sessions} phiên)${ctx.regime.exposureLock ? '' : `, tỷ trọng cổ phiếu gợi ý tối đa **${ctx.regime.exposure}%**`}. [1]`,
            }
          : { type: 'note', text: tr('Chưa có dữ liệu chế độ thị trường.') },
        ...(ctx.regime?.exposureLock
          ? [
              {
                type: 'lock' as const,
                text: tr('Tỷ trọng cổ phiếu gợi ý theo chế độ thị trường thuộc gói Pro.'),
              },
            ]
          : []),
        ...(ranked.length
          ? [
              { type: 'sectors' as const },
              { type: 'h' as const, text: tr('Ngành dẫn sóng') },
              {
                type: 'list' as const,
                items: ranked
                  .slice(0, 3)
                  .map((x) =>
                    E
                      ? `**${tr(x.name)}**: score ${x.score ?? '—'}, ${tr(PHASES[x.phase].label)} phase. Leaders: ${leaders(x).join(', ') || '—'}.`
                      : `**${x.name}**: điểm ${x.score ?? '—'}, pha ${PHASES[x.phase].label}. Mã dẫn dắt: ${leaders(x).join(', ') || '—'}.`,
                  ),
              },
            ]
          : [{ type: 'note' as const, text: tr('Chưa có dữ liệu sóng ngành.') }]),
        ...(top.length
          ? [
              {
                type: 'p' as const,
                text:
                  (E ? '**Highest convergence:** ' : '**Hội tụ cao nhất:** ') +
                  top.map((x) => `${x.symbol} ${x.convergence}`).join(', ') +
                  '.',
              },
            ]
          : []),
        { type: 'cta', label: tr('Mở Sóng ngành'), target: { page: 'sectors' } },
      ],
      sources: [
        ...(ctx.regime
          ? [
              {
                l: tr('Chế độ thị trường Horsemoon'),
                sub: `mkt.market_regime · ${ctx.asOf || '—'}`,
              },
            ]
          : []),
        { l: tr('RRG ngành · tuần gần nhất'), sub: 'mkt.sector_waves' },
      ],
      follow: top[0] ? [E ? `Analyze ${top[0].symbol}` : `Phân tích ${top[0].symbol}`] : [],
      data: data(top, ranked),
    }
  }

  return {
    intent,
    tickers: [],
    agents: [],
    steps: [tr('Phân tích câu hỏi')],
    parts: [
      ...(noData.length
        ? missingNote
        : [
            {
              type: 'p' as const,
              text: tr(
                'Mình chưa nhận ra mã cổ phiếu trong câu hỏi. Gõ mã (ví dụ **SSI**, **HPG**) hoặc dùng **@** để chọn mã. Mình có thể:',
              ),
            },
          ]),
      {
        type: 'list',
        items: [
          'Phân tích một mã bằng 6 nhà phân tích và kết luận của trưởng phân tích.',
          'So sánh 2–4 mã theo điểm phân tích.',
          'Đọc chỉ số tài chính quý gần nhất.',
          'Đọc thị trường: chế độ, ngành dẫn sóng.',
          'Đọc kết quả kiểm định nhân tố so với VNINDEX.',
        ].map(tr),
      },
    ],
    sources: [],
    follow: AI_SUGGEST.slice(0, 3).map((x) => tr(x.q)),
    data: data([]),
  }
}

/* ------------------------------------------------- streaming cost helpers */
export const partCost = (p: AiPart) =>
  'text' in p ? p.text.length : p.type === 'list' ? p.items.join('').length : 80
export const respCost = (r: AiResponse) => r.parts.reduce((a, p) => a + partCost(p), 0)
