/**
 * Agents (prototype §7.5.6): user-configured agents that read prices, BCTC, news and
 * flows on a schedule or an event and store a short conclusion. Read-only — agents never
 * place orders. Agents, schedules and the run log live on the server (agents-api.ts); a
 * run is the Hỏi AI engine answering a template question over real data.
 *
 * Tier rules: concurrent active agents Free 1 · Pro 5 · Max 20 (enforced by the server);
 * delivery channels per tier, only Email is delivered for now.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { createElement, useEffect, useState, type ComponentType } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import {
  Activity,
  CalendarClock,
  Captions,
  Check,
  CircleCheck,
  Database,
  FileText,
  FlaskConical,
  GitCompareArrows,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
  type LucideProps,
  Trash2,
} from 'lucide-react'
import { ALL_CHANNELS, ANALYSTS, TIERS, type Tier } from '../../lib/domain'
import { cx, mix } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import {
  Dialog,
  Disclaimer,
  EmptyState,
  ErrorMessage,
  Field,
  PageTitle,
  Panel,
  Pill,
  Skeleton,
  Switch,
  Input,
  Select,
  Textarea,
} from '../../components/ui'
import { AIMessage, useAiNav } from './blocks'
import { message } from '../../lib/AppProvider'
import { useI18n, useT } from '../../lib/i18n'
import type { AgentTplId, Channel } from '../../lib/workspace'
import { searchSymbols } from '../workspace/api'
import {
  createAgentFn,
  deleteAgentFn,
  getAgentsPage,
  runAgentNowFn,
  toggleAgentFn,
  type AgentRunView,
  type AgentView,
} from './agents-api'

type Icon = ComponentType<LucideProps>
interface AgentTpl {
  id: AgentTplId
  name: string
  icon: Icon
  desc: string
  trigger: 'event' | 'schedule'
  when: string
  tools: string[]
}
const AGENT_TPL: AgentTpl[] = [
  {
    id: 'fin',
    name: 'Đọc BCTC',
    icon: FileText,
    desc: 'Khi doanh nghiệp công bố BCTC: tóm tắt kết quả, so cùng kỳ và kế hoạch, đánh dấu khoản bất thường.',
    trigger: 'event',
    when: 'on:financials',
    tools: ['BCTC', 'Giá'],
  },
  {
    id: 'peer',
    name: 'So sánh ngang hàng',
    icon: GitCompareArrows,
    desc: 'Mỗi tuần xếp hạng các mã cùng ngành theo tăng trưởng, biên lợi nhuận và định giá.',
    trigger: 'schedule',
    when: 'weekdays@08:00',
    tools: ['BCTC', 'Giá'],
  },
  {
    id: 'news',
    name: 'Theo dõi tin',
    icon: Captions,
    desc: 'Lọc tin tác động cao tới mã của bạn, chấm cảm xúc và mức ảnh hưởng tới luận điểm.',
    trigger: 'event',
    when: 'on:news',
    tools: ['Tin tức'],
  },
  {
    id: 'thesis',
    name: 'Gác cổng luận điểm',
    icon: ShieldCheck,
    desc: 'Cuối mỗi phiên kiểm tra điều kiện sai trong Nhật ký luận điểm; báo ngay khi bị vi phạm.',
    trigger: 'schedule',
    when: 'daily@15:05',
    tools: ['Giá', 'Nhật ký'],
  },
  {
    id: 'flow',
    name: 'Dòng tiền tổ chức',
    icon: Activity,
    desc: 'Phát hiện chuỗi mua/bán ròng bất thường của khối ngoại và tự doanh.',
    trigger: 'schedule',
    when: 'daily@15:10',
    tools: ['Dòng tiền'],
  },
  {
    id: 'brief',
    name: 'Báo cáo sáng',
    icon: Sun,
    desc: 'Trước giờ mở cửa: tóm tắt thị trường, ngành dẫn sóng và watchlist, nêu một việc cần làm.',
    trigger: 'schedule',
    when: 'weekdays@08:15',
    tools: ['Giá', 'Tin tức', 'Dòng tiền'],
  },
  {
    id: 'factor',
    name: 'Theo dõi nhân tố',
    icon: FlaskConical,
    desc: 'Mỗi sáng: kết quả kiểm định nhân tố trên tập giữ lại so với rổ đều và VNINDEX, kèm lời nhắc đây không phải khuyến nghị.',
    trigger: 'schedule',
    when: 'weekdays@08:20',
    tools: ['Backtest'],
  },
]
const TPL = Object.fromEntries(AGENT_TPL.map((t) => [t.id, t])) as Record<AgentTplId, AgentTpl>
const AGENT_LIMIT: Record<Tier, number> = { free: 1, pro: 5, max: 20 }
const RUN_STATUS: Record<AgentRunView['status'], { l: string; c: string; icon: Icon }> = {
  ok: { l: 'Hoàn tất', c: 'var(--lime)', icon: CircleCheck },
  failed: { l: 'Lỗi', c: 'var(--coral)', icon: X },
  running: { l: 'Đang chạy', c: 'var(--sky)', icon: RefreshCw },
}
const SCHEDULES = [
  'weekdays@08:15',
  'weekdays@08:00',
  'daily@15:05',
  'daily@15:10',
  'daily@15:30',
  'on:news',
  'on:financials',
]
/** Vietnamese label of a schedule string (server/schedule.ts SCHEDULE_RE). */
const scheduleLabel = (t: (k: string) => string, sch: string) =>
  sch === 'on:news'
    ? t('Khi có tin mới')
    : sch === 'on:financials'
      ? t('Khi công bố BCTC')
      : sch.startsWith('weekdays@')
        ? `${t('T2–T6')} ${sch.slice(9)}`
        : `${t('Hằng ngày')} ${sch.slice(6)}`
