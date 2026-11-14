/**
 * Nhật ký luận điểm: free-form notes plus the prototype's thesis fields (§7.8.7) —
 * điều kiện sai, giá vào / dừng lỗ / mục tiêu, kết quả và bài học khi đóng, dòng thời gian,
 * cảnh báo khi giá chạm điều kiện sai, "AI phản biện" and closed-trade statistics.
 * Everything persists in the workspace journal (account or demo storage).
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearch, useBlocker } from '@tanstack/react-router'
import { AlertTriangle, CircleCheck, Sparkles } from 'lucide-react'
import { useApp, message } from '../../lib/AppProvider'
import { useI18n } from '../../lib/i18n'
import { fmtP, fmtPct, mix, norm } from '../../lib/format'
import type { PartialStockRow as StockRow } from '../../lib/workspace-market'
import { noteSchema, SYMBOL_RE, type JournalNote } from '../../lib/workspace'
import { getJournalRows, getQuotes } from './api'
import { useSymbolSearch } from './TradeForm'
import {
  PageTitle,
  Panel,
  Field,
  Input,
  Select,
  Button,
  ErrorMessage,
  Badge,
  Empty,
  Pct,
  Pill,
} from '../../components/ui'
import {
  critique,
  isBreached,
  journalStats,
  OUTCOMES,
  rewardRisk,
  type Outcome,
} from '../journal/thesis'

const STATUSES: JournalNote['status'][] = ['Đang theo dõi', 'Đã vào lệnh', 'Đã đóng']
const today = () => new Date().toISOString().slice(0, 10)
const newNote = (symbol = ''): JournalNote => ({
  id: crypto.randomUUID(),
  title: '',
  symbol,
  body: '',
  status: 'Đang theo dõi',
  tags: [],
  updatedAt: new Date().toISOString(),
  invalid: '',
  entry: null,
  stop: null,
  target: null,
  outcome: null,
  result: null,
  lesson: '',
  events: [],
})
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v))
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

export function JournalPage() {
  const app = useApp()
  const { lang, t } = useI18n()
  const search = useSearch({ strict: false }) as { symbol?: string }
  const [draft, setDraft] = useState<JournalNote>(() =>
      search.symbol
        ? newNote(search.symbol)
        : app.data.journal[0]
          ? structuredClone(app.data.journal[0])
          : newNote(),
    ),
    [dirty, setDirty] = useState(false),
    [query, setQuery] = useState(''),
    [status, setStatus] = useState(''),
    [error, setError] = useState(''),
    [milestone, setMilestone] = useState(''),
    [showCritique, setShowCritique] = useState(false)
  useBlocker({
    shouldBlockFn: () => dirty && !window.confirm(t('Bỏ các thay đổi chưa lưu?')),
    enableBeforeUnload: dirty,
  })
  useEffect(() => {
    if (!dirty) {
      const saved = app.data.journal.find((n) => n.id === draft.id)
      if (saved) setDraft(structuredClone(saved))
    }
  }, [app.data.journal])
  /* critique rows for the journal's symbols (+ the draft and the ?symbol= search) */
  const [rows, setRows] = useState<StockRow[]>([])
  const [prices, setPrices] = useState<Map<string, number>>(new Map())
  const symbolKey = [
    ...new Set(
      [...app.data.journal.map((n) => n.symbol), draft.symbol, search.symbol].filter(
        (s): s is string => !!s && SYMBOL_RE.test(s),
      ),
    ),
  ]
    .sort()
    .join(',')
  useEffect(() => {
    if (!symbolKey) return setRows([])
    let alive = true
    getJournalRows({ data: { symbols: symbolKey.split(',') } })
      .then((r) => alive && setRows(r.rows))
      .catch((e: unknown) => {
        console.error('journal rows failed', e)
        if (alive) setRows([])
      })
    getQuotes({ data: { symbols: symbolKey.split(',') } })
      .then((q) => alive && setPrices(new Map(q.data.map((x) => [x.symbol, x.price]))))
      .catch((e: unknown) => {
        console.error('journal quotes failed', e)
        if (alive) setPrices(new Map())
      })
    return () => {
      alive = false
    }
  }, [symbolKey])
  const hits = useSymbolSearch(draft.symbol)
  const rowBySymbol = useMemo(() => new Map(rows.map((r) => [r.symbol, r])), [rows])
  // Real last price (snapshot/close via MarketReader), not the simulated live feed.
  const priceOf = (symbol: string) => (symbol ? prices.get(symbol) : undefined)
  const change = <K extends keyof JournalNote>(key: K, value: JournalNote[K]) => {
    setDraft({ ...draft, [key]: value })
    setDirty(true)
  }
  function select(note: JournalNote) {
    if (dirty && !window.confirm(t('Bỏ các thay đổi chưa lưu?'))) return
    setDraft(structuredClone(note))
    setDirty(false)
    setError('')
    setShowCritique(false)
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      const saved = app.data.journal.find((n) => n.id === draft.id)
      const events = [...draft.events]
      // Status changes are written to the timeline automatically.
      if (!saved && !events.length)
        events.push({
          date: today(),
          text: `${t('Ghi luận điểm')}${draft.entry != null ? ` @ ${fmtP(draft.entry)}` : ''}`,
        })
      else if (saved && saved.status !== draft.status)
        events.push({
          date: today(),
          text: `${t('Trạng thái')}: ${t(saved.status)} → ${t(draft.status)}`,
        })
      const closed = draft.status === 'Đã đóng'
      const note = noteSchema.parse({
        ...draft,
        events,
        outcome: closed ? draft.outcome : null,
        result: closed ? draft.result : null,
        updatedAt: new Date().toISOString(),
      })
      await app.save((w) => ({
        ...w,
        journal: w.journal.some((n) => n.id === note.id)
          ? w.journal.map((n) => (n.id === note.id ? note : n))
          : [note, ...w.journal],
      }))
      setDraft(note)
      setDirty(false)
      setError('')
      app.notify(t('Đã lưu ghi chú.'))
    } catch (e) {
      setError(message(e))
    }
  }
  async function remove() {
    if (!window.confirm(t('Xóa ghi chú này?'))) return
    try {
      await app.save((w) => ({ ...w, journal: w.journal.filter((n) => n.id !== draft.id) }))
      setDraft(newNote())
      setDirty(false)
    } catch (e) {
      setError(message(e))
    }
  }
  function addMilestone() {
    const text = milestone.trim()
    if (!text) return
    change('events', [...draft.events, { date: today(), text: text.slice(0, 300) }])
    setMilestone('')
  }
  const filtered = app.data.journal.filter(
    (n) =>
      (!status || n.status === status) &&
      norm([n.title, n.symbol, n.body, ...n.tags].join(' ')).includes(norm(query)),
  )
  const stats = journalStats(app.data.journal)
  const breachedCount = app.data.journal.filter((n) => isBreached(n, priceOf(n.symbol))).length
  const openCount = app.data.journal.filter((n) => n.status !== 'Đã đóng').length
  const savedDraft = app.data.journal.find((n) => n.id === draft.id)
  const draftBreached = !!savedDraft && isBreached(savedDraft, priceOf(savedDraft.symbol))
  const rr = rewardRisk(draft.entry, draft.stop, draft.target)
  const row = draft.symbol ? rowBySymbol.get(draft.symbol) : undefined
  const critiqueItems = critique(row, draft.entry, draft.stop, draft.target, lang)
  const closed = draft.status === 'Đã đóng'
  return (
    <>
      <PageTitle
        eyebrow="Nhật ký luận điểm"
        title={t('Ghi chú luận điểm.')}
        description={t(
          'Viết xuống lý do bạn mua và điều kiện làm luận điểm sai. Horsemoon nhắc khi giá chạm điều kiện đó, và bạn ghi bài học khi đóng vị thế.',
        )}
        action={<Button onClick={() => select(newNote())}>{t('Tạo ghi chú')}</Button>}
      />
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          [
            'TỶ LỆ THẮNG',
            stats.winRate == null ? '—' : `${Math.round(stats.winRate)}%`,
            `${stats.wins} ${t('thắng')} / ${stats.closed} ${t('đã đóng có kết quả')}`,
          ],
          [
            'LÃI TB / LỖ TB',
            stats.closed ? `${fmtPct(stats.avgWin, 1)} / ${fmtPct(stats.avgLoss, 1)}` : '—',
            stats.payoff == null
              ? t('Chưa có lệnh lỗ để so')
              : t('Tỷ lệ {x} : 1').replace('{x}', stats.payoff.toFixed(2)),
          ],
          ['ĐANG MỞ', String(openCount), 'Đang theo dõi hoặc đã vào lệnh'],
          ['CHẠM ĐIỀU KIỆN SAI', String(breachedCount), 'Giá hiện tại ≤ dừng lỗ đã ghi'],
        ].map(([k, v, sub]) => (
          <div key={k} className="hm-panel p-4">
            <div className="eyebrow">{t(k)}</div>
            <div
              className="num mt-2 text-[22px] leading-none"
              style={
                k === 'CHẠM ĐIỀU KIỆN SAI' && breachedCount ? { color: 'var(--coral)' } : undefined
              }
            >
              {v}
            </div>
            <div className="f-mono mt-1.5 text-micro c-subtle">{t(sub)}</div>
          </div>
        ))}
      </div>
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <div>
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            <Input
              aria-label={t('Tìm ghi chú')}
              placeholder={t('Tìm theo tiêu đề, mã, thẻ')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Select
              aria-label={t('Lọc trạng thái')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{t('Mọi trạng thái')}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(s)}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-2">
            {filtered.map((n) => {
              const price = priceOf(n.symbol)
              const breached = isBreached(n, price)
              const pl =
                n.status === 'Đã đóng'
                  ? n.result
                  : n.entry != null && price != null
                    ? (price / n.entry - 1) * 100
                    : null
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => select(n)}
                  aria-current={n.id === draft.id ? 'true' : undefined}
                  className={
                    'block w-full border p-4 text-left transition ' +
                    (n.id === draft.id ? 'border-lime/40 bg-lime/5' : 'border-line bg-panel')
                  }
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="font-heading text-base">{n.title}</span>
                    {pl != null && <Pct v={pl} className="shrink-0 text-[12px]" />}
                  </span>
                  <span className="mt-2 line-clamp-2 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
                    {n.body}
                  </span>
                  <span className="mt-3 flex flex-wrap items-center gap-2">
                    <Badge>{t(n.status)}</Badge>
                    {n.outcome && (
                      <Pill size="sm" color={OUTCOMES[n.outcome].color}>
                        {t(OUTCOMES[n.outcome].label)}
                      </Pill>
                    )}
                    {breached && (
                      <Pill size="sm" color="var(--coral)">
                        {t('CHẠM ĐIỀU KIỆN SAI')}
                      </Pill>
                    )}
                    <span className="font-mono text-xs text-lime">{n.symbol}</span>
                    <span className="text-micro text-subtle">{n.updatedAt.slice(0, 10)}</span>
                  </span>
                </button>
              )
            })}
            {!filtered.length && <Empty>{t('Chưa có ghi chú phù hợp.')}</Empty>}
          </div>
        </div>
        <Panel>
          <form onSubmit={submit} className="space-y-4">
            <p className="font-mono text-micro uppercase text-subtle">
              {savedDraft ? t('Đang sửa') : t('Ghi chú mới')}
              {dirty ? t(' · Chưa lưu') : ''}
            </p>
            {draftBreached && savedDraft && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 text-[13px]"
                style={{
                  background: mix('var(--coral)', 8),
                  border: `1px solid ${mix('var(--coral)', 40)}`,
                }}
              >
                <AlertTriangle size={14} className="mt-0.5 shrink-0 c-coral" aria-hidden />
                <span>
                  {t('Giá')} {savedDraft.symbol} {t('hiện')} {fmtP(priceOf(savedDraft.symbol))}{' '}
                  {t('đã chạm dừng lỗ')} {fmtP(savedDraft.stop)}
                  {savedDraft.invalid ? ` (${savedDraft.invalid.replace(/\.$/, '')})` : ''}.{' '}
                  {t('Theo kế hoạch, luận điểm này đã sai. Cân nhắc đóng vị thế.')}
                </span>
              </div>
            )}
            <Field label={t('Tiêu đề ghi chú')}>
              <Input
                required
                maxLength={140}
                placeholder={t('Ví dụ: FPT / Giữ luận điểm tăng trưởng')}
                value={draft.title}
                onChange={(e) => change('title', e.target.value)}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Mã cổ phiếu')}>
                <Input
                  className="f-mono uppercase"
                  autoComplete="off"
                  list="journal-symbols"
                  maxLength={10}
                  placeholder={t('Không gắn mã')}
                  value={draft.symbol}
                  onChange={(e) => change('symbol', e.target.value.trim().toUpperCase())}
                />
              </Field>
              <datalist id="journal-symbols">
                {hits.map((h) => (
                  <option key={h.symbol} value={h.symbol}>
                    {h.name}
                  </option>
                ))}
              </datalist>
              <Field label={t('Trạng thái')}>
                <Select
                  value={draft.status}
                  onChange={(e) => change('status', e.target.value as JournalNote['status'])}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(s)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label={t('Thẻ (cách nhau bằng dấu phẩy)')}>
              <Input
                placeholder={t('Ví dụ: tăng trưởng, dài hạn')}
                value={draft.tags.join(',')}
                onChange={(e) => change('tags', e.target.value.split(','))}
              />
            </Field>
            {draft.symbol && (
              <Link
                to="/dashboard/stocks/$symbol"
                params={{ symbol: draft.symbol.toLowerCase() }}
                className="block border border-line p-3 text-xs text-lime"
              >
                {t('Bàn phân tích về')} {draft.symbol} →
              </Link>
            )}
            <Field label={t('Nội dung ghi chú')}>
              <textarea
                rows={8}
                placeholder={t(
                  'Ghi luận điểm, điều kiện mua và rủi ro có thể làm thay đổi nhận định...',
                )}
                maxLength={30000}
                value={draft.body}
                onChange={(e) => change('body', e.target.value)}
                className="w-full border border-input bg-background/60 p-3 text-sm leading-relaxed"
              />
            </Field>

            <fieldset className="space-y-4 border-t border-line pt-4">
              <legend className="eyebrow pr-2">{t('Kế hoạch luận điểm')}</legend>
              <Field
                label={t('Điều kiện sai')}
                hint={t('Khi nào bạn thừa nhận luận điểm đã sai, ví dụ: đóng cửa dưới dừng lỗ.')}
              >
                <Input
                  maxLength={500}
                  placeholder={t('Ví dụ: đóng cửa dưới 25.40 hoặc ngành rời pha Khởi sóng')}
                  value={draft.invalid}
                  onChange={(e) => change('invalid', e.target.value)}
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                {(
                  [
                    ['entry', 'Giá vào (nghìn đồng)'],
                    ['stop', 'Dừng lỗ (nghìn đồng)'],
                    ['target', 'Mục tiêu (nghìn đồng)'],
                  ] as const
                ).map(([key, label]) => (
                  <Field key={key} label={t(label)}>
                    <Input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.05"
                      className="num text-right"
                      value={draft[key] ?? ''}
                      onChange={(e) => change(key, numOrNull(e.target.value))}
                    />
                  </Field>
                ))}
              </div>
              <p className="f-mono text-micro c-subtle">
                {rr == null
                  ? t(
                      'R:R hiện ra khi có đủ giá vào, dừng lỗ dưới giá vào và mục tiêu trên giá vào.',
                    )
                  : `R:R = 1:${rr.toFixed(2)}${rr >= 2 ? t(' · đạt mức tối thiểu 1:2') : t(' · dưới 1:2')}`}
              </p>
              {closed && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('Kết quả (%)')}>
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="0.1"
                      min="-100"
                      className="num text-right"
                      value={draft.result ?? ''}
                      onChange={(e) => change('result', numOrNull(e.target.value))}
                    />
                  </Field>
                  <Field label={t('Đánh giá luận điểm')}>
                    <Select
                      value={draft.outcome ?? ''}
                      onChange={(e) =>
                        change('outcome', e.target.value ? (e.target.value as Outcome) : null)
                      }
                    >
                      <option value="">{t('Chưa đánh giá')}</option>
                      {(Object.keys(OUTCOMES) as Outcome[]).map((o) => (
                        <option key={o} value={o}>
                          {t(OUTCOMES[o].label)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}
              {closed && (
                <Field label={t('Bài học rút ra')}>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    placeholder={t('Điều gì đúng, điều gì sai, lần sau làm khác ở đâu?')}
                    value={draft.lesson}
                    onChange={(e) => change('lesson', e.target.value)}
                    className="w-full border border-input bg-background/60 p-3 text-sm leading-relaxed"
                  />
                </Field>
              )}
            </fieldset>

            <ErrorMessage message={error} />
            <div className="flex justify-between gap-3">
              <Button secondary disabled={app.busy || !savedDraft} onClick={() => void remove()}>
                {t('Xóa')}
              </Button>
              <Button type="submit" disabled={app.busy}>
                {t('Lưu thay đổi')}
              </Button>
            </div>
          </form>

          <section className="mt-6 border-t border-line pt-4" aria-labelledby="timeline-h">
            <h3 id="timeline-h" className="eyebrow">
              {t('Dòng thời gian')}
            </h3>
            {draft.events.length ? (
              <ol className="relative mt-3 pl-5">
                <span
                  aria-hidden
                  className="absolute bottom-1 left-[5px] top-1 w-px"
                  style={{ background: 'var(--line)' }}
                />
                {draft.events.map((ev, i) => {
                  const last = i === draft.events.length - 1
                  return (
                    <li key={i} className="relative pb-3 last:pb-0">
                      <span
                        aria-hidden
                        className="bd absolute -left-5 top-[5px] h-[11px] w-[11px]"
                        style={{
                          background: last ? 'var(--lime)' : 'var(--panel)',
                          borderColor: last ? 'var(--lime)' : 'var(--input)',
                        }}
                      />
                      <span className="num mr-2 text-[12px] c-subtle">{ddmm(ev.date)}</span>
                      <span className="text-[13px]">{ev.text}</span>
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="mt-2 text-[13px] c-muted">
                {t('Chưa có mốc nào. Đổi trạng thái sẽ tự ghi một mốc khi lưu.')}
              </p>
            )}
            <div className="mt-3 flex gap-2">
              <Input
                aria-label={t('Mốc mới trên dòng thời gian')}
                placeholder={t('Ví dụ: dời dừng lỗ lên 32.20')}
                maxLength={300}
                value={milestone}
                onChange={(e) => setMilestone(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addMilestone()
                  }
                }}
              />
              <Button secondary small disabled={!milestone.trim()} onClick={addMilestone}>
                {t('Thêm mốc')}
              </Button>
            </div>
          </section>

          <section className="mt-6 border-t border-line pt-4">
            <Button
              secondary
              small
              disabled={!row}
              aria-expanded={showCritique}
              onClick={() => setShowCritique((x) => !x)}
              title={row ? undefined : t('Gắn mã cổ phiếu để AI phản biện')}
            >
              <Sparkles size={12} aria-hidden /> {t('AI phản biện')}
            </Button>
            {!row && (
              <span className="ml-3 text-[12px] c-subtle">
                {t('Gắn mã cổ phiếu để AI phản biện.')}
              </span>
            )}
            {showCritique && row && (
              <div
                className="bd mt-3 p-3"
                style={{ background: 'var(--sidebar-accent)' }}
                aria-live="polite"
              >
                <div className="eyebrow mb-2 inline-flex items-center gap-1.5">
                  <Sparkles size={11} aria-hidden /> {t('AI PHẢN BIỆN')} · {row.symbol}
                </div>
                <ul className="space-y-2">
                  {critiqueItems.map((c) => (
                    <li key={c.k} className="grid grid-cols-[18px_1fr] gap-2 text-[13px]">
                      {c.ok ? (
                        <CircleCheck size={14} className="mt-0.5 c-lime" aria-label={t('Đạt')} />
                      ) : (
                        <AlertTriangle
                          size={14}
                          className="mt-0.5 c-gold"
                          aria-label={t('Cần xem lại')}
                        />
                      )}
                      <span>
                        <span className="c-fg">{c.k}.</span>{' '}
                        <span className="c-muted">{c.text}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="f-mono mt-3 text-micro c-subtle">
                  {t(
                    'Đối chiếu với Bàn phân tích ngày dữ liệu gần nhất. Không phải khuyến nghị đầu tư.',
                  )}
                </p>
              </div>
            )}
          </section>
        </Panel>
      </div>
      {stats.byTag.length > 0 && (
        <Panel
          className="mt-3"
          eyebrow={t('Hiệu quả theo loại luận điểm')}
          title={t('Bạn kiếm tiền tốt nhất với kiểu giao dịch nào')}
          noPad
        >
          <div className="scroll-thin overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Thẻ')}</th>
                  <th className="r">{t('Đã đóng')}</th>
                  <th className="r">{t('Thắng')}</th>
                  <th className="r">{t('Lãi/lỗ TB')}</th>
                  <th>{t('Nhận xét')}</th>
                </tr>
              </thead>
              <tbody>
                {stats.byTag.map((g) => (
                  <tr key={g.tag}>
                    <td>{g.tag}</td>
                    <td className="r num">{g.n}</td>
                    <td className="r num">
                      {g.wins} / {g.n}
                    </td>
                    <td className="r">
                      <Pct v={g.avg} />
                    </td>
                    <td className="!whitespace-normal text-[13px] c-muted">
                      {g.avg > 5
                        ? t('Thế mạnh, ưu tiên kiểu giao dịch này.')
                        : g.avg < 0
                          ? t('Đang thua lỗ, cân nhắc ngừng hoặc đổi quy tắc.')
                          : t('Gần hoà vốn, cần thêm dữ liệu.')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  )
}
