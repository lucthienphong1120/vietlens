/**
 * VietLens design-system primitives (09 §3). Button, Input, Select, Field label, Pill,
 * Textarea, Skeleton, Tabs, Segmented, Panel, Empty/Error states, Dialog and Switch are thin wrappers over shadcn/ui (`./ui/*`) that keep
 * the props the pages already use; the rest is still hand-written.
 * Rules: radius 0, no heavy shadows, colours only through CSS variables, numbers
 * tabular + right aligned, minus sign is U+2212.
 */
import { TickerLogo } from './TickerLogo'
import {
  useEffect,
  useId,
  useRef,
  useState,
  cloneElement,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Link } from '@tanstack/react-router'
import { AlertTriangle, Lock, RefreshCw, X } from 'lucide-react'
import { cn } from 'cn'
import { Radio } from '@base-ui/react/radio'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Empty as UiEmpty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { RadioGroup } from '@/components/ui/radio-group'
import { Textarea as UiTextarea } from '@/components/ui/textarea'
import { Badge as UiBadge } from '@/components/ui/badge'
import { Button as UiButton } from '@/components/ui/button'
import {
  Dialog as UiDialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input as UiInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { Skeleton as UiSkeleton } from '@/components/ui/skeleton'
import { Switch as UiSwitch } from '@/components/ui/switch'
import { Tabs as UiTabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { translateError, useI18n, useT } from '../lib/i18n'
import {
  ANALYSTS,
  FRESHNESS,
  PHASES,
  SESSIONS,
  VERDICTS,
  freshnessLabel,
  stageColor,
  type Freshness as FreshnessKey,
  type PhaseKey,
  type SessionKey,
  type Tier,
  type VerdictKey,
} from '../lib/domain'
import { cx, fmtPct, hash, mix, scoreColor, toneColor } from '../lib/format'
import { useHm } from '../lib/hm-state'

/* ------------------------------------------------------------------ forms */
export function Button({
  className,
  secondary,
  ghost,
  small,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  secondary?: boolean
  ghost?: boolean
  small?: boolean
}) {
  return (
    <UiButton
      type="button"
      {...props}
      variant={ghost ? 'ghost' : secondary ? 'outline' : 'default'}
      size={small ? 'sm' : 'default'}
      className={className}
    />
  )
}
export function Input(props: ComponentProps<'input'>) {
  return <UiInput {...props} />
}
export function Select({ className, size: _size, ...props }: ComponentProps<'select'>) {
  return <NativeSelect {...props} className={cn('w-full', className)} />
}
export function Textarea(props: ComponentProps<'textarea'>) {
  return <UiTextarea {...props} />
}
/** Label + control. Clones the child to wire `id`/`htmlFor` for screen readers. */
export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactElement<{ id?: string }>
}) {
  const generatedId = useId()
  const id = children.props.id || generatedId
  return (
    <div className="flex min-w-0 flex-col">
      <Label htmlFor={id} className="text-[12px] uppercase tracking-[0.08em] c-subtle">
        {label}
      </Label>
      <div className="mt-1.5">{cloneElement(children, { id })}</div>
      {hint && <span className="mt-1 block text-micro c-subtle">{hint}</span>}
    </div>
  )
}

/* --------------------------------------------------------------- layout */
/**
 * Section labels are authored (and keyed in locales) as "01 / NAME". The number carried
 * no information for the reader, so it is translated first and dropped at render.
 */
export function sectionLabel(label: ReactNode, t: (vi: string) => string): ReactNode {
  return typeof label === 'string' ? t(label).replace(/^\d{2}\s*\/\s*/, '') : label
}

