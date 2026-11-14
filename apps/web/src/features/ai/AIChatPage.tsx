/**
 * Hỏi AI (prototype §7.5.5 `AIChat`): thread history · conversation · context rail.
 * Answers are computed on the server (askAi, over real data); the client shows a pending
 * state, then streams the received answer locally. `?q=` auto-sends once (used by "Hỏi AI"
 * buttons across the app).
 *
 * Tier rules: Free has a daily question quota enforced by the server, fast mode only, no PDF
 * attachment, and never sees plan numbers in answers (engine returns a `lock` part instead).
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowUp,
  AtSign,
  CircleStop,
  GitCompareArrows,
  Lock,
  Paperclip,
  Plus,
  X,
} from 'lucide-react'
import { HorseMoonMark } from '../../components/shell/Logo'
import { ANALYSTS, TIERS } from '../../lib/domain'
import { cx, fmtP } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import {
  ErrorMessage,
  Panel,
  Pct,
  Pill,
  Segmented,
  Skeleton,
  VerdictPill,
  Textarea,
} from '../../components/ui'
import { message } from '../../lib/AppProvider'
import { searchSymbols } from '../workspace/api'
import { askAi } from './api'
import { AIMessage, useAiNav } from './blocks'
import { AI_SUGGEST, type AiAgent, type AiMode } from './engine'
import { useI18n } from '../../lib/i18n'
import { setAi, useAi, type AiMsg, type ChatMsg, type UserMsg } from './store'

type Hit = { symbol: string; name: string }

export function AIChatPage({
  usage: loaded,
  q,
}: {
  usage: { used: number; limit: number | null }
  q?: string
}) {
  const { tier, upgrade } = useHm()
  const { threads, usage: counted } = useAi()
  const { t, lang } = useI18n()
  const nav = useAiNav()
  // The loader runs on every visit and is the fresher number; askAi replies update the store.
  useEffect(() => setAi((s) => ({ ...s, usage: loaded })), [loaded])
  const usage = counted ?? loaded
  const [hits, setHits] = useState<Hit[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [mode, setMode] = useState<AiMode>('fast')
  const [stopSignal, setStopSignal] = useState(0)
  const [attach, setAttach] = useState<string | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const sentQ = useRef<string | null>(null)
  const stick = useRef(true)
  const active = threads.find((t) => t.id === activeId) ?? null
  const busy = !!active?.msgs.some((m) => m.role === 'ai' && !m.done)
  const outOfQuota = usage.limit != null && usage.used >= usage.limit
  const effMode: AiMode = tier === 'free' ? 'fast' : mode

  const patchMsg = (tid: string, key: number, patch: Partial<AiMsg>) =>
    setAi((s) => ({
      ...s,
      threads: s.threads.map((th) =>
        th.id !== tid
          ? th
          : {
              ...th,
              msgs: th.msgs.map((m): ChatMsg =>
                m.role === 'ai' && m.key === key ? { ...m, ...patch } : m,
              ),
            },
      ),
    }))

  const send = useCallback(
    (raw: string) => {
      const question = raw.trim()
      if (!question || outOfQuota) return
      const key = Date.now()
      const userMsg: UserMsg = { role: 'user', text: question, attach }
      const aiMsg: AiMsg = { role: 'ai', q: question, mode: effMode, done: false, key }
      let tid = active?.id
      if (tid) {
        setAi((s) => ({
          ...s,
          threads: s.threads.map((th) =>
            th.id === tid ? { ...th, msgs: [...th.msgs, userMsg, aiMsg] } : th,
          ),
        }))
      } else {
        tid = 'th' + key
        const title = question.length > 44 ? question.slice(0, 42) + '…' : question
        setAi((s) => ({
          ...s,
          threads: [{ id: tid!, title, when: 'Vừa xong', msgs: [userMsg, aiMsg] }, ...s.threads],
        }))
        setActiveId(tid)
      }
      const threadId = tid
      askAi({ data: { q: question, mode: effMode, lang } })
        .then(({ resp, used, limit }) => {
          patchMsg(threadId, key, { resp })
          setAi((s) => ({ ...s, usage: { used, limit } }))
        })
        .catch((e) => patchMsg(threadId, key, { error: message(e), done: true }))
      stick.current = true
      setText('')
      setAttach(null)
    },
    [active, attach, effMode, outOfQuota, lang],
  )

  // ?q= sends once per distinct question (client only), then leaves the URL so a reload or
  // Back does not ask (and spend quota) again.
  const navigate = useNavigate()
  useEffect(() => {
    if (q && sentQ.current !== q) {
      sentQ.current = q
      send(q)
      void navigate({ to: '/dashboard/ask-ai', search: {}, replace: true })
    }
  }, [q, send, navigate])

  const markDone = (tid: string, idx: number) => (cut?: number) =>
    setAi((s) => ({
      ...s,
      threads: s.threads.map((t) =>
        t.id !== tid
          ? t
          : {
              ...t,
              msgs: t.msgs.map((m, i): ChatMsg =>
                i === idx && m.role === 'ai'
                  ? { ...m, done: true, cut: typeof cut === 'number' ? cut : undefined }
                  : m,
              ),
            },
      ),
    }))

  // Follow the stream only while the reader is near the bottom; a new question or thread jumps down.
  useEffect(() => {
    stick.current = true
  }, [activeId])
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (stick.current || el.scrollHeight - el.scrollTop - el.clientHeight < 120)
      el.scrollTop = el.scrollHeight
    stick.current = false
  })

  // @mention autocomplete on the token at the end of the draft (symbols from the server)
  const mentionQ = text.match(/@([A-Za-z0-9]{1,10})$/)?.[1] ?? null
  useEffect(() => {
    if (!mentionQ) return setHits([])
    let alive = true
    const id = setTimeout(() => {
      searchSymbols({ data: { q: mentionQ, limit: 6 } })
        .then((r) => alive && setHits(r))
        .catch(() => alive && setHits([]))
    }, 200)
    return () => {
      alive = false
      clearTimeout(id)
    }
  }, [mentionQ])
  const mention = mentionQ ? hits : null
  const pickMention = (t: string) => {
    setText((x) => x.replace(/@([A-Za-z0-9]{0,10})$/, t + ' '))
    setMentionIdx(0)
    taRef.current?.focus()
  }

  const resps = (active?.msgs ?? []).flatMap((m) => (m.role === 'ai' && m.resp ? [m.resp] : []))
  const convTickers = [...new Set(resps.flatMap((r) => r.tickers))]
  const rows = new Map(resps.flatMap((r) => r.data.rows.map((s) => [s.symbol, s] as const)))
  const lastResp = resps.at(-1) ?? null
  const draftTickers = [
    ...new Set((text.match(/@[A-Za-z0-9]{3,10}/g) ?? []).map((x) => x.slice(1).toUpperCase())),
  ]

  return (
    <>
      <div className="mb-5 flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div>
          <div className="eyebrow">{t('HỎI AI')}</div>
          <h1 className="f-head mt-2 text-[30px] leading-none tracking-[-0.04em] md:text-[38px]">
            {t('Hỏi về mã, ngành, báo cáo.')}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="f-mono text-micro c-subtle">
            {usage.limit != null
              ? lang === 'en'
                ? `${Math.max(0, usage.limit - usage.used)}/${usage.limit} questions left today`
                : `Còn ${Math.max(0, usage.limit - usage.used)}/${usage.limit} câu hôm nay`
              : lang === 'en'
                ? `${TIERS[tier].name} plan · unlimited`
                : `Gói ${TIERS[tier].name} · không giới hạn`}
          </span>
          <button
            type="button"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            onClick={() => setActiveId(null)}
            disabled={!active}
          >
            <Plus size={12} aria-hidden /> {t('Cuộc mới')}
          </button>
        </div>
      </div>

      <div className="grid gap-3 xl:grid-cols-[220px_minmax(0,1fr)_280px]">
        {/* Threads */}
        <nav aria-label={t('Lịch sử hỏi đáp')} className="hm-panel hidden self-start xl:block">
          <div className="eyebrow px-3 pb-2 pt-3">{t('LỊCH SỬ')}</div>
          <ul className="pb-2">
            {threads.map((th) => (
              <li key={th.id}>
                <button
                  type="button"
                  onClick={() => setActiveId(th.id)}
                  aria-current={th.id === activeId ? 'true' : undefined}
                  className={cx(
                    'w-full px-3 py-2 text-left transition-colors',
                    th.id === activeId ? 'c-lime' : 'hv-fg hv-wash c-muted',
                  )}
                  style={
                    th.id === activeId
                      ? {
                          background: 'var(--sidebar-accent)',
                          boxShadow: 'inset 2px 0 0 var(--lime)',
                        }
                      : undefined
                  }
                >
                  <span className="line-clamp-2 block text-[13px] leading-snug">{t(th.title)}</span>
                  <span className="f-mono mt-0.5 block text-micro c-subtle">
                    {t(th.when)} · {th.msgs.filter((m) => m.role === 'user').length} {t('câu')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* Conversation */}
        <section
          className="hm-panel flex h-[calc(100vh-210px)] min-h-[560px] min-w-0 flex-col"
          aria-label={t('Cuộc trò chuyện')}
        >
          <div
            ref={scrollRef}
            className="scroll-thin flex-1 overflow-y-auto px-4 py-5 md:px-6"
            aria-live="polite"
          >
            {!active ? (
              <div className="mx-auto max-w-[720px] pt-4 md:pt-10">
                <HorseMoonMark size={40} />
                <h2 className="f-head mt-4 text-[26px] leading-tight tracking-[-0.04em] md:text-[32px]">
                  {t('Hôm nay bạn muốn soi gì?')}
                </h2>
                <p className="mt-2 max-w-[56ch] text-[14px] c-muted">
                  {t(
                    'Mỗi câu trả lời được tổng hợp bởi 6 nhà phân tích và trưởng phân tích, kèm nguồn dữ liệu.',
                  )}{' '}
                  {t('Gõ')} <span className="num c-fg">@</span> {t('để chọn mã.')}
                </p>
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {AI_SUGGEST.map((s) => (
                    <button
                      type="button"
                      key={s.q}
                      onClick={() => send(t(s.q))}
                      disabled={outOfQuota}
                      className="bd hv-border hv-limebg group p-3 text-left transition-colors"
                    >
                      <div className="f-mono text-micro tracking-[0.12em] c-subtle">{t(s.k)}</div>
                      <div className="ghv-lime mt-1 text-[14px]">{t(s.q)}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-[760px] space-y-7">
                {active.msgs.map((m, i) =>
                  m.role === 'user' ? (
                    <div key={i} className="flex justify-end">
                      <div
                        className="bd max-w-[85%] px-4 py-2.5"
                        style={{ background: 'var(--accent)' }}
                      >
                        <div className="f-mono mb-1 text-right text-micro tracking-[0.12em] c-subtle">
                          {t('BẠN')}
                        </div>
                        <p className="whitespace-pre-wrap text-[14px] leading-relaxed">
                          {t(m.text)}
                        </p>
                        {m.attach && (
                          <div className="f-mono mt-2 inline-flex items-center gap-1.5 text-micro c-muted">
                            <Paperclip size={11} aria-hidden /> {m.attach}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : m.resp ? (
                    <AIMessage
                      key={active.id + i + (m.key ?? '')}
                      msg={m}
                      resp={m.resp}
                      onDone={markDone(active.id, i)}
                      onAsk={busy ? null : send}
                      stopSignal={stopSignal}
                    />
                  ) : m.error ? (
                    <ErrorMessage key={i} message={t(m.error)} />
                  ) : (
                    <div
                      key={i}
                      className="space-y-2"
                      aria-busy="true"
                      aria-label={t('Đang suy luận')}
                    >
                      <Skeleton h={12} w="40%" />
                      <Skeleton h={12} w="75%" />
                    </div>
                  ),
                )}
              </div>
            )}
          </div>

          {/* Composer */}
          <form
            className="bd-t relative p-3 md:p-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy) send(text)
            }}
          >
            {mention && mention.length > 0 && (
              <ul
                role="listbox"
                aria-label={t('Chọn mã')}
                className="bg-pop bd absolute bottom-full left-3 z-20 mb-1 w-[300px]"
              >
                {mention.map((s, i) => (
                  <li key={s.symbol}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={i === mentionIdx}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        pickMention(s.symbol)
                      }}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left"
                      style={
                        i === mentionIdx ? { background: 'rgba(var(--lime-rgb),.08)' } : undefined
                      }
                    >
                      <span className="num w-10 text-[13px] c-fg">{s.symbol}</span>
                      <span className="truncate text-[12px] c-muted">{s.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {(draftTickers.length > 0 || attach) && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {draftTickers.map((x) => (
                  <Pill key={x} size="sm" color="var(--lime)">
                    <AtSign size={9} aria-hidden /> {x}
                  </Pill>
                ))}
                {attach && (
                  <span className="bd f-mono inline-flex h-[22px] items-center gap-1.5 px-2 text-micro c-muted">
                    <Paperclip size={10} aria-hidden /> {attach}
                    <button
                      type="button"
                      aria-label={t('Bỏ tệp đính kèm')}
                      onClick={() => setAttach(null)}
                      className="hv-coral"
                    >
                      <X size={10} aria-hidden />
                    </button>
                  </span>
                )}
              </div>
            )}
            <label className="sr-only" htmlFor="ai-input">
              {t('Câu hỏi cho Horsemoon AI')}
            </label>
            <Textarea
              id="ai-input"
              ref={taRef}
              value={text}
              disabled={outOfQuota}
              onChange={(e) => {
                setText(e.target.value)
                setMentionIdx(0)
              }}
              onKeyDown={(e) => {
                if (mention && mention.length) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setMentionIdx((x) => Math.min(mention.length - 1, x + 1))
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setMentionIdx((x) => Math.max(0, x - 1))
                    return
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault()
                    pickMention(mention[mentionIdx].symbol)
                    return
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (!busy) send(text)
                }
              }}
              rows={2}
              placeholder={
                outOfQuota
                  ? t('Đã hết lượt hỏi hôm nay của gói Free.')
                  : t('Ví dụ: So sánh @HPG với @HSG về biên lợi nhuận…')
              }
              className="!h-auto resize-none py-2.5 text-[14px] leading-relaxed"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                onClick={() => {
                  setText((x) => (x && !x.endsWith(' ') ? x + ' @' : x + '@'))
                  taRef.current?.focus()
                }}
                aria-label={t('Chèn mã cổ phiếu')}
              >
                <AtSign size={12} aria-hidden /> {t('Mã')}
              </button>
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                title={
                  tier === 'free'
                    ? t('Đọc BCTC từ tệp PDF (gói Pro)')
                    : t('Đính kèm BCTC (mô phỏng)')
                }
                onClick={() =>
                  tier === 'free'
                    ? upgrade('pro')
                    : setAttach(`BCTC_Q3_2026_${draftTickers[0] ?? 'SSI'}.pdf`)
                }
              >
                {tier === 'free' ? (
                  <Lock size={11} aria-hidden />
                ) : (
                  <Paperclip size={12} aria-hidden />
                )}{' '}
                {t('BCTC PDF')}
              </button>
              <Segmented<AiMode>
                size="sm"
                label={t('Chế độ trả lời')}
                value={effMode}
                onChange={setMode}
                options={[
                  { v: 'fast', l: t('Nhanh') },
                  {
                    v: 'deep',
                    l: t('Chuyên sâu'),
                    locked: tier === 'free',
                    lockNote: t('Gói Pro'),
                  },
                ]}
              />
              <span className="ml-auto" />
              {busy ? (
                <button
                  type="button"
                  className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                  onClick={() => setStopSignal((x) => x + 1)}
                >
                  <CircleStop size={13} aria-hidden /> {t('Dừng')}
                </button>
              ) : (
                <button
                  type="submit"
                  className={cn(buttonVariants({ size: 'sm' }))}
                  disabled={!text.trim() || outOfQuota}
                  aria-label={t('Gửi câu hỏi')}
                >
                  <ArrowUp size={13} aria-hidden /> {t('Gửi')}
                </button>
              )}
            </div>
            {outOfQuota && (
              <p className="mt-2 text-[12px] c-muted">
                {lang === 'en'
                  ? `The Free plan has ${usage.limit} questions a day.`
                  : `Gói Free có ${usage.limit} câu hỏi mỗi ngày.`}{' '}
                <button
                  type="button"
                  className="hover:underline c-lime"
                  onClick={() => upgrade('pro')}
                >
                  {t('Nâng cấp Pro')}
                </button>{' '}
                {t('để hỏi không giới hạn và dùng chế độ Chuyên sâu.')}
              </p>
            )}
          </form>
        </section>

        {/* Context rail */}
        <aside className="min-w-0 space-y-3" aria-label={t('Ngữ cảnh')}>
          <Panel
            eyebrow={t('NGỮ CẢNH')}
            title={
              convTickers.length ? `${convTickers.length} ${t('mã đang bàn')}` : t('Chưa có mã')
            }
            bodyClass="!pt-3"
          >
            {convTickers.length ? (
              <>
                <ul className="-mx-1">
                  {convTickers.map((tk) => {
                    const s = rows.get(tk)
                    if (!s) return null
                    const lv = { p: s.price, c: s.change }
                    return (
                      <li key={tk}>
                        <button
                          type="button"
                          className="row-h flex w-full items-center gap-2 px-1 py-1.5 text-left"
                          onClick={() => nav.stock(tk)}
                        >
                          <span className="num w-10 text-[13px]">{tk}</span>
                          <VerdictPill v={s.verdict} size="sm" />
                          <span className="ml-auto text-right">
                            <span className="num block text-[12px]">{fmtP(lv.p)}</span>
                            <Pct v={lv.c} className="text-micro" />
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {convTickers.length >= 2 && (
                  <button
                    type="button"
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'sm' }),
                      'mt-3 w-full',
                    )}
                    onClick={() => nav.compare(convTickers)}
                  >
                    <GitCompareArrows size={12} aria-hidden /> {t('So sánh các mã này')}
                  </button>
                )}
              </>
            ) : (
              <p className="text-[13px] c-muted">
                {t('Mã bạn nhắc tới sẽ hiện ở đây, kèm giá và kết luận mới nhất.')}
              </p>
            )}
          </Panel>
          {lastResp && lastResp.sources.length > 0 && (
            <Panel eyebrow={t('NGUỒN')} title={t('Dữ liệu đã dùng')} bodyClass="!pt-3">
              <ol className="space-y-2.5">
                {lastResp.sources.map((s, i) => (
                  <li key={i} className="grid grid-cols-[18px_1fr] gap-1">
                    <span className="num pt-[2px] text-micro c-lime">{i + 1}</span>
                    <span>
                      <span className="block text-[13px]">{s.l}</span>
                      <span className="f-mono block text-micro c-subtle">{s.sub}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </Panel>
          )}
          <Panel
            eyebrow="AGENTS"
            title={t('Đội trả lời')}
            bodyClass="!pt-3"
            right={
              <button
                type="button"
                className="f-mono hover:underline text-micro c-lime"
                onClick={() => nav.agents()}
              >
                {t('Quản lý')}
              </button>
            }
          >
            <ul className="space-y-1.5">
              {[{ key: 'lead', name: 'Trưởng phân tích' }, ...ANALYSTS].map((a) => {
                const on = lastResp ? lastResp.agents.includes(a.key as AiAgent) : false
                return (
                  <li
                    key={a.key}
                    className={cx('flex items-center gap-2 text-[13px]', on ? 'c-fg' : 'c-subtle')}
                  >
                    <span
                      aria-hidden
                      className={cx('hm-dot inline-block h-[6px] w-[6px]', on && 'glow-dot')}
                      style={on ? undefined : { background: 'rgba(var(--hl),.2)' }}
                    />
                    {t(a.name)}
                    {on && (
                      <span className="f-mono ml-auto text-micro c-lime">{t('đã tham gia')}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </Panel>
        </aside>
      </div>
    </>
  )
}
