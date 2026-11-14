/**
 * Rendering pieces of the AI workspace (prototype §7.5.3–7.5.4): rich text with
 * citations, the peer metric table, answer blocks and one streamed assistant turn.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { Fragment, useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  Copy,
  CornerDownLeft,
  FileText,
  Minus,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react'
import { HorseMoonMark } from '../../components/shell/Logo'
import { ANALYSTS, VERDICTS } from '../../lib/domain'
import { cx, fmtP, mix, scoreColor } from '../../lib/format'
import { useI18n, useT } from '../../lib/i18n'
import type { StockRow } from '../../lib/market/types'
import {
  Disclaimer,
  Locked,
  Pct,
  PhasePill,
  Pill,
  ScoreBar,
  StagePill,
  VerdictPill,
} from '../../components/ui'
import {
  partCost,
  respCost,
  type AiData,
  type AiPart,
  type AiResponse,
  type AiTarget,
} from './engine'
import type { AiMsg } from './store'

export const prefersReduced = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Navigation helpers shared by the AI pages. */
export function useAiNav() {
  const navigate = useNavigate()
  return {
    stock: (symbol: string) =>
      void navigate({
        to: '/dashboard/stocks/$symbol',
        params: { symbol: symbol.toLowerCase() },
      }),
    compare: (symbols: string[]) =>
      void navigate({ to: '/dashboard/compare', search: { ma: symbols.slice(0, 4).join(',') } }),
    ask: (q: string) => void navigate({ to: '/dashboard/ask-ai', search: { q } }),
    agents: () => void navigate({ to: '/dashboard/agents' }),
    sectors: () => void navigate({ to: '/dashboard/sectors' }),
    factorLab: () => void navigate({ to: '/dashboard/factor-lab' }),
    go(t: AiTarget) {
      if (t.page === 'compare') this.compare(t.symbols)
      else if (t.page === 'stock') this.stock(t.symbol)
      else if (t.page === 'factor-lab') this.factorLab()
      else this.sectors()
    },
  }
}

/** Inline renderer: **bold** and [n] citations. Tolerates half-typed markup while streaming. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|\[\d\])/g).map((seg, i) => {
        if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4)
          return (
            <strong key={i} className="font-medium c-fg">
              {seg.slice(2, -2)}
            </strong>
          )
        if (/^\[\d\]$/.test(seg))
          return (
            <sup
              key={i}
              className="num bd ml-[1px] px-[3px] text-micro c-lime"
              style={{ borderColor: mix('var(--lime)', 40) }}
            >
              {seg.slice(1, -1)}
            </sup>
          )
        return <Fragment key={i}>{seg.replace(/\*\*/g, '')}</Fragment>
      })}
    </>
  )
}