export function Panel({
  eyebrow,
  title,
  glow,
  right,
  action,
  children,
  className,
  bodyClass,
  noPad,
  id,
}: {
  eyebrow?: ReactNode
  title?: ReactNode
  glow?: boolean
  right?: ReactNode
  /** @deprecated alias of `right` (pre-port pages). */
  action?: ReactNode
  children?: ReactNode
  className?: string
  bodyClass?: string
  noPad?: boolean
  id?: string
}) {
  const t = useT()
  const hid = id || (title ? 'p-' + hash(String(title)) : undefined)
  const side = right ?? action
  return (
    <Card
      role={title ? 'region' : undefined}
      aria-labelledby={title ? hid : undefined}
      className={cn(
        // `hm-panel` / `hm-glow` stay as hooks; the look itself is utilities so it wins over Card's.
        'hm-panel min-w-0 gap-0 overflow-visible border py-0 text-[14px] ring-0 dark:ring-0',
        glow
          ? 'hm-glow border-[rgba(var(--lime-rgb),0.28)] shadow-[0_0_0_1px_rgba(var(--lime-rgb),0.03),0_18px_48px_-28px_rgba(var(--lime-rgb),0.3)]'
          : 'border-border shadow-[0_1px_2px_rgb(10_10_10/0.04),0_12px_28px_-20px_rgb(10_10_10/0.14)] dark:shadow-none',
        className,
      )}
    >
      {(eyebrow || title || side) && (
        <CardHeader className="flex items-start justify-between gap-3 px-4 pt-4 md:px-5 md:pt-5">
          <div className="min-w-0">
            {eyebrow && <div className="eyebrow">{sectionLabel(eyebrow, t)}</div>}
            {title && (
              <CardTitle
                id={hid}
                role="heading"
                aria-level={2}
                className="f-head mt-1.5 text-[18px] leading-tight md:text-[20px]"
              >
                {title}
              </CardTitle>
            )}
          </div>
          {side && (
            <CardAction className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              {side}
            </CardAction>
          )}
        </CardHeader>
      )}
      <CardContent className={cn(noPad ? 'px-0' : 'p-4 md:p-5', 'min-w-0 flex-1', bodyClass)}>
        {children}
      </CardContent>
    </Card>
  )
}

export function PageTitle({
  eyebrow,
  title,
  desc,
  description,
  right,
  action,
}: {
  eyebrow: ReactNode
  title: ReactNode
  desc?: ReactNode
  /** @deprecated alias of `desc`. */
  description?: ReactNode
  right?: ReactNode
  /** @deprecated alias of `right`. */
  action?: ReactNode
}) {
  const t = useT()
  const d = desc ?? description
  const side = right ?? action
  return (
    <div className="mb-6 flex flex-col justify-between gap-5 md:mb-8 lg:flex-row lg:items-end">
      <div className="min-w-0">
        <div className="eyebrow">{sectionLabel(eyebrow, t)}</div>
        <h1 className="f-head mt-3 max-w-[18ch] text-[34px] leading-[0.98] tracking-[-0.04em] sm:text-[44px] xl:text-[56px]">
          {title}
        </h1>
        {d && (
          <p className="mt-4 max-w-[64ch] text-[14px] leading-relaxed c-muted md:text-[15px]">
            {d}
          </p>
        )}
      </div>
      {side && <div className="flex flex-wrap items-center gap-2">{side}</div>}
    </div>
  )
}