const fmtWhen = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour12: false,
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'
/** One-line summary of a run: the error, or the first paragraph of the stored answer. */
const runSummary = (t: (k: string) => string, r: AgentRunView) => {
  if (r.error) return t(r.error)
  for (const p of r.result?.parts ?? []) {
    if (p.type === 'p') return p.text.replace(/\*\*|\[\d\]/g, '')
    if (p.type === 'list' && p.items[0]) return p.items[0].replace(/\*\*|\[\d\]/g, '')
  }
  return '—'
}

interface AgentDraft {
  tpl: AgentTplId
  name: string
  goal: string
  tickers: string[]
  when: string
  channels: string[]
}

function TickerPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const t = useT()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<{ symbol: string; name: string }[]>([])
  useEffect(() => {
    const k = q.trim()
    if (!k) return setHits([])
    let alive = true
    const id = setTimeout(() => {
      searchSymbols({ data: { q: k, limit: 6 } })
        .then((r) => alive && setHits(r))
        .catch(() => alive && setHits([]))
    }, 250)
    return () => {
      alive = false
      clearTimeout(id)
    }
  }, [q])
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap gap-1">
        {value.map((x) => (
          <span
            key={x}
            className="num bd inline-flex items-center gap-1 px-1.5 py-[1px] text-micro"
          >
            {x}
            <button
              type="button"
              aria-label={`${t('Bỏ')} ${x}`}
              onClick={() => onChange(value.filter((v) => v !== x))}
            >
              <X size={10} aria-hidden />
            </button>
          </span>
        ))}
      </div>
      <Input
        className="num"
        value={q}
        maxLength={10}
        autoComplete="off"
        placeholder={t('Tìm mã…')}
        onChange={(e) => setQ(e.target.value.toUpperCase())}
      />
      {hits.length > 0 && (
        <ul className="bd mt-1">
          {hits
            .filter((h) => !value.includes(h.symbol))
            .map((h) => (
              <li key={h.symbol}>
                <button
                  type="button"
                  className="row-h flex w-full items-center gap-3 px-3 py-1.5 text-left"
                  onClick={() => {
                    onChange([...value, h.symbol])
                    setQ('')
                  }}
                >
                  <span className="num w-12 text-[13px] c-fg">{h.symbol}</span>
                  <span className="truncate text-[12px] c-muted">{h.name}</span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  )
}

function AgentDialog({
  open,
  tplId,
  onClose,
  onSave,
}: {
  open: boolean
  tplId: AgentTplId | null
  onClose: () => void
  onSave: (f: AgentDraft) => Promise<void>
}) {
  const { tier } = useHm()
  const t = useT()
  const [f, setF] = useState<AgentDraft | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const tp = (tplId && TPL[tplId]) || AGENT_TPL[0]
    setErr('')
    setF({
      tpl: tp.id,
      name: t(tp.name),
      goal: t(tp.desc),
      tickers: [],
      when: tp.when,
      channels: ['Email'],
    })
  }, [open, tplId, t])
  if (!open || !f) return null
  const tpl = TPL[f.tpl]
  const set = <K extends keyof AgentDraft>(k: K, v: AgentDraft[K]) =>
    setF((x) => (x ? { ...x, [k]: v } : x))
  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={t('AGENT MỚI')}
      title={t('Giao việc cho một agent')}
      width={560}
      footer={
        <>
          <button
            type="button"
            className={cn(buttonVariants({ variant: 'ghost' }))}
            onClick={onClose}
          >
            {t('Huỷ')}
          </button>
          <button
            type="button"
            className={cn(buttonVariants())}
            disabled={!f.name.trim() || !f.tickers.length || busy}
            onClick={() => {
              setBusy(true)
              onSave(f)
                .catch((e) => setErr(message(e)))
                .finally(() => setBusy(false))
            }}
          >
            <Check size={13} aria-hidden /> {t('Lưu & bật')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorMessage message={t(err)} />
        <Field label={t('Mẫu')}>
          <Select
            value={f.tpl}
            onChange={(e) => {
              const tp = TPL[e.target.value as AgentTplId]
              setF((x) =>
                x ? { ...x, tpl: tp.id, name: t(tp.name), goal: t(tp.desc), when: tp.when } : x,
              )
            }}
          >
            {AGENT_TPL.map((tp) => (
              <option key={tp.id} value={tp.id}>
                {t(tp.name)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Tên agent')}>
          <Input value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field
          label={t('Nhiệm vụ')}
          hint={t('Viết như giao việc cho một chuyên viên: cần đọc gì, so với gì, khi nào báo.')}
        >
          <Textarea
            className="!h-auto resize-none py-2 leading-relaxed"
            rows={3}
            value={f.goal}
            onChange={(e) => set('goal', e.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Mã theo dõi')} hint={`${f.tickers.length} ${t('mã')}`}>
            <TickerPicker value={f.tickers} onChange={(v) => set('tickers', v)} />
          </Field>
          <Field label={tpl.trigger === 'event' ? t('Kích hoạt khi') : t('Lịch chạy')}>
            <Select value={f.when} onChange={(e) => set('when', e.target.value)}>
              {SCHEDULES.map((v) => (
                <option key={v} value={v}>
                  {scheduleLabel(t, v)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <fieldset>
          <legend className="f-mono text-micro uppercase tracking-[0.12em] c-subtle">
            {t('Kênh nhận kết quả')}
          </legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {ALL_CHANNELS.map((c) => {
              const allowed = TIERS[tier].channels.includes(c) && c === 'Email'
              return (
                <label
                  key={c}
                  className={cx(
                    'inline-flex items-center gap-2 text-[13px]',
                    !allowed && 'opacity-50',
                  )}
                  title={
                    allowed
                      ? undefined
                      : c === 'Email'
                        ? t('Cần nâng cấp gói')
                        : t('Chưa hỗ trợ gửi qua kênh này')
                  }
                >
                  <input
                    type="checkbox"
                    disabled={!allowed}
                    checked={f.channels.includes(c)}
                    onChange={(e) =>
                      set(
                        'channels',
                        e.target.checked ? [...f.channels, c] : f.channels.filter((x) => x !== c),
                      )
                    }
                  />
                  {c} {!allowed && <Lock size={10} aria-label={t('Bị khoá')} />}
                </label>
              )
            })}
          </div>
          <p className="mt-1.5 text-[12px] c-subtle">
            {t('Hiện chỉ gửi kết quả qua Email; các kênh khác sẽ sớm có.')}
          </p>
        </fieldset>
        <div className="bd bg-panel2 flex flex-wrap items-center gap-2 px-3 py-2.5">
          <span className="f-mono text-micro c-subtle">{t('CÔNG CỤ')}</span>
          {tpl.tools.map((x) => (
            <Pill key={x} size="sm">
              <Database size={9} aria-hidden /> {t(x)}
            </Pill>
          ))}
          <span className="ml-auto text-[12px] c-muted">
            {t('Agent chỉ đọc dữ liệu và không đặt lệnh.')}
          </span>
        </div>
      </div>
    </Dialog>
  )
}

export function AgentsPage({ data }: { data: Awaited<ReturnType<typeof getAgentsPage>> }) {
  const { tier, upgrade } = useHm()
  const { t, lang } = useI18n()
  const router = useRouter()
  const { agents, runs } = data
  const [running, setRunning] = useState<string[]>([])
  const [error, setError] = useState('')
  const nav = useAiNav()
  const [dlg, setDlg] = useState<AgentTplId | null>(null)
  const [view, setView] = useState<number | null>(null)
  const limit = AGENT_LIMIT[tier]
  const activeN = agents.filter((a) => a.enabled).length

  if (!data.signedIn)
    return (
      <>
        <PageTitle eyebrow="Agents" title={t('Giao việc, để agent canh.')} />
        <EmptyState
          title={t('Đăng nhập để tạo agent')}
          desc={t('Agent được lưu theo tài khoản và chạy theo lịch trên máy chủ.')}
          action={
            <Link to="/sign-in" className={cn(buttonVariants())}>
              {t('Đăng nhập')}
            </Link>
          }
        />
      </>
    )

  const act = async <T,>(fn: () => Promise<T>) => {
    try {
      const r = await fn()
      setError('')
      await router.invalidate()
      return r
    } catch (e) {
      setError(message(e))
    }
  }
  const toggle = (a: AgentView, enabled: boolean) =>
    void act(() => toggleAgentFn({ data: { id: a.id, enabled } }))
  const runNow = async (a: AgentView) => {
    setRunning((r) => [...r, a.id])
    const out = await act(() => runAgentNowFn({ data: { id: a.id, lang } }))
    setRunning((r) => r.filter((x) => x !== a.id))
    if (out) setView(out.run.id)
  }
  const remove = (a: AgentView) => void act(() => deleteAgentFn({ data: { id: a.id } }))
  const save = async (f: AgentDraft) => {
    await createAgentFn({
      data: {
        template: f.tpl,
        name: f.name.trim(),
        goal: f.goal,
        tickers: f.tickers,
        schedule: f.when,
        channels: f.channels as Channel[],
        lang,
      },
    })
    setDlg(null)
    setError('')
    await router.invalidate()
  }
  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? '—'
  const lastRun = (id: string) => runs.find((r) => r.agentId === id)
  const viewRun = runs.find((r) => r.id === view)

  return (
    <>
      <PageTitle
        eyebrow="Agents"
        title={t('Giao việc, để agent canh.')}
        desc={t(
          'Agent đọc giá, BCTC, tin tức và dòng tiền theo lịch hoặc theo sự kiện, rồi gửi kết luận ngắn qua kênh bạn chọn. Agent chỉ đọc dữ liệu và không bao giờ đặt lệnh.',
        )}
        right={
          <button type="button" className={cn(buttonVariants())} onClick={() => setDlg('fin')}>
            <Plus size={13} aria-hidden /> {t('Tạo agent')}
          </button>
        }
      />
      {error && (
        <div className="mb-3">
          <ErrorMessage message={t(error)} />
        </div>
      )}
      <div className="grid grid-cols-12 gap-3">
        {[
          [t('AGENT HOẠT ĐỘNG'), `${activeN}`, `/ ${limit} ${t('của gói')} ${TIERS[tier].name}`],
          [t('LƯỢT CHẠY GẦN ĐÂY'), `${runs.length}`, t('lịch + sự kiện + thủ công')],
          [
            t('CẦN XEM LẠI'),
            `${runs.filter((r) => r.status === 'failed').length}`,
            t('lượt chạy lỗi'),
          ],
        ].map(([k, v, sub]) => (
          <div key={k} className="hm-panel col-span-6 p-4 lg:col-span-4">
            <div className="eyebrow">{k}</div>
            <div className="num mt-2 text-[30px] leading-none">{v}</div>
            <div className="f-mono mt-1.5 text-micro c-subtle">{sub}</div>
          </div>
        ))}

        {activeN >= limit && tier !== 'max' && (
          <div
            className="bd col-span-12 flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]"
            style={{ background: mix('var(--gold)', 7) }}
          >
            <Lock size={13} className="c-gold" aria-hidden />
            <span>
              {lang === 'en'
                ? `The ${TIERS[tier].name} plan runs up to ${limit} agent${limit > 1 ? 's' : ''} at once.`
                : `Gói ${TIERS[tier].name} chạy tối đa ${limit} agent cùng lúc.`}
            </span>
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'ml-auto')}
              onClick={() => upgrade(tier === 'free' ? 'pro' : 'max')}
            >
              {t(tier === 'free' ? 'Nâng cấp Pro' : 'Nâng cấp Max')}
            </button>
          </div>
        )}

        <div className="col-span-12 grid gap-3 md:grid-cols-2">
          {agents.length === 0 && (
            <div className="hm-panel col-span-full p-4 text-[13px] c-muted">
              {t('Chưa có agent nào. Chọn một mẫu bên dưới để bắt đầu.')}
            </div>
          )}
          {agents.map((a) => {
            const tpl = TPL[a.template]
            const st = running.includes(a.id) ? 'run' : a.enabled ? 'on' : 'off'
            const last = lastRun(a.id)
            return (
              <article
                key={a.id}
                className={cx(
                  'hm-panel flex flex-col gap-3 p-4 md:p-5',
                  running.includes(a.id) && 'hm-glow',
                )}
                aria-label={a.name}
              >
                <header className="flex items-start gap-3">
                  <span
                    className="bd inline-flex h-9 w-9 shrink-0 items-center justify-center"
                    style={{ color: a.enabled ? 'var(--lime)' : 'var(--subtle)' }}
                    aria-hidden
                  >
                    {createElement(tpl.icon, { size: 16 })}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="f-head text-[18px] leading-tight tracking-[-0.04em]">
                        {a.name}
                      </h3>
                      <Pill
                        size="sm"
                        color={
                          st === 'run'
                            ? 'var(--sky)'
                            : st === 'on'
                              ? 'var(--lime)'
                              : 'var(--subtle)'
                        }
                      >
                        {st === 'run'
                          ? t('Đang chạy…')
                          : st === 'on'
                            ? t('Hoạt động')
                            : t('Tạm dừng')}
                      </Pill>
                    </div>
                    <div className="f-mono mt-1 text-micro c-subtle">
                      {t(tpl.name)} · {t('lần cuối')}{' '}
                      {last ? fmtWhen(last.startedAt) : t('Chưa chạy')}
                    </div>
                  </div>
                  <Switch
                    on={a.enabled}
                    onChange={(v) => toggle(a, v)}
                    label={`${t('Bật/tắt')} ${a.name}`}
                  />
                </header>
                <p className="text-[13px] leading-relaxed c-muted">{a.goal}</p>
                <dl className="grid grid-cols-[88px_1fr] gap-y-1.5 text-[12px]">
                  <dt className="f-mono pt-[2px] text-micro c-subtle">{t('KÍCH HOẠT')}</dt>
                  <dd className="inline-flex items-center gap-1.5">
                    <CalendarClock size={12} className="c-subtle" aria-hidden />{' '}
                    {scheduleLabel(t, a.schedule)}
                  </dd>
                  <dt className="f-mono pt-[2px] text-micro c-subtle">{t('LẦN CHẠY TỚI')}</dt>
                  <dd className="c-muted">
                    {a.enabled && a.nextRunAt ? fmtWhen(a.nextRunAt) : t('Theo sự kiện / tạm dừng')}
                  </dd>
                  <dt className="f-mono pt-[3px] text-micro c-subtle">{t('MÃ')}</dt>
                  <dd className="flex flex-wrap gap-1">
                    {a.tickers.map((x) => (
                      <button
                        type="button"
                        key={x}
                        onClick={() => nav.stock(x)}
                        className="num bd hv-lime hv-border px-1.5 py-[1px] text-micro"
                      >
                        {x}
                      </button>
                    ))}
                  </dd>
                  <dt className="f-mono pt-[2px] text-micro c-subtle">{t('KÊNH')}</dt>
                  <dd className="c-muted">{a.channels.join(' · ') || '—'}</dd>
                </dl>
                <div className="bd bg-panel2 mt-auto px-3 py-2.5">
                  <div className="f-mono text-micro tracking-[0.12em] c-subtle">
                    {t('KẾT QUẢ GẦN NHẤT')}
                  </div>
                  {running.includes(a.id) ? (
                    <div className="mt-2 space-y-1.5">
                      <Skeleton h={10} />
                      <Skeleton h={10} w="70%" />
                    </div>
                  ) : (
                    <p className="mt-1 text-[13px] leading-relaxed">
                      {last ? runSummary(t, last) : t('Chưa có. Bấm Chạy ngay để thử.')}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                    disabled={running.includes(a.id)}
                    onClick={() => void runNow(a)}
                  >
                    <Play size={11} aria-hidden /> {t('Chạy ngay')}
                  </button>
                  <button
                    type="button"
                    className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                    onClick={() =>
                      nav.ask(
                        a.tickers.length > 1
                          ? `${t('So sánh')} ${a.tickers.slice(0, 4).join(', ')}`
                          : `${t('Phân tích')} ${a.tickers[0]}`,
                      )
                    }
                  >
                    <Sparkles size={11} aria-hidden /> {t('Hỏi tiếp trong AI')}
                  </button>
                  <button
                    type="button"
                    className={cn(
                      buttonVariants({ variant: 'ghost', size: 'sm' }),
                      'ml-auto !px-2',
                    )}
                    aria-label={`${t('Xoá agent')} ${a.name}`}
                    disabled={running.includes(a.id)}
                    onClick={() => remove(a)}
                  >
                    <Trash2 size={12} aria-hidden />
                  </button>
                </div>
              </article>
            )
          })}
        </div>

        <Panel
          className="col-span-12"
          eyebrow={t('MẪU AGENT')}
          title={t('Bắt đầu từ một việc quen thuộc')}
        >
          <div
            className="bd grid gap-px sm:grid-cols-2 xl:grid-cols-3"
            style={{ background: 'var(--line)' }}
          >
            {AGENT_TPL.map((tp) => (
              <button
                type="button"
                key={tp.id}
                onClick={() => setDlg(tp.id)}
                className="bg-panel hv-limebg group flex gap-3 p-4 text-left transition-colors"
              >
                {createElement(tp.icon, {
                  size: 16,
                  className: 'mt-0.5 shrink-0 c-lime',
                  'aria-hidden': true,
                })}
                <span className="min-w-0">
                  <span className="ghv-lime block text-[14px]">{t(tp.name)}</span>
                  <span className="mt-1 block text-[12px] leading-relaxed c-muted">
                    {t(tp.desc)}
                  </span>
                  <span className="f-mono mt-2 block text-micro c-subtle">
                    {scheduleLabel(t, tp.when)} · {tp.tools.map(t).join(', ')}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow={t('NHẬT KÝ CHẠY')}
          title={t('Agent đã làm gì')}
          noPad
        >
          <div className="scroll-thin overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Thời gian')}</th>
                  <th>Agent</th>
                  <th>{t('Kết quả')}</th>
                  <th>{t('Trạng thái')}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const st = RUN_STATUS[r.status]
                  return (
                    <tr
                      key={r.id}
                      className="row-h cursor-pointer"
                      onClick={() => setView(r.id)}
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && setView(r.id)}
                    >
                      <td className="num c-muted">{fmtWhen(r.startedAt)}</td>
                      <td>{agentName(r.agentId)}</td>
                      <td className="max-w-[340px] truncate c-muted">{runSummary(t, r)}</td>
                      <td>
                        <span
                          className="f-mono inline-flex items-center gap-1.5 text-micro"
                          style={{ color: st.c }}
                        >
                          {createElement(st.icon, { size: 11, 'aria-hidden': true })} {t(st.l)}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-4"
          eyebrow={t('ĐỘI PHÂN TÍCH NỀN')}
          title={t('Luôn trực, không cần cấu hình')}
        >
          <p className="mb-3 text-[13px] c-muted">
            {t(
              'Bảy agent nền chấm điểm dữ liệu thị trường, dùng chung cho Bàn phân tích, Hỏi AI và mọi agent của bạn.',
            )}
          </p>
          <ul className="space-y-2.5">
            {[
              {
                key: 'lead',
                name: 'Trưởng phân tích',
                desc: 'Tổng hợp 6 góc nhìn, nêu bất đồng và điều kiện sai.',
              },
              ...ANALYSTS,
            ].map((a) => (
              <li key={a.key} className="grid grid-cols-[10px_1fr] gap-2">
                <span
                  aria-hidden
                  className="hm-dot glow-dot mt-[7px] inline-block h-[6px] w-[6px]"
                />
                <span>
                  <span className="text-[13px]">{t(a.name)}</span>
                  <span className="block text-[12px] leading-snug c-subtle">{t(a.desc)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <AgentDialog open={!!dlg} tplId={dlg} onClose={() => setDlg(null)} onSave={save} />
      <Dialog
        open={!!viewRun}
        onClose={() => setView(null)}
        eyebrow={viewRun ? fmtWhen(viewRun.startedAt) : ''}
        title={viewRun ? agentName(viewRun.agentId) : ''}
        width={640}
        footer={
          viewRun && (
            <>
              <button
                type="button"
                className={cn(buttonVariants({ variant: 'ghost' }))}
                onClick={() => setView(null)}
              >
                {t('Đóng')}
              </button>
              <button
                type="button"
                className={cn(buttonVariants())}
                onClick={() => {
                  const a = agents.find((x) => x.id === viewRun.agentId)
                  setView(null)
                  nav.ask(
                    a
                      ? `${t('Phân tích')} ${a.tickers[0]}`
                      : t('Ngành nào đang dẫn sóng tuần này?'),
                  )
                }}
              >
                <Sparkles size={12} aria-hidden /> {t('Hỏi tiếp trong AI')}
              </button>
            </>
          )
        }
      >
        {viewRun && (
          <div className="space-y-3">
            <span
              className="f-mono inline-flex items-center gap-1.5 text-micro"
              style={{ color: RUN_STATUS[viewRun.status].c }}
            >
              {createElement(RUN_STATUS[viewRun.status].icon, { size: 12, 'aria-hidden': true })}{' '}
              {t(RUN_STATUS[viewRun.status].l)}
            </span>
            {viewRun.result ? (
              <AIMessage
                msg={{ role: 'ai', q: '', mode: 'fast', done: true }}
                resp={viewRun.result}
                stopSignal={0}
              />
            ) : (
              <p className="text-[14px] leading-relaxed">
                {viewRun.error ? t(viewRun.error) : '—'}
              </p>
            )}
            <Disclaimer />
          </div>
        )}
      </Dialog>
    </>
  )
}
