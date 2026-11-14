/** Hạ tầng: services, data-load progress, errors, job runs, host and table sizes on the VPS (admins only). */
import { useEffect, useState, type ReactNode } from 'react'
import { Link, getRouteApi, useRouter } from '@tanstack/react-router'
import { Button, ErrorMessage, PageTitle, Panel, Pill } from '../../components/ui'
import type {
  InfraErrorGroup,
  InfraJob,
  InfraPlanStep,
  InfraStatus,
  InfraUnit,
} from '../../server/infra.server'

const route = getRouteApi('/dashboard/admin_/infra')
const REFRESH_MS = 10_000

const C = {
  ok: 'var(--lime)',
  run: 'var(--sky)',
  wait: 'var(--gold)',
  bad: 'var(--coral)',
  mute: 'var(--muted-foreground)',
}

const LABELS: Record<string, string> = {
  'hm-gateway': 'Gateway API',
  'hm-ingest-rt': 'Giá realtime (DNSE)',
  'hm-alerter': 'Cảnh báo',
  'hm-ingest-schedule': 'Lịch nạp dữ liệu hằng ngày',
  'hm-analytics-watch': 'Phân tích + factor cycle',
  'hm-analytics-worker': 'Hàng đợi backtest',
  'hm-backfill': 'Nạp dữ liệu lần đầu',
  'hm-backfill.timer': 'Hẹn giờ nạp lại',
  'hm-analytics-backfill': 'Tính lại phân tích',
  'hm-factors-maintain': 'Kiểm định factor',
  'hm-factors-init': 'Khởi tạo factor pipeline',
  'hm-catchup': 'Nạp bù dữ liệu còn thiếu',
  'hm-flows-now': 'Nạp dòng tiền (chạy tay)',
  'hm-calendar-now': 'Nạp lịch giao dịch (chạy tay)',
  'hm-corp-retry': 'Nạp lại sự kiện doanh nghiệp (02:00)',
  'hm-corp-retry.timer': 'Hẹn nạp lại sự kiện DN',
  'hm-factors-maintain.timer': 'Lịch kiểm định (CN 09:00)',
}

const JOB_LABELS: Record<string, string> = {
  symbols: 'Danh sách mã',
  eod_bars: 'Giá ngày 10 năm',
  eod_bars_close: 'Giá đóng cửa hôm nay',
  trading_calendar: 'Lịch giao dịch',
  flows_daily: 'Dòng tiền khối ngoại',
  company: 'Thông tin doanh nghiệp',
  financials: 'Báo cáo tài chính',
  corporate_actions: 'Sự kiện doanh nghiệp',
  news_crawl: 'Tin tức',
  macro_scrape: 'Vĩ mô',
  analytics_backfill: 'Tính chỉ báo, điểm, signals',
  analytics_daily: 'Phân tích hằng ngày',
  intraday_bars_1h: 'Giá 1 giờ',
}

/** The steps of a one-off unit's command: `/bin/sh -c a && b; c` -> ["a", "b", "c"], each without the
 * `hm-ingest run` / `hm-analytics` prefix ("factors validate", "corporate_actions"). */
function cmdSteps(cmd: string): string[] {
  return cmd
    .replace(/^\/bin\/sh -c\s*/, '')
    .replace(/^"|"$/g, '')
    .split(/&&|;/)
    .map((x) =>
      x
        .trim()
        .replace(/^.*?hm-ingest run\s+/, '')
        .replace(/^.*?hm-analytics\s+/, '')
        .replace(/^.*?hm-ingest\s+/, ''),
    )
    .filter(Boolean)
}

/** A readable name for a unit: its label, else its steps ("factors validate → …"), else its name. */
function unitTitle(u: InfraUnit): string {
  if (LABELS[u.name]) return LABELS[u.name]
  const steps = cmdSteps(u.cmd)
  return steps.length ? steps.map((x) => JOB_LABELS[x] ?? x).join(' → ') : u.name
}