/* ------------------------------------------------------------------ blocks */
export function AIBlock({ p, data }: { p: AiPart; data: AiData }) {
  const t = useT()
  const nav = useAiNav()
  switch (p.type) {
    case 'p':
      return (
        <p className="text-[14px] leading-[1.7] c-muted">
          <RichText text={p.text} />
        </p>
      )
    case 'h':
      return <div className="eyebrow pt-2">{p.text}</div>
    case 'note':
      return (
        <p className="f-mono flex items-start gap-1.5 text-micro c-gold">
          <AlertTriangle size={12} className="mt-[2px] shrink-0" aria-hidden /> {p.text}
        </p>
      )
    case 'list':
      return (
        <ul className="space-y-2">
          {p.items.map((it, i) => (
            <li
              key={i}
              className="grid grid-cols-[16px_1fr] gap-1 text-[14px] leading-[1.65] c-muted"
            >
              <span aria-hidden className="num pt-[3px] text-micro c-lime">
                —
              </span>
              <span>
                <RichText text={it} />
              </span>
            </li>
          ))}
        </ul>
      )
    case 'lock':
      return <Locked variant="block" rows={1} cols={3} benefit={p.text} minH={130} />
    case 'cta':
      return (
        <div>
          <button
            type="button"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            onClick={() => nav.go(p.target)}
          >
            {p.label} <ArrowRight size={12} aria-hidden />
          </button>
        </div>
      )
    case 'scores': {
      const s = data.rows.find((r) => r.symbol === p.t)
      if (!s) return null
      return (
        <div
          className="bd grid grid-cols-3 gap-px sm:grid-cols-6"
          style={{ background: 'var(--line)' }}
        >
          {ANALYSTS.map((a, i) => (
            <div key={a.key} className="bg-panel2 px-2.5 py-2">
              <div className="f-mono truncate text-micro c-subtle">{t(a.name)}</div>
              <div
                className="num mt-0.5 text-[18px]"
                style={{ color: s.scores[i] == null ? undefined : scoreColor(s.scores[i]) }}
              >
                {s.scores[i] ?? '—'}
              </div>
            </div>
          ))}
        </div>
      )
    }
    case 'stock': {
      const s = data.rows.find((r) => r.symbol === p.t)
      if (!s) return null
      const lv = { p: s.price, c: s.change }
      return (
        <button
          type="button"
          className="bd bg-panel2 hv-border flex w-full flex-wrap items-center gap-4 px-4 py-3 text-left transition-colors"
          onClick={() => nav.stock(s.symbol)}
        >
          <span className="f-head text-[26px] leading-none">{s.symbol}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px]">{s.name}</span>
            <span className="mt-1 flex gap-1.5">
              <VerdictPill v={s.verdict} size="sm" />
              <StagePill s={s.stage} size="sm" />
            </span>
          </span>
          <span className="text-right">
            <span className="num block text-[18px]">{fmtP(lv.p)}</span>
            <Pct v={lv.c} className="text-micro" />
          </span>
          <span className="f-mono inline-flex items-center gap-1 text-micro c-lime">
            {t('Mở phân tích')} <ArrowUpRight size={12} aria-hidden />
          </span>
        </button>
      )
    }
    case 'cmp': {
      const list = p.ts
        .map((x) => data.rows.find((r) => r.symbol === x))
        .filter((x): x is StockRow => !!x)
      return (
        <div className="bd scroll-thin overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>{t('Mã')}</th>
                {ANALYSTS.map((a) => (
                  <th key={a.key} className="r">
                    {t(a.name)}
                  </th>
                ))}
                <th className="r">{t('Hội tụ')}</th>
                <th className="r">Early</th>
                <th>{t('Kết luận')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.symbol} className="row-h">
                  <td className="num c-fg">{s.symbol}</td>
                  {s.scores.map((v, i) => (
                    <td
                      key={i}
                      className="r num"
                      style={{ color: v == null ? undefined : scoreColor(v) }}
                    >
                      {v ?? '—'}
                    </td>
                  ))}
                  <td className="r num">{s.convergence}</td>
                  <td className="r num">{s.early}</td>
                  <td className="c-muted">{t(VERDICTS[s.verdict].label)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }
    case 'fin': {
      const f = data.fund[p.t]
      const pct = (v: number | null) => (v == null ? '—' : `${v.toFixed(1)}%`)
      const num = (v: number | null, d = 1) => (v == null ? '—' : v.toFixed(d))
      const cols: [string, string][] = f
        ? [
            ['P/E', num(f.pe)],
            ['P/B', num(f.pb)],
            ['ROE', pct(f.roe)],
            ['ROA', pct(f.roa)],
            [t('EPS cùng kỳ'), pct(f.epsYoY)],
            [t('Doanh thu cùng kỳ'), pct(f.revYoY)],
            ['D/E', num(f.de, 2)],
          ]
        : []
      return (
        <div className="bd scroll-thin overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>{p.t}</th>
                {cols.map(([k]) => (
                  <th key={k} className="r">
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="c-muted">
                  {f ? `${t('Quý')} ${f.period}` : t('Chưa có dữ liệu BCTC')}
                </td>
                {cols.map(([k, v]) => (
                  <td key={k} className="r num">
                    {v}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )
    }
    case 'sectors': {
      const ranked = [...data.sectors].sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, 5)
      return (
        <div className="bd">
          {ranked.map((x) => (
            <button
              type="button"
              key={x.id}
              onClick={() => nav.sectors()}
              className="bd-b row-h flex w-full items-center gap-3 px-3 py-2 text-left last:border-b-0"
            >
              <span className="flex-1 truncate text-[13px]">{t(x.name)}</span>
              <PhasePill p={x.phase} size="sm" />
              {x.score == null ? (
                <span className="num c-subtle">—</span>
              ) : (
                <ScoreBar value={x.score} size="sm" label={`${t('Điểm')} ${t(x.name)}`} />
              )}
            </button>
          ))}
        </div>
      )
    }
  }
}

/** Plain-text version of an answer (for Copy). */
function plainText(parts: AiPart[]) {
  return parts
    .map((p) =>
      'text' in p
        ? p.text.replace(/\*\*/g, '')
        : p.type === 'list'
          ? p.items.map((x) => '— ' + x.replace(/\*\*/g, '')).join('\n')
          : '',
    )
    .filter(Boolean)
    .join('\n\n')
}

/** One assistant turn: agent trace → streamed body → sources & actions. */
export function AIMessage({
  msg,
  resp,
  onDone,
  onAsk,
  stopSignal,
}: {
  msg: AiMsg
  resp: AiResponse
  onDone?: (cut?: number) => void
  onAsk?: ((q: string) => void) | null
  stopSignal: number
}) {
  const { t } = useI18n()
  const total = respCost(resp)
  const [instant] = useState(() => msg.done || prefersReduced())
  const [stepN, setStepN] = useState(instant ? resp.steps.length : 0)
  const [budget, setBudget] = useState(instant ? (msg.cut ?? total) : 0)
  const [traceOpen, setTraceOpen] = useState(!instant)
  const [vote, setVote] = useState<1 | -1 | null>(null)
  const [copied, setCopied] = useState(false)
  const budgetRef = useRef(budget)
  budgetRef.current = budget
  const streaming = !msg.done && !instant
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  useEffect(() => {
    if (!streaming) return
    if (stepN < resp.steps.length) {
      const tm = setTimeout(() => setStepN((x) => x + 1), msg.mode === 'deep' ? 420 : 260)
      return () => clearTimeout(tm)
    }
    if (budget < total) {
      const tm = setTimeout(() => setBudget((b) => Math.min(total, b + 7)), 16)
      return () => clearTimeout(tm)
    }
    setTraceOpen(false)
    doneRef.current?.()
  }, [streaming, stepN, budget, total, resp.steps.length, msg.mode])

  // Reduced motion: the answer appears at once; still mark the turn done.
  useEffect(() => {
    if (instant && !msg.done) doneRef.current?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const firstStop = useRef(stopSignal)
  useEffect(() => {
    if (stopSignal !== firstStop.current && streaming) doneRef.current?.(budgetRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopSignal])

  let rem = budget
  const shown: AiPart[] = []
  for (const p of resp.parts) {
    if (rem <= 0) break
    const c = partCost(p)
    if (p.type === 'p' || p.type === 'h' || p.type === 'note')
      shown.push({ ...p, text: p.text.slice(0, rem) })
    else if (p.type === 'list') {
      let r2 = rem
      const items: string[] = []
      for (const it of p.items) {
        if (r2 <= 0) break
        items.push(it.slice(0, r2))
        r2 -= it.length
      }
      shown.push({ ...p, items })
    } else shown.push(p)
    rem -= c
  }
  const finished = msg.done || (!streaming && budget >= total)
  const thinking = streaming && stepN < resp.steps.length
  const usedAgents = resp.agents
    .map((k) => (k === 'lead' ? 'Trưởng phân tích' : ANALYSTS.find((a) => a.key === k)?.name))
    .filter((x): x is string => !!x)
    .map(t)

  return (
    <article className="grid grid-cols-[28px_1fr] gap-3" aria-busy={streaming}>
      <HorseMoonMark size={28} className="mt-0.5" />
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="f-mono text-micro tracking-[0.12em] c-lime">HORSEMOON AI</span>
          {msg.mode === 'deep' && (
            <Pill size="sm" color="var(--sky)">
              {t('Chuyên sâu')}
            </Pill>
          )}
          {streaming && (
            <span className="f-mono inline-flex items-center gap-1.5 text-micro c-subtle">
              <span className="hm-dot glow-dot inline-block h-[6px] w-[6px]" aria-hidden />{' '}
              {thinking ? t('Đang suy luận') : t('Đang viết')}
            </span>
          )}
        </div>
        <div className="bd bg-panel2">
          <button
            type="button"
            className="f-mono hv-fg flex h-8 w-full items-center gap-2 px-3 text-left text-micro c-muted"
            onClick={() => setTraceOpen((o) => !o)}
            aria-expanded={traceOpen}
          >
            <Bot size={12} aria-hidden className="shrink-0" />
            <span className="truncate">
              {thinking
                ? `${t('Bước')} ${stepN + 1}/${resp.steps.length}: ${resp.steps[stepN]}`
                : `${resp.steps.length} ${t('bước')}${usedAgents.length ? ` · ${usedAgents.length} agent: ${usedAgents.slice(0, 3).join(', ')}${usedAgents.length > 3 ? '…' : ''}` : ''}`}
            </span>
            <ChevronDown
              size={12}
              aria-hidden
              className="ml-auto shrink-0 transition-transform"
              style={{ transform: traceOpen ? 'rotate(180deg)' : 'none' }}
            />
          </button>
          {traceOpen && (
            <ol className="space-y-1 px-3 pb-2.5">
              {resp.steps.map((st, i) => (
                <li
                  key={i}
                  className={cx(
                    'flex items-center gap-2 text-[12px]',
                    i < stepN
                      ? 'c-muted'
                      : i === stepN && streaming
                        ? 'c-fg'
                        : 'opacity-60 c-subtle',
                  )}
                >
                  {i < stepN ? (
                    <Check size={12} className="shrink-0 c-lime" aria-label={t('Xong')} />
                  ) : i === stepN && streaming ? (
                    <RefreshCw
                      size={11}
                      className="shrink-0 animate-spin c-gold"
                      aria-label={t('Đang chạy')}
                    />
                  ) : (
                    <Minus size={12} className="shrink-0" aria-hidden />
                  )}
                  {st}
                </li>
              ))}
            </ol>
          )}
        </div>
        {!thinking && (
          <div className="space-y-3">
            {shown.map((p, i) => (
              <AIBlock key={i} p={p} data={resp.data} />
            ))}
            {streaming && (
              <span
                aria-hidden
                className="bg-lime inline-block h-[14px] w-[7px] animate-pulse align-middle"
              />
            )}
          </div>
        )}
        {msg.cut != null && (
          <p className="f-mono text-micro c-subtle">{t('Đã dừng theo yêu cầu.')}</p>
        )}
        {finished && (
          <>
            {resp.sources.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {resp.sources.map((s, i) => (
                  <span
                    key={i}
                    className="bd inline-flex items-center gap-1.5 px-2 py-1 text-micro c-muted"
                    title={s.sub}
                  >
                    <span className="num text-micro c-lime">{i + 1}</span>
                    <FileText size={11} aria-hidden /> {s.l}
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                aria-label={t('Sao chép câu trả lời')}
                onClick={() => {
                  void navigator.clipboard?.writeText(plainText(resp.parts)).catch(() => {})
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1400)
                }}
              >
                {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}{' '}
                {copied ? t('Đã chép') : t('Chép')}
              </button>
              <button
                type="button"
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'sm' }),
                  vote === 1 && 'c-lime',
                )}
                aria-pressed={vote === 1}
                onClick={() => setVote(vote === 1 ? null : 1)}
                aria-label={t('Hữu ích')}
              >
                <ThumbsUp size={12} aria-hidden />
              </button>
              <button
                type="button"
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'sm' }),
                  vote === -1 && 'c-coral',
                )}
                aria-pressed={vote === -1}
                onClick={() => setVote(vote === -1 ? null : -1)}
                aria-label={t('Chưa hữu ích')}
              >
                <ThumbsDown size={12} aria-hidden />
              </button>
              <Disclaimer className="ml-auto" />
            </div>
            {resp.follow.length > 0 && onAsk && (
              <div className="flex flex-wrap gap-1.5">
                {resp.follow.map((f) => (
                  <button
                    type="button"
                    key={f}
                    className="bd hv-lime hv-border inline-flex h-7 items-center gap-1.5 px-2.5 text-[12px] transition-colors c-muted"
                    onClick={() => onAsk(f)}
                  >
                    <CornerDownLeft size={11} aria-hidden /> {f}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </article>
  )
}