/* ---------------------------------------------------------------- pills */
export function Pill({
  children,
  color = 'var(--muted-foreground)',
  solid,
  className,
  title,
  size = 'md',
}: {
  children: ReactNode
  color?: string
  solid?: boolean
  className?: string
  title?: string
  size?: 'sm' | 'md'
}) {
  return (
    <UiBadge
      title={title}
      variant="outline"
      className={cn(
        'gap-1.5 font-normal leading-none text-micro',
        size === 'sm' ? 'h-[18px] px-1.5' : 'h-[22px] px-2',
        className,
      )}
      style={
        solid
          ? { background: color, color: 'var(--on-fill)', borderColor: color }
          : { color, borderColor: mix(color, 42), background: mix(color, 8) }
      }
    >
      {children}
    </UiBadge>
  )
}
export const VerdictPill = ({ v, size }: { v: VerdictKey; size?: 'sm' | 'md' }) => {
  const t = useT()
  return (
    <Pill color={VERDICTS[v].color} size={size}>
      {t(VERDICTS[v].label)}
    </Pill>
  )
}
export const PhasePill = ({ p, size }: { p: PhaseKey; size?: 'sm' | 'md' }) => {
  const t = useT()
  return (
    <Pill color={PHASES[p].color} size={size}>
      <span aria-hidden className="h-1.5 w-1.5" style={{ background: PHASES[p].color }} />
      {t(PHASES[p].label)}
    </Pill>
  )
}
export const StagePill = ({ s, size }: { s: string; size?: 'sm' | 'md' }) => {
  const t = useT()
  return (
    <Pill color={stageColor(s)} size={size}>
      {t(s)}
    </Pill>
  )
}
/** Legacy label badge used by pre-port pages (news, journal). */
export function Badge({ children }: { children: ReactNode }) {
  const t = useT()
  const s = String(children)
  const color = /Mua sớm|Tích cực|Khởi sóng|Sóng mạnh|Đã vào/.test(s)
    ? 'var(--lime)'
    : /Đứng ngoài|Tiêu cực|Suy yếu|Ngoài sóng/.test(s)
      ? 'var(--coral)'
      : 'var(--muted-foreground)'
  return (
    <Pill color={color} size="sm">
      {typeof children === 'string' ? t(children) : children}
    </Pill>
  )
}