const nf = new Intl.NumberFormat('vi-VN')
const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`
const mb = (b: number) => (b > 0 ? `${Math.round(b / 1024 ** 2)} MB` : '—')
const clock = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('vi-VN', { hour12: false }) : '—'

function ago(iso?: string) {
  if (!iso) return '—'
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 90) return `${Math.round(s)} giây`
  if (s < 5400) return `${Math.round(s / 60)} phút`
  if (s < 172800) return `${(s / 3600).toFixed(1)} giờ`
  return `${Math.round(s / 86400)} ngày`
}

function span(a?: string, b?: string) {
  if (!a || !b) return '—'
  const s = (Date.parse(b) - Date.parse(a)) / 1000
  return s < 90 ? `${Math.round(s)} giây` : `${Math.round(s / 60)} phút`
}

/** External sources and internal deps a unit or job talks to; `down` marks the ones failing now. */
type Provider = 'vci-trading' | 'vci-iq' | 'dnse' | 'rss' | 'macro' | 'postgres' | 'redis' | 'smtp'
const PROVIDERS: Record<Provider, { label: string; host: string; color: string }> = {
  'vci-trading': { label: 'Vietcap Trading', host: 'trading.vietcap.com.vn', color: '#3fa7a0' },
  'vci-iq': { label: 'Vietcap IQ', host: 'iq.vietcap.com.vn', color: '#2f8fd8' },
  dnse: { label: 'DNSE', host: 'openapi.dnse.com.vn', color: '#e07a2e' },
  rss: { label: 'RSS tin tức', host: 'cafef · vietstock · vneconomy', color: '#9a7bd8' },
  macro: { label: 'Vĩ mô', host: 'vietcombank · sbv · worldbank', color: '#c79a2e' },
  postgres: { label: 'Postgres', host: 'VPS 127.0.0.1:5432', color: '#7a8a99' },
  redis: { label: 'Redis', host: 'VPS 127.0.0.1:6379', color: '#7a8a99' },
  smtp: { label: 'Mailpit', host: 'VPS :1025', color: '#7a8a99' },
}

const UNIT_PROVIDERS: Record<string, Provider[]> = {
  'hm-gateway': ['postgres', 'redis'],
  'hm-ingest-rt': ['dnse', 'redis', 'postgres'],
  'hm-alerter': ['postgres', 'redis', 'smtp'],
  'hm-ingest-schedule': ['vci-trading', 'vci-iq', 'dnse', 'rss', 'macro'],
  'hm-analytics-watch': ['postgres'],
  'hm-analytics-worker': ['postgres'],
  'hm-backfill': ['vci-trading', 'vci-iq', 'dnse', 'rss', 'macro'],
  'hm-backfill.timer': ['vci-trading', 'vci-iq', 'dnse', 'rss', 'macro'],
  'hm-analytics-backfill': ['postgres'],
  'hm-factors-maintain': ['postgres'],
  'hm-factors-maintain.timer': ['postgres'],
}

// Which VCI host a job calls (client.py: trading = prices/symbols, iq = everything else).
const JOB_PROVIDERS: Record<string, Provider[]> = {
  symbols: ['vci-trading'],
  eod_bars: ['vci-trading'],
  eod_bars_close: ['vci-trading'],
  intraday_bars_1h: ['vci-trading'],
  flows_daily: ['vci-iq'],
  company: ['vci-iq'],
  financials: ['vci-iq'],
  corporate_actions: ['vci-iq'],
  trading_calendar: ['dnse'],
  news_crawl: ['rss'],
  macro_scrape: ['macro'],
  analytics_backfill: ['postgres'],
  analytics_daily: ['postgres'],
}

function jobProviders(j: { job: string; source?: string }): Provider[] {
  if (JOB_PROVIDERS[j.job]) return JOB_PROVIDERS[j.job]
  if (j.source === 'dnse') return ['dnse']
  if (j.source === 'rss') return ['rss']
  if (j.source === 'analytics') return ['postgres']
  return []
}

/** Sources failing now: a job on them whose latest run failed, or an error naming their host. */
function downProviders(s: InfraStatus): Map<Provider, string> {
  const down = new Map<Provider, string>()
  for (const j of s.jobs ?? [])
    // a failed run that still wrote rows lost only some items (e.g. Vietcap erroring on one symbol):
    // that is not the source being down
    if (j.status === 'failed' && j.rows === 0)
      for (const p of jobProviders(j))
        if (!down.has(p)) down.set(p, `${j.job}: ${j.error.split('; ')[0]}`)
  // only recent errors: a block that has lifted should not keep a source red for 2 hours
  for (const e of (s.errors ?? []).filter((x) => Date.now() - Date.parse(x.last) < 20 * 60_000))
    for (const [p, v] of Object.entries(PROVIDERS) as [Provider, (typeof PROVIDERS)[Provider]][])
      if (
        !down.has(p) &&
        v.host.endsWith('.com.vn') &&
        (e.key + e.example).includes(v.host.split(' ')[0])
      )
        down.set(p, `${e.unit}: ${e.key}`)
  return down
}

function Sources({ list, down }: { list: Provider[]; down: Map<Provider, string> }) {
  if (!list.length) return null
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {list.map((p) => {
        const v = PROVIDERS[p]
        const why = down.get(p)
        return (
          <span
            key={p}
            title={why ? `${v.host} đang lỗi: ${why}` : v.host}
            className="inline-flex items-center gap-1 rounded-full border px-1.5 py-px f-mono text-[10px] leading-4"
            style={{
              borderColor: why ? C.bad : v.color,
              color: why ? C.bad : v.color,
              background: why ? 'color-mix(in srgb, var(--coral) 10%, transparent)' : 'transparent',
            }}
          >
            <span
              aria-hidden
              className="inline-block size-1.5 rounded-full"
              style={{ background: why ? C.bad : v.color }}
            />
            {v.label}
            {why && <span aria-label="đang lỗi">!</span>}
          </span>
        )
      })}
    </div>
  )
}

type Kind = 'running' | 'waiting' | 'idle' | 'error'

/** Which summary bucket a unit falls in, and how its pill reads. */
function unitState(u: InfraUnit): { kind: Kind; label: string; color: string } {
  if (u.active === 'failed') return { kind: 'error', label: 'Lỗi', color: C.bad }
  if (u.sub === 'auto-restart' || u.active === 'activating')
    return { kind: 'error', label: 'Đang khởi động lại', color: C.wait }
  if (u.sub === 'running') return { kind: 'running', label: 'Đang chạy', color: C.ok }
  if (u.sub === 'waiting') return { kind: 'waiting', label: 'Chờ lịch', color: C.run }
  if (u.result === 'success' && u.since) return { kind: 'idle', label: 'Đã xong', color: C.mute }
  return { kind: 'idle', label: 'Chưa chạy', color: C.mute }
}

const STEP_STATE: Record<string, { label: string; color: string }> = {
  done: { label: 'Xong', color: C.ok },
  running: { label: 'Đang chạy', color: C.run },
  failed: { label: 'Lỗi', color: C.bad },
  interrupted: { label: 'Bị dừng giữa chừng', color: C.wait },
  pending: { label: 'Chưa chạy', color: C.mute },
}

const JOB_STATUS: Record<string, { label: string; color: string }> = {
  ok: { label: 'OK', color: C.ok },
  partial: { label: 'Thiếu một phần', color: C.wait },
  failed: { label: 'Lỗi', color: C.bad },
  running: { label: 'Đang chạy', color: C.run },
}

/** Keyframes for the live states. Opacity and stripe drift only (no sliding or scaling), so they
 * stay on with Reduce Motion: the moving stripes are how the page says "this is running". */
const MOTION_CSS = `
@keyframes hm-stripes { from { background-position: 0 0 } to { background-position: 28px 0 } }
@keyframes hm-pulse { 0%, 100% { opacity: 1 } 50% { opacity: .3 } }
@keyframes hm-glow { 0%, 100% { box-shadow: 0 0 0 0 transparent } 50% { box-shadow: 0 0 0 3px color-mix(in srgb, var(--sky) 25%, transparent) } }
.hm-stripes { background-image: linear-gradient(135deg, rgba(255,255,255,.35) 25%, transparent 25%, transparent 50%, rgba(255,255,255,.35) 50%, rgba(255,255,255,.35) 75%, transparent 75%, transparent); background-size: 28px 28px; animation: hm-stripes .9s linear infinite; }
.hm-pulse { animation: hm-pulse 1.4s ease-in-out infinite; }
.hm-glow { animation: hm-glow 2s ease-in-out infinite; }
`

const BAD_ROW = {
  boxShadow: 'inset 3px 0 0 var(--coral)',
  background: 'color-mix(in srgb, var(--coral) 7%, transparent)',
}
const LIVE_ROW = {
  boxShadow: 'inset 3px 0 0 var(--sky)',
  background: 'color-mix(in srgb, var(--sky) 6%, transparent)',
}

/** A dot that pulses while something runs; static otherwise. */
function Dot({ color, live }: { color: string; live?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-block size-2 shrink-0 rounded-full${live ? ' hm-pulse' : ''}`}
      style={{ background: color }}
    />
  )
}