/* --------------------------------------------------------------- scores */
export function ScoreBar({
  value,
  label = 'Điểm',
  size = 'md',
  showValue = true,
}: {
  value: number
  label?: string
  size?: 'sm' | 'md' | 'lg'
  showValue?: boolean
}) {
  const t = useT()
  const filled = Math.round(value / 10)
  const c = scoreColor(value)
  const w = size === 'sm' ? 5 : size === 'lg' ? 10 : 7
  const h = size === 'sm' ? 10 : size === 'lg' ? 16 : 12
  return (
    <span
      className="inline-flex items-center gap-2"
      role="meter"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${t(label)}: ${value} ${t('trên')} 100`}
    >
      <span className="inline-flex gap-[2px]" aria-hidden>
        {Array.from({ length: 10 }, (_, i) => (
          <span
            key={i}
            style={{ width: w, height: h, background: i < filled ? c : 'rgba(var(--hl),.09)' }}
          />
        ))}
      </span>
      {showValue && (
        <span
          className={cx('num', size === 'lg' ? 'text-[15px]' : 'text-[12px]')}
          style={{ color: c, minWidth: 18, textAlign: 'right' }}
        >
          {value}
        </span>
      )}
    </span>
  )
}
/** `missing`: indexes with no analyst data, drawn as — (not a 0 score). */
export function HeatStrip({ scores, missing = [] }: { scores: number[]; missing?: number[] }) {
  const t = useT()
  const shown = (i: number) => (missing.includes(i) ? '—' : String(scores[i]))
  return (
    <span
      className="inline-flex gap-[2px]"
      role="img"
      aria-label={ANALYSTS.map((a, i) => `${t(a.name)} ${shown(i)}`).join(', ')}
    >
      {scores.map((v, i) => (
        <span
          key={i}
          title={`${t(ANALYSTS[i]?.name ?? '')}: ${shown(i)}`}
          className="num inline-flex h-[18px] w-[22px] items-center justify-center text-micro"
          style={
            missing.includes(i)
              ? { background: 'rgba(var(--hl),.06)', color: 'var(--subtle)' }
              : { background: mix(scoreColor(v), v >= 70 ? 85 : 70), color: 'var(--on-fill)' }
          }
        >
          {shown(i)}
        </span>
      ))}
    </span>
  )
}

/* ------------------------------------------------- freshness & session */
export function Freshness({
  state,
  small,
  closedAt,
}: {
  state?: FreshnessKey
  small?: boolean
  /** Closing date of the data shown (dd/mm); defaults to the app-wide snapshot date. */
  closedAt?: string
}) {
  const hm = useHm()
  const s = state ?? hm.freshEff
  const f = FRESHNESS[s]
  const { t, lang } = useI18n()
  const day = closedAt ?? hm.closedAt
  const label =
    s === 'closed'
      ? `${t('Dữ liệu đóng cửa')} ${day ?? ''}`.trim()
      : t(freshnessLabel(s, { closedAt: day, en: lang === 'en' }))
  return (
    <span
      className={cx(
        'f-mono inline-flex items-center gap-1.5 whitespace-nowrap',
        small ? 'text-micro' : 'text-micro',
      )}
      style={{ color: f.color }}
      role="status"
      aria-label={`${t('Độ tươi dữ liệu')}: ${label}`}
    >
      {s === 'realtime' ? (
        <span aria-hidden className="hm-dot glow-dot inline-block h-[7px] w-[7px]" />
      ) : (
        <span aria-hidden className="text-micro leading-none">
          {f.sym}
        </span>
      )}
      {label}
    </span>
  )
}
export function SessionState({ state }: { state?: SessionKey }) {
  const hm = useHm()
  const t = useT()
  const s = SESSIONS[state ?? hm.session]
  return (
    <span className="f-mono whitespace-nowrap text-micro" style={{ color: s.color }}>
      {t(s.label)}
    </span>
  )
}

/* --------------------------------------------------------------- locked */
/** Never renders real numbers: blurred placeholder + one benefit + upgrade CTA (09 §2.1). */
export function Locked({
  plan = 'pro',
  benefit,
  rows = 2,
  cols = 3,
  variant = 'block',
  className,
  minH,
}: {
  plan?: Exclude<Tier, 'free'>
  benefit?: string
  rows?: number
  cols?: number
  variant?: 'block' | 'inline'
  className?: string
  minH?: number
}) {
  const { upgrade } = useHm()
  const t = useT()
  const name = plan === 'max' ? 'Max' : 'Pro'
  if (variant === 'inline') {
    return (
      <span className={cx('inline-flex items-center gap-2', className)}>
        <span
          aria-hidden
          className="num select-none"
          style={{ filter: 'blur(3.5px)', opacity: 0.7 }}
        >
          ••.•• – ••.••
        </span>
        <button
          type="button"
          className="f-mono inline-flex items-center gap-1 text-micro c-lime hover:underline"
          onClick={() => upgrade(plan)}
          aria-label={`${t('Mở khoá bằng gói')} ${name}`}
        >
          <Lock size={10} /> {name.toUpperCase()}
        </button>
      </span>
    )
  }
  return (
    <div
      className={cx('bd relative overflow-hidden whitespace-normal', className)}
      style={{ minHeight: minH }}
      role="group"
      aria-label={`${t('Nội dung gói')} ${name}: ${benefit ? t(benefit) : ''}`}
    >
      <div
        aria-hidden
        className="grid select-none gap-2 p-3"
        style={{
          gridTemplateColumns: `repeat(${cols},minmax(0,1fr))`,
          filter: 'blur(5px)',
          opacity: 0.55,
        }}
      >
        {Array.from({ length: rows * cols }).map((_, i) => (
          <div key={i} className="bd bg-panel2 p-3">
            <div className="mb-3 h-[6px] w-14" style={{ background: 'rgba(var(--hl),.18)' }} />
            <div className="num text-[20px]">••.••</div>
          </div>
        ))}
      </div>
      <div
        className="absolute inset-0 flex items-center justify-center p-4"
        style={{
          background: 'linear-gradient(180deg, rgba(var(--bg-rgb),.25), rgba(var(--bg-rgb),.7))',
        }}
      >
        <div className="max-w-[360px] text-center">
          <div className="eyebrow inline-flex items-center gap-1.5">
            <Lock size={11} /> {t('GÓI')} {name.toUpperCase()}
          </div>
          {benefit && <p className="mt-2 text-[13px] leading-relaxed">{t(benefit)}</p>}
          <UiButton type="button" className="mt-3" onClick={() => upgrade(plan)}>
            {t('Nâng cấp')} {name}
          </UiButton>
        </div>
      </div>
    </div>
  )
}

/* -------------------------------------------------- loading / empty / error */
export function Skeleton({
  h = 12,
  w = '100%',
  className,
}: {
  h?: number
  w?: number | string
  className?: string
}) {
  return <UiSkeleton aria-hidden className={className} style={{ height: h, width: w }} />
}
export function SkeletonBlock({ lines = 4 }: { lines?: number }) {
  const t = useT()
  return (
    <div className="space-y-3" aria-busy="true" aria-label={t('Đang tải')}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} h={i === 0 ? 18 : 11} w={i === 0 ? '45%' : `${92 - i * 9}%`} />
      ))}
    </div>
  )
}
/** Minimal line-art for empty states (wave + crescent, or broken bars). */
export function LineArt({ kind = 'wave', size = 120 }: { kind?: 'wave' | 'bars'; size?: number }) {
  return (
    <svg width={size} height={size * 0.6} viewBox="0 0 120 72" fill="none" aria-hidden>
      <rect x="0.5" y="0.5" width="119" height="71" stroke="var(--line)" />
      {kind === 'wave' ? (
        <>
          <path
            d="M8 52 C 24 52, 28 30, 44 30 S 64 46, 78 40 S 98 18, 112 20"
            stroke="var(--lime-soft)"
            strokeWidth="1.2"
          />
          <path
            d="M8 60 C 26 60, 34 46, 50 46 S 72 56, 112 44"
            stroke="var(--subtle)"
            strokeWidth="1"
            strokeDasharray="2 3"
          />
          <circle cx="92" cy="22" r="7" stroke="var(--lime)" strokeWidth="1.2" />
          <circle cx="95" cy="20" r="6" fill="var(--panel)" />
        </>
      ) : (
        <>
          <path d="M14 56 H106" stroke="var(--line)" />
          <path
            d="M22 50 V30 M40 50 V22 M58 50 V36 M76 50 V26 M94 50 V40"
            stroke="var(--subtle)"
            strokeDasharray="2 3"
          />
          <path
            d="M50 18 L70 18 M60 8 L60 28"
            stroke="var(--coral)"
            strokeWidth="1.2"
            transform="rotate(45 60 18)"
          />
        </>
      )}
    </svg>
  )
}
export function EmptyState({
  title,
  desc,
  action,
  kind,
}: {
  title: ReactNode
  desc?: ReactNode
  action?: ReactNode
  kind?: 'wave' | 'bars'
}) {
  return (
    <UiEmpty className="gap-0 px-4 py-10">
      <EmptyHeader className="gap-0">
        <EmptyMedia className="mb-0">
          <LineArt kind={kind} />
        </EmptyMedia>
        <EmptyTitle className="f-head mt-5 text-[18px]">{title}</EmptyTitle>
        {desc && (
          <EmptyDescription className="mt-1.5 max-w-[42ch] text-[13px]">{desc}</EmptyDescription>
        )}
      </EmptyHeader>
      {action && <EmptyContent className="mt-4">{action}</EmptyContent>}
    </UiEmpty>
  )
}
/** Legacy empty box used by pre-port pages. */
export function Empty({ children = 'Chưa có dữ liệu.' }: { children?: ReactNode }) {
  const t = useT()
  return (
    <UiEmpty className="border px-5 py-12 text-sm text-muted-foreground">
      {typeof children === 'string' ? t(children) : children}
    </UiEmpty>
  )
}
export function ErrorState({
  text = 'Chưa tải được dữ liệu',
  onRetry,
  lines = 3,
}: {
  text?: string
  onRetry?: () => void
  lines?: number
}) {
  const t = useT()
  return (
    <div role="alert">
      <div className="space-y-3 opacity-60">
        {Array.from({ length: lines }).map((_, i) => (
          <Skeleton key={i} h={11} w={`${88 - i * 12}%`} />
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2 text-[13px]">
        <AlertTriangle size={14} className="c-coral" aria-hidden />
        <span className="c-muted">{t(text)}</span>
        {onRetry && (
          <>
            <span className="c-subtle">·</span>
            <UiButton
              variant="link"
              size="xs"
              className="h-auto px-0 text-[12px] c-lime"
              onClick={onRetry}
            >
              <RefreshCw size={12} /> {t('Thử lại')}
            </UiButton>
          </>
        )}
      </div>
    </div>
  )
}
export function ErrorMessage({ message }: { message: string }) {
  const { lang } = useI18n()
  return message ? (
    <Alert variant="destructive" className="my-3">
      <AlertDescription>{translateError(lang, message)}</AlertDescription>
    </Alert>
  ) : null
}

/* --------------------------------------------------------- tiny charts */
export function Spark({
  data,
  color = 'var(--lime)',
  w = 120,
  h = 34,
  fill = true,
}: {
  data: number[]
  color?: string
  w?: number
  h?: number
  fill?: boolean
}) {
  const gid = useId().replace(/:/g, '')
  if (data.length < 2) return null
  const min = Math.min(...data)
  const max = Math.max(...data)
  const pts = data.map((v, i) => [
    (i / (data.length - 1)) * w,
    h - 2 - ((v - min) / (max - min || 1)) * (h - 4),
  ])
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="block">
      {fill && (
        <>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity=".22" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${d} L${w} ${h} L0 ${h} Z`} fill={`url(#${gid})`} />
        </>
      )}
      <path d={d} fill="none" stroke={color} strokeWidth="1.3" />
    </svg>
  )
}