/** Progress bar; `live` adds moving stripes, `indeterminate` fills it when the total is unknown. */
function Bar({
  pct,
  color,
  live,
  indeterminate,
}: {
  pct: number
  color: string
  live?: boolean
  indeterminate?: boolean
}) {
  const w = indeterminate ? 100 : Math.max(0, Math.min(100, pct))
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-[var(--line)]"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(w)}
    >
      <div
        className={`h-full rounded-full${live || indeterminate ? ' hm-stripes' : ''}`}
        style={{ width: `${w}%`, backgroundColor: color, opacity: indeterminate ? 0.55 : 1 }}
      />
    </div>
  )
}

function Meter({
  label,
  used,
  total,
  text,
}: {
  label: string
  used: number
  total: number
  text: string
}) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0
  return (
    <div>
      <div className="mb-1 flex justify-between text-[13px]">
        <span className="c-muted">{label}</span>
        <span className="f-mono">{text}</span>
      </div>
      <Bar pct={pct} color={pct > 85 ? C.bad : C.ok} />
    </div>
  )
}

function Stat({
  label,
  value,
  color,
  sub,
  tone,
}: {
  label: string
  value: ReactNode
  color: string
  sub?: ReactNode
  tone?: 'bad' | 'live'
}) {
  return (
    <div
      className={`rounded-lg border p-3${tone === 'live' ? ' hm-glow' : ''}`}
      style={{
        borderColor: tone === 'bad' ? C.bad : tone === 'live' ? C.run : 'var(--line)',
        background: tone === 'bad' ? 'color-mix(in srgb, var(--coral) 7%, transparent)' : undefined,
      }}
    >
      <div className="f-mono text-[11px] uppercase tracking-[0.08em] c-subtle">{label}</div>
      <div className="mt-1 f-mono text-[26px] leading-none" style={{ color }}>
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[12px] c-muted">{sub}</div>}
    </div>
  )
}

export function InfraPage() {
  const data = route.useLoaderData()
  const router = useRouter()
  const [auto, setAuto] = useState(true)

  useEffect(() => {
    if (!auto) return
    const id = setInterval(() => void router.invalidate(), REFRESH_MS)
    return () => clearInterval(id)
  }, [auto, router])

  const controls = (
    <div className="flex items-center gap-2">
      <Button small secondary onClick={() => setAuto(!auto)}>
        {auto ? 'Tạm dừng tự cập nhật' : 'Bật tự cập nhật'}
      </Button>
      <Button small onClick={() => void router.invalidate()}>
        Làm mới
      </Button>
    </div>
  )

  return (
    <>
      <PageTitle
        eyebrow={<Link to="/dashboard/admin">Quản trị</Link>}
        title="Hạ tầng"
        desc={`Gateway ${data.gateway}. Tự cập nhật mỗi ${REFRESH_MS / 1000} giây.`}
        right={controls}
      />
      <style>{MOTION_CSS}</style>
      {data.ok ? <Body s={data.status} /> : <ErrorMessage message={data.error} />}
    </>
  )
}

const SECTIONS = [
  { id: 'tong-quan', label: 'Tổng quan' },
  { id: 'dang-chay', label: 'Đang chạy' },
  { id: 'nguon', label: 'Nguồn dữ liệu' },
  { id: 'nap-du-lieu', label: 'Nạp dữ liệu' },
  { id: 'loi', label: 'Lỗi' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'services', label: 'Services' },
  { id: 'du-lieu', label: 'Bảng dữ liệu' },
] as const

function Section({ id, children }: { id: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      {children}
    </section>
  )
}