/** Flashes lime/coral for 400ms when `value` actually changes. */
export function Flash({
  value,
  children,
  className,
}: {
  value: number
  children: ReactNode
  className?: string
}) {
  const prev = useRef(value)
  const [f, setF] = useState('')
  useEffect(() => {
    if (value === prev.current) return
    const dir = value > prev.current ? 'flash-up' : 'flash-down'
    prev.current = value
    setF('')
    const a = requestAnimationFrame(() => setF(dir))
    const t = setTimeout(() => setF(''), 420)
    return () => {
      cancelAnimationFrame(a)
      clearTimeout(t)
    }
  }, [value])
  return <span className={cx(className, f)}>{children}</span>
}
export const Pct = ({ v, className }: { v: number; className?: string }) => (
  <span className={cx('num', className)} style={{ color: toneColor(v) }}>
    {fmtPct(v)}
  </span>
)

/* ------------------------------------------------------ segmented / tabs */
export interface SegOption<T extends string | number> {
  v: T
  l: ReactNode
  locked?: boolean
  lockNote?: string
}
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  size = 'md',
}: {
  options: (SegOption<T> | T)[]
  value: T
  onChange: (v: T) => void
  label: string
  size?: 'sm' | 'md'
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onChange(v as T)}
      aria-label={label}
      className="bd inline-flex w-auto gap-0"
    >
      {options.map((o) => {
        const opt: SegOption<T> = typeof o === 'object' ? o : { v: o, l: String(o) }
        return (
          <Radio.Root
            key={String(opt.v)}
            value={opt.v}
            disabled={opt.locked}
            title={opt.locked ? opt.lockNote : undefined}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap text-micro text-muted-foreground outline-none transition-colors select-none',
              'hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40',
              'data-checked:bg-primary data-checked:text-primary-foreground data-checked:hover:text-primary-foreground',
              'data-disabled:cursor-not-allowed data-disabled:opacity-60',
              size === 'sm' ? 'h-7 px-2' : 'h-8 px-2.5',
            )}
          >
            {opt.locked && <Lock size={9} aria-hidden />}
            {opt.l}
          </Radio.Root>
        )
      })}
    </RadioGroup>
  )
}
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { v: T; l: ReactNode }[]
  value: T
  onChange: (v: T) => void
  label: string
}) {
  return (
    <UiTabs value={value} onValueChange={(v) => onChange(v as T)} className="bd-b gap-0">
      <TabsList
        variant="line"
        aria-label={label}
        className="scroll-thin w-full justify-start overflow-x-auto overflow-y-hidden p-0"
      >
        {tabs.map((t) => (
          <TabsTrigger key={t.v} value={t.v} className="flex-none text-[12px]">
            {t.l}
          </TabsTrigger>
        ))}
      </TabsList>
    </UiTabs>
  )
}