function Nav({ counts }: { counts: Partial<Record<string, ReactNode>> }) {
  const [active, setActive] = useState<string>(SECTIONS[0].id)
  useEffect(() => {
    const els = SECTIONS.map((x) => document.getElementById(x.id)).filter(
      (el): el is HTMLElement => !!el,
    )
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (top) setActive(top.target.id)
      },
      { rootMargin: '-80px 0px -60% 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])
  return (
    <nav aria-label="Mục lục trang Hạ tầng">
      <div className="mb-2 hidden f-mono text-[11px] uppercase tracking-[0.08em] c-subtle lg:block">
        Mục lục
      </div>
      <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {SECTIONS.map((x) => (
          <li key={x.id}>
            <a
              href={`#${x.id}`}
              aria-current={active === x.id ? 'true' : undefined}
              onClick={(e) => {
                e.preventDefault()
                document
                  .getElementById(x.id)
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                history.replaceState(null, '', `#${x.id}`)
                setActive(x.id)
              }}
              className="flex items-center justify-between gap-3 whitespace-nowrap rounded-md border px-2.5 py-1.5 text-[13px] transition-colors"
              style={
                active === x.id
                  ? { borderColor: 'var(--line)', background: 'var(--line)' }
                  : { borderColor: 'transparent' }
              }
            >
              <span>{x.label}</span>
              {counts[x.id] != null && (
                <span className="f-mono text-[11px] c-muted">{counts[x.id]}</span>
              )}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Body({ s }: { s: InfraStatus }) {
  const units = s.units ?? []
  const states = units.map((u) => ({ u, st: unitState(u) }))
  const count = (k: Kind) => states.filter((x) => x.st.kind === k).length
  const errors = s.errors ?? []
  const errCount = errors.filter((e) => e.level === 'error').length
  const steps = s.plan.steps ?? []
  const left = steps.filter((x) => x.state !== 'done').length
  const down = downProviders(s)
  const liveJobs = (s.jobs ?? []).filter((j) => j.live)
  const busyUnits = new Set(liveJobs.map((j) => j.unit).filter(Boolean))
  // one-off units running with no live job row (e.g. hm-analytics backfill): shown as their own bar
  const liveOneOffs = units.filter((u) => u.oneOff && u.sub === 'running' && !busyUnits.has(u.name))
  const daemons = units.filter((u) => !u.oneOff && !u.name.endsWith('.timer') && u.cmd)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      {/* Left column: table of contents with the machine's resources right under it, both always in view. */}
      <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 lg:sticky lg:top-20 lg:self-start">
        <Nav
          counts={{
            'dang-chay':
              liveJobs.length + liveOneOffs.length ? (
                <span className="flex items-center gap-1" style={{ color: C.run }}>
                  <Dot color={C.run} live />
                  {liveJobs.length + liveOneOffs.length}
                </span>
              ) : undefined,
            nguon: down.size ? <span style={{ color: C.bad }}>{down.size} lỗi</span> : undefined,
            'nap-du-lieu': `${s.plan.pct.toFixed(0)}%`,
            loi: errors.length ? (
              <span style={{ color: errCount ? C.bad : C.wait }}>{errors.length}</span>
            ) : undefined,
            jobs: s.jobs?.length,
            services: units.length,
          }}
        />
        <Panel eyebrow="Máy chủ" title="Tài nguyên">
          <div className="grid gap-3">
            <Meter
              label="CPU (load 1 phút)"
              used={s.host.load1}
              total={s.host.cpus || 1}
              text={`${s.host.load1.toFixed(2)} / ${s.host.cpus} CPU`}
            />
            <Meter
              label="RAM"
              used={s.host.memUsedBytes}
              total={s.host.memTotalBytes}
              text={`${gb(s.host.memUsedBytes)} / ${gb(s.host.memTotalBytes)}`}
            />
            <Meter
              label="Ổ đĩa"
              used={s.host.diskUsedBytes}
              total={s.host.diskTotalBytes}
              text={`${gb(s.host.diskUsedBytes)} / ${gb(s.host.diskTotalBytes)}`}
            />
            <p className="text-[12px] c-subtle">
              Bật được {ago(new Date(Date.now() - s.host.uptimeSecs * 1000).toISOString())} · đọc
              lúc {new Date(s.at).toLocaleTimeString('vi-VN')}
            </p>
          </div>
        </Panel>
      </aside>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {!s.available && (
          <ErrorMessage message="Gateway này không chạy trên máy có systemd (có thể đang dùng Gateway local). Kiểm tra HM_GATEWAY_URL." />
        )}

        <Section id="tong-quan">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat
              label="Đang chạy"
              value={count('running')}
              color={C.ok}
              sub={`/${units.length} unit · ${liveJobs.length} job`}
              tone={liveJobs.length || liveOneOffs.length ? 'live' : undefined}
            />
            <Stat label="Chờ lịch" value={count('waiting')} color={C.run} sub="timer đã hẹn giờ" />
            <Stat
              label="Chưa chạy / xong"
              value={count('idle')}
              color={C.mute}
              sub="job chạy một lần"
            />
            <Stat
              label="Lỗi / restart"
              value={count('error')}
              color={count('error') ? C.bad : C.mute}
              sub="unit đang hỏng"
              tone={count('error') ? 'bad' : undefined}
            />
            <Stat
              label="Nạp dữ liệu"
              value={`${s.plan.pct.toFixed(0)}%`}
              color={s.plan.pct >= 100 ? C.ok : C.run}
              sub={left ? `còn ${left}/${steps.length} bước` : 'đã xong hết'}
              tone={
                steps.some((x) => x.state === 'failed')
                  ? 'bad'
                  : steps.some((x) => x.state === 'running')
                    ? 'live'
                    : undefined
              }
            />
            <Stat
              label="Lỗi 2 giờ qua"
              value={errors.length}
              color={errCount ? C.bad : errors.length ? C.wait : C.ok}
              sub={`${errCount} lỗi · ${errors.length - errCount} cảnh báo`}
              tone={errCount ? 'bad' : undefined}
            />
          </div>
        </Section>

        <Section id="dang-chay">
          <LivePanel
            s={s}
            liveJobs={liveJobs}
            liveOneOffs={liveOneOffs}
            daemons={daemons}
            down={down}
          />
        </Section>

        <Section id="nguon">
          <SourcesPanel s={s} down={down} />
        </Section>
        <Section id="nap-du-lieu">
          <PlanPanel s={s} steps={steps} down={down} />
        </Section>
        <Section id="loi">
          <ErrorsPanel errors={errors} />
        </Section>
        <Section id="jobs">
          <JobsPanel jobs={s.jobs ?? []} down={down} />
        </Section>
        <Section id="services">
          <ServicesPanel states={states} down={down} />
        </Section>
        <Section id="du-lieu">
          <Panel eyebrow="Dữ liệu" title="Số dòng ước tính theo bảng">
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {(s.tables ?? []).map((t) => (
                <div
                  key={t.name}
                  className="flex justify-between rounded-md border border-line px-3 py-2 text-[13px]"
                >
                  <span className="f-mono c-muted">{t.name}</span>
                  <span className="f-mono" style={t.rows === 0 ? { color: C.wait } : undefined}>
                    {t.rows < 0 ? 'không có' : nf.format(t.rows)}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        </Section>
      </div>
    </div>
  )
}

/** Everything running right now: jobs with a moving progress bar and an ETA, one-off units,
 * then the daemons as pulsing chips (red when they are restarting or failed). */
function LivePanel({
  s,
  liveJobs,
  liveOneOffs,
  daemons,
  down,
}: {
  s: InfraStatus
  liveJobs: InfraJob[]
  liveOneOffs: InfraUnit[]
  daemons: InfraUnit[]
  down: Map<Provider, string>
}) {
  const total = liveJobs.length + liveOneOffs.length
  return (
    <Panel
      eyebrow="Đang chạy ngay bây giờ"
      title={total ? `${total} việc đang chạy` : 'Không có job nào đang chạy'}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {liveJobs.map((j) => {
          const p = j.progress
          const pct = p && p.total ? (100 * p.done) / p.total : 0
          let eta = ''
          if (p && p.done > 0 && p.total > p.done) {
            const at = Date.parse(p.at.replace(' ', 'T').replace(',', '.') + '+07:00')
            const per = (at - Date.parse(j.startedAt)) / p.done
            if (per > 0)
              eta = `còn khoảng ${Math.max(1, Math.round(((p.total - p.done) * per) / 60000))} phút`
          }
          return (
            <div
              key={j.job}
              className="hm-glow rounded-lg border p-3"
              style={{ borderColor: C.run }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[14px]">
                  <Dot color={C.run} live />
                  {JOB_LABELS[j.job] ?? j.job}
                  <span className="f-mono text-[11px] c-subtle">{j.job}</span>
                </div>
                <span className="f-mono text-[12px] c-muted">
                  {p ? `${pct.toFixed(0)}%` : 'đang khởi động'} · chạy {ago(j.startedAt)}
                </span>
              </div>
              <div className="mt-2">
                <Bar pct={pct} color={C.run} live indeterminate={!p} />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 f-mono text-[11px] c-muted">
                <span>
                  {p
                    ? `${nf.format(p.done)}/${nf.format(p.total)} mã · ${nf.format(p.rows)} dòng${eta ? ` · ${eta}` : ''}`
                    : 'chưa có mốc tiến độ (log mỗi 100 mã)'}
                </span>
                <span>{j.unit ?? ''}</span>
              </div>
              <Sources list={jobProviders(j)} down={down} />
            </div>
          )
        })}
        {liveOneOffs.map((u) => {
          const steps = cmdSteps(u.cmd)
          return (
            <div
              key={u.name}
              className="hm-glow min-w-0 overflow-hidden rounded-lg border p-3"
              style={{ borderColor: C.run }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-[14px]">
                  <Dot color={C.run} live />
                  <span className="truncate">{unitTitle(u)}</span>
                  <span className="f-mono text-[11px] c-subtle">{u.name}</span>
                </div>
                <span className="f-mono text-[12px] c-muted">chạy {ago(u.since)}</span>
              </div>
              <div className="mt-2">
                <Bar pct={0} color={C.run} live indeterminate />
              </div>
              {steps.length > 1 && (
                <ol className="mt-2 flex flex-wrap items-center gap-1 f-mono text-[11px]">
                  {steps.map((x, i) => (
                    <li key={x + i} className="flex items-center gap-1">
                      {i > 0 && <span className="c-subtle">→</span>}
                      <span className="rounded border border-line px-1.5 py-px c-muted">
                        {JOB_LABELS[x] ?? x}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {u.lastLog && (
                <div className="mt-1.5 truncate f-mono text-[11px] c-muted" title={u.lastLog}>
                  {u.lastLog}
                </div>
              )}
            </div>
          )
        })}
        {total === 0 && (
          <p className="text-sm c-muted">
            Các job theo lịch sẽ hiện ở đây khi chạy.{' '}
            {(s.units ?? [])
              .filter((u) => u.nextRun)
              .map((u) => `${unitTitle(u)}: ${new Date(u.nextRun!).toLocaleTimeString('vi-VN')}`)
              .join(' · ')}
          </p>
        )}
        <div>
          <div className="mb-1.5 f-mono text-[11px] uppercase tracking-[0.08em] c-subtle">
            Dịch vụ thường trực
          </div>
          <div className="flex flex-wrap gap-2">
            {daemons.map((u) => {
              const st = unitState(u)
              const bad = st.kind === 'error'
              return (
                <span
                  key={u.name}
                  title={`${u.name} · ${st.label}${u.lastLog ? ` · ${u.lastLog}` : ''}`}
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px]"
                  style={{
                    borderColor: bad ? C.bad : 'var(--line)',
                    background: bad
                      ? 'color-mix(in srgb, var(--coral) 8%, transparent)'
                      : undefined,
                    color: bad ? C.bad : undefined,
                  }}
                >
                  <Dot color={st.color} live={st.kind === 'running' || bad} />
                  {unitTitle(u)}
                  {bad && <span className="f-mono text-[10px]">{st.label}</span>}
                </span>
              )
            })}
          </div>
        </div>
      </div>
    </Panel>
  )
}

/** One card per source: who uses it and whether it is failing now. */
function SourcesPanel({ s, down }: { s: InfraStatus; down: Map<Provider, string> }) {
  const units = (s.units ?? []).filter((u) => !u.name.endsWith('.timer'))
  return (
    <Panel eyebrow="Nguồn" title={down.size ? `${down.size} nguồn đang lỗi` : 'Mọi nguồn đều ổn'}>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {(Object.keys(PROVIDERS) as Provider[]).map((p) => {
          const v = PROVIDERS[p]
          const why = down.get(p)
          const users = [
            ...units.filter((u) => UNIT_PROVIDERS[u.name]?.includes(p)).map((u) => unitTitle(u)),
            ...(s.jobs ?? [])
              .filter((j) => jobProviders(j).includes(p))
              .map((j) => JOB_LABELS[j.job] ?? j.job),
          ]
          return (
            <div
              key={p}
              className="rounded-lg border p-3"
              style={{ borderColor: why ? C.bad : 'var(--line)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[13px]">
                  <span
                    aria-hidden
                    className="inline-block size-2 rounded-full"
                    style={{ background: v.color }}
                  />
                  {v.label}
                </span>
                <Pill size="sm" color={why ? C.bad : C.ok}>
                  {why ? 'Lỗi' : 'Ổn'}
                </Pill>
              </div>
              <div className="mt-1 f-mono text-[11px] c-subtle">{v.host}</div>
              {why && (
                <div className="mt-1.5 f-mono text-[11px]" style={{ color: C.bad }}>
                  {why}
                </div>
              )}
              <div className="mt-1.5 text-[11px] c-muted">
                {users.length ? `Dùng bởi: ${[...new Set(users)].join(', ')}` : 'Chưa có gì dùng'}
              </div>
            </div>
          )
        })}
      </div>
    </Panel>
  )
}

function PlanPanel({
  s,
  steps,
  down,
}: {
  s: InfraStatus
  steps: InfraPlanStep[]
  down: Map<Provider, string>
}) {
  const timer = (s.units ?? []).find((u) => u.name === 'hm-backfill.timer')
  const status = s.backfill.active
    ? `Đang chạy được ${ago(s.backfill.since)}`
    : timer?.sub === 'waiting' && timer.nextRun
      ? `Tạm dừng, tự chạy tiếp lúc ${new Date(timer.nextRun).toLocaleTimeString('vi-VN')}`
      : s.plan.pct >= 100
        ? 'Đã xong'
        : 'Đang dừng'
  return (
    <Panel eyebrow="Nạp dữ liệu lần đầu" title={`${s.plan.pct.toFixed(1)}% · ${status}`}>
      <div className="mb-4">
        <Bar pct={s.plan.pct} color={s.plan.pct >= 100 ? C.ok : C.run} />
      </div>
      <ol className="grid gap-3">
        {steps.map((st, i) => {
          const look = STEP_STATE[st.state] ?? STEP_STATE.pending
          return (
            <li
              key={st.job}
              className={`grid gap-1 rounded-md border p-2${st.state === 'running' ? ' hm-glow' : ''}`}
              style={{
                borderColor:
                  st.state === 'failed' ? C.bad : st.state === 'running' ? C.run : 'transparent',
                background:
                  st.state === 'failed'
                    ? 'color-mix(in srgb, var(--coral) 7%, transparent)'
                    : undefined,
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span>
                  <span className="f-mono c-subtle">{i + 1}.</span> {JOB_LABELS[st.job] ?? st.job}{' '}
                  <span className="f-mono text-[11px] c-subtle">{st.job}</span>
                  <Sources list={jobProviders({ job: st.job })} down={down} />
                </span>
                <span className="flex items-center gap-2">
                  <span className="f-mono c-muted">{st.pct.toFixed(0)}%</span>
                  <Pill size="sm" color={look.color}>
                    {look.label}
                  </Pill>
                </span>
              </div>
              <Bar pct={st.pct} color={look.color} live={st.state === 'running'} />
              {st.note && (
                <div
                  className="f-mono text-[11px]"
                  style={{ color: st.state === 'failed' ? C.bad : 'var(--muted-foreground)' }}
                >
                  {st.note}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {(s.backfill.recent?.length ?? 0) > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-[12px] c-muted">Log gần nhất</summary>
          <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-[var(--line)] p-3 text-[11px] leading-5 f-mono whitespace-pre-wrap">
            {s.backfill.recent!.join('\n')}
          </pre>
        </details>
      )}
    </Panel>
  )
}

function ErrorsPanel({ errors }: { errors: InfraErrorGroup[] }) {
  return (
    <Panel
      eyebrow="Lỗi"
      title={errors.length ? 'Lỗi và cảnh báo trong 2 giờ qua' : 'Không có lỗi trong 2 giờ qua'}
    >
      {errors.length === 0 ? (
        <p className="text-sm c-muted">Tất cả service đều ổn.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="f-mono text-[12px] uppercase tracking-[0.08em] c-subtle">
              <tr>
                {['Mức', 'Service', 'Lỗi', 'Số lần', 'Lần cuối'].map((x) => (
                  <th key={x} className="px-2 py-2 font-normal">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {errors.map((e) => (
                <tr key={`${e.unit}|${e.key}`} className="border-t border-line align-top">
                  <td className="px-2 py-2">
                    <Pill size="sm" color={e.level === 'error' ? C.bad : C.wait}>
                      {e.level === 'error' ? 'Lỗi' : 'Cảnh báo'}
                    </Pill>
                  </td>
                  <td className="px-2 py-2">
                    <div>{LABELS[e.unit] ?? e.unit}</div>
                    <div className="f-mono text-[11px] c-subtle">{e.unit}</div>
                  </td>
                  <td className="px-2 py-2">
                    <details>
                      <summary className="cursor-pointer f-mono text-[12px]">{e.key}</summary>
                      <pre className="mt-1 whitespace-pre-wrap break-all f-mono text-[11px] c-muted">
                        {e.example}
                      </pre>
                    </details>
                  </td>
                  <td className="px-2 py-2 f-mono">{nf.format(e.count)}</td>
                  <td className="px-2 py-2 f-mono whitespace-nowrap">{ago(e.last)} trước</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function JobsPanel({ jobs, down }: { jobs: InfraJob[]; down: Map<Provider, string> }) {
  return (
    <Panel eyebrow="Jobs" title="Lần chạy gần nhất của từng job">
      {jobs.length === 0 ? (
        <p className="text-sm c-muted">Chưa có job nào chạy.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="f-mono text-[12px] uppercase tracking-[0.08em] c-subtle">
              <tr>
                {[
                  'Job',
                  'Kết quả',
                  'Bắt đầu',
                  'Thời gian',
                  'Số dòng',
                  'OK lần cuối',
                  'Lỗi 24h',
                  'Chi tiết',
                ].map((x) => (
                  <th key={x} className="px-2 py-2 font-normal whitespace-nowrap">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...jobs]
                .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
                .map((j) => {
                  const look =
                    j.status === 'running' && !j.live
                      ? { label: 'Bị dừng giữa chừng', color: C.wait }
                      : (JOB_STATUS[j.status] ?? { label: j.status, color: C.mute })
                  return (
                    <tr
                      key={j.job}
                      className="border-t border-line align-top"
                      style={j.live ? LIVE_ROW : j.status === 'failed' ? BAD_ROW : undefined}
                    >
                      <td className="min-w-[230px] px-2 py-2">
                        <div>{JOB_LABELS[j.job] ?? j.job}</div>
                        <div className="f-mono text-[11px] c-subtle">{j.job}</div>
                        <Sources list={jobProviders(j)} down={down} />
                      </td>
                      <td className="px-2 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          {j.live && <Dot color={C.run} live />}
                          <Pill size="sm" color={look.color}>
                            {look.label}
                          </Pill>
                        </span>
                      </td>
                      <td className="px-2 py-2 f-mono whitespace-nowrap">{clock(j.startedAt)}</td>
                      <td className="px-2 py-2 f-mono whitespace-nowrap">
                        {j.status === 'running'
                          ? `${ago(j.startedAt)}…`
                          : span(j.startedAt, j.finishedAt)}
                      </td>
                      <td className="px-2 py-2 f-mono">{nf.format(j.rows)}</td>
                      <td className="px-2 py-2 f-mono whitespace-nowrap">
                        {j.lastOkAt ? `${ago(j.lastOkAt)} trước` : 'chưa bao giờ'}
                      </td>
                      <td
                        className="px-2 py-2 f-mono"
                        style={j.failed24h ? { color: C.bad } : undefined}
                      >
                        {j.failed24h}
                      </td>
                      <td className="max-w-[360px] px-2 py-2 f-mono text-[11px] c-muted">
                        {j.error ? (
                          <details>
                            <summary className="cursor-pointer truncate">{j.error}</summary>
                            <pre className="mt-1 whitespace-pre-wrap break-all">
                              {j.error.split('; ').join('\n')}
                            </pre>
                          </details>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function ServicesPanel({
  states,
  down,
}: {
  states: { u: InfraUnit; st: ReturnType<typeof unitState> }[]
  down: Map<Provider, string>
}) {
  const order: Kind[] = ['error', 'running', 'waiting', 'idle']
  const sorted = [...states].sort((a, b) => order.indexOf(a.st.kind) - order.indexOf(b.st.kind))
  return (
    <Panel eyebrow="Dịch vụ" title="Services trên VPS">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead className="f-mono text-[12px] uppercase tracking-[0.08em] c-subtle">
            <tr>
              {[
                'Dịch vụ',
                'Trạng thái',
                'Chạy được / lần tới',
                'Restart',
                'RAM',
                'Log gần nhất',
              ].map((x) => (
                <th key={x} className="px-2 py-2 font-normal whitespace-nowrap">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ u, st }) => (
              <tr
                key={u.name}
                className="border-t border-line align-top"
                style={
                  st.kind === 'error'
                    ? BAD_ROW
                    : u.oneOff && u.sub === 'running'
                      ? LIVE_ROW
                      : undefined
                }
              >
                <td className="min-w-[230px] px-2 py-2">
                  <div>{unitTitle(u)}</div>
                  <div className="f-mono text-[11px] c-subtle">{u.name}</div>
                  <Sources list={UNIT_PROVIDERS[u.name] ?? []} down={down} />
                </td>
                <td className="px-2 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Dot color={st.color} live={st.kind === 'running' || st.kind === 'error'} />
                    <Pill size="sm" color={st.color}>
                      {st.label}
                    </Pill>
                  </span>
                </td>
                <td className="px-2 py-2 f-mono whitespace-nowrap">
                  {u.nextRun
                    ? `lần tới ${new Date(u.nextRun).toLocaleString('vi-VN', { hour12: false })}`
                    : u.sub === 'running'
                      ? ago(u.since)
                      : u.since
                        ? `xong ${ago(u.since)} trước`
                        : '—'}
                </td>
                <td
                  className="px-2 py-2 f-mono"
                  style={u.restarts > 5 ? { color: C.bad } : undefined}
                >
                  {u.restarts}
                </td>
                <td className="px-2 py-2 f-mono">{mb(u.memoryBytes)}</td>
                <td
                  className="max-w-[420px] truncate px-2 py-2 f-mono text-[11px] c-muted"
                  title={u.lastLog}
                >
                  {u.lastLog || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}