/* ---------------------------------------------------------------- dialog */
/** Modal dialog (shadcn Dialog on Base UI): focus trap, Esc / outside click to close, focus restore. */
export function Dialog({
  open,
  onClose,
  title,
  eyebrow,
  children,
  footer,
  width = 460,
}: {
  open: boolean
  onClose: () => void
  title: string
  eyebrow?: ReactNode
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  const t = useT()
  return (
    <UiDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[92dvh] gap-5 overflow-y-auto p-5"
        style={{ maxWidth: `min(${width}px, calc(100% - 2rem))` }}
      >
        <DialogHeader className="pr-10">
          {eyebrow && <div className="eyebrow">{sectionLabel(eyebrow, t)}</div>}
          <DialogTitle className="f-head text-[20px] leading-tight">{title}</DialogTitle>
        </DialogHeader>
        <div>{children}</div>
        {footer && <DialogFooter>{footer}</DialogFooter>}
        <DialogClose
          aria-label={t('Đóng')}
          render={<UiButton variant="ghost" size="icon-sm" className="absolute right-3 top-3" />}
        >
          <X size={14} />
        </DialogClose>
      </DialogContent>
    </UiDialog>
  )
}
/** @deprecated pre-port API; renders the new Dialog. */
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  return (
    <Dialog open title={title} onClose={onClose} width={640}>
      {children}
    </Dialog>
  )
}

/* ------------------------------------------------------------------ misc */
export const Disclaimer = ({ className }: { className?: string }) => {
  const t = useT()
  return (
    <p className={cx('f-mono text-micro c-subtle', className)}>
      {t('Không phải khuyến nghị đầu tư.')}
    </p>
  )
}

/** Ticker chip + name, links to the stock detail page. */
export function StockLink({ stock }: { stock: { symbol: string; name: string } }) {
  return (
    <Link
      to="/dashboard/stocks/$symbol"
      params={{ symbol: stock.symbol.toLowerCase() }}
      className="group flex items-center gap-3"
    >
      <span className="bd bg-background f-mono grid size-9 shrink-0 place-items-center text-micro c-lime">
        {stock.symbol}
      </span>
      <span className="min-w-0">
        <strong className="f-mono text-sm ghv-lime">{stock.symbol}</strong>{' '}
        <TickerLogo symbol={stock.symbol} />
        <span className="mt-0.5 block max-w-48 truncate text-xs c-muted">{stock.name}</span>
      </span>
    </Link>
  )
}

/** On/off toggle (role="switch"). Use for settings that apply immediately. */
export function Switch({
  on,
  onChange,
  label,
  disabled,
}: {
  on: boolean
  onChange: (on: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <UiSwitch
      size="sm"
      checked={on}
      onCheckedChange={onChange}
      aria-label={label}
      disabled={disabled}
      className="shrink-0"
    />
  )
}
