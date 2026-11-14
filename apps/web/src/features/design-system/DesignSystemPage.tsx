/**
 * Internal Design System page (prototype `DSBlock` / `DesignSystem`, 09 §1).
 * Only reachable on dev/staging (route throws notFound otherwise), opened from the
 * avatar menu. Renders every primitive of components/ui.tsx in all its states.
 */
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, getRouteApi } from '@tanstack/react-router'
import { Lock, Plus, Star } from 'lucide-react'
import {
  Button,
  Dialog,
  Disclaimer,
  EmptyState,
  ErrorState,
  Field,
  Flash,
  Freshness,
  HeatStrip,
  Input,
  Locked,
  PageTitle,
  Panel,
  PhasePill,
  Pct,
  Pill,
  ScoreBar,
  Segmented,
  Select,
  SessionState,
  SkeletonBlock,
  Spark,
  StagePill,
  Tabs,
  VerdictPill,
} from '../../components/ui'
import { IndexChart } from '../../components/charts/IndexChart'
import { RRGChart } from '../../components/charts/RRGChart'
import { CandleChart } from '../../components/charts/CandleChart'
import { RadarScore } from '../../components/charts/RadarScore'
import { FlowBars } from '../../components/charts/FlowBars'
import { isLocked } from '../../lib/market/types'
import {
  FRESHNESS,
  PHASES,
  REGIMES,
  SENTIMENTS,
  SESSIONS,
  STAGES,
  TIERS,
  TIER_ORDER,
  VERDICTS,
  type Freshness as FreshnessKey,
  type PhaseKey,
  type SessionKey,
  type Tier,
  type VerdictKey,
} from '../../lib/domain'
import { MINUS, fmtP, mix } from '../../lib/format'
import { FLAGS, useHm } from '../../lib/hm-state'
import { type ThemePref } from '../../lib/theme'

/* Reference values of both palettes (mirror styles/hm.css + theme.css, 09 §2.4). */
const T_DARK = {
  background: '#0a0a0a',
  sidebar: '#171717',
  panel: '#171717',
  panel2: '#262626',
  accent: '#262626',
  popover: '#171717',
  foreground: '#fafafa',
  muted: '#a1a1a1',
  subtle: '#a1a1a1',
  line: '#ffffff1a',
  input: '#ffffff26',
  lime: '#d4f45a',
  limeFill: '#d4f45a',
  limeSoft: '#a9c454',
  coral: '#ff7355',
  gold: '#f6c76d',
  mint: '#8fe8bd',
  sky: '#b9c9ff',
  onFill: '#0a0a0a',
}
const T_LIGHT: typeof T_DARK = {
  background: '#ffffff',
  sidebar: '#fafafa',
  panel: '#ffffff',
  panel2: '#f5f5f5',
  accent: '#f5f5f5',
  popover: '#ffffff',
  foreground: '#0a0a0a',
  muted: '#737373',
  subtle: '#737373',
  line: '#e5e5e5',
  input: '#e5e5e5',
  lime: '#447108',
  limeFill: '#447108',
  limeSoft: '#557318',
  coral: '#c23d1d',
  gold: '#8f6200',
  mint: '#0f7556',
  sky: '#3b50bf',
  onFill: '#ffffff',
}
type PalKey = keyof typeof T_DARK
const TOKEN_ROWS: [string, PalKey, string][] = [
  ['--background', 'background', 'Nền ứng dụng'],
  ['--sidebar', 'sidebar', 'Sidebar, topbar'],
  ['--panel', 'panel', 'Nền khối'],
  ['--panel-2', 'panel2', 'Ô phụ, track'],
  ['--accent', 'accent', 'Hover, mục chọn'],
  ['--foreground', 'foreground', 'Chữ chính'],
  ['--muted-foreground', 'muted', 'Chữ phụ'],
  ['--subtle', 'subtle', 'Nhãn, trục'],
  ['--line', 'line', 'Đường kẻ 1px'],
  ['--lime', 'lime', 'Tăng · tích cực · chữ/biểu đồ'],
  ['--lime-fill', 'limeFill', 'Nền nút chính, huy hiệu'],
  ['--lime-soft', 'limeSoft', 'Eyebrow'],
  ['--coral', 'coral', 'Giảm · tiêu cực'],
  ['--gold', 'gold', 'Chờ · tham chiếu'],
  ['--mint', 'mint', 'Chờ điểm mua · R:R'],
  ['--sky', 'sky', 'Trung tính · MA50'],
  ['--on-fill', 'onFill', 'Chữ trên nền màu đặc'],
]

const SURFACES: [string, string, string][] = [
  ['background / ink', 'background', 'Nền ứng dụng, chữ trên nút lime'],
  ['sidebar', 'sidebar', 'Sidebar, topbar'],
  ['panel', 'panel', 'Nền khối'],
  ['panel-2 / muted', 'panel-2', 'Ô phụ, track thanh'],
  ['accent', 'accent', 'Hover, mục đang chọn'],
  ['popover', 'popover', 'Menu, dialog'],
  ['foreground', 'foreground', 'Chữ chính'],
  ['muted-foreground', 'muted-foreground', 'Chữ phụ · 7.4:1 trên panel'],
  ['subtle', 'subtle', 'Nhãn, trục · 5.3:1 trên panel'],
]
const SEMANTIC: [string, string][] = [
  ['lime', 'Primary · giá tăng · tích cực'],
  ['lime-soft', 'Eyebrow'],
  ['coral', 'Giá giảm · tiêu cực · huỷ'],
  ['gold', 'Cảnh báo · chờ · tham chiếu'],
  ['mint', 'Chờ điểm mua · R:R'],
  ['sky', 'Trung tính · thông tin · MA50'],
]
const LIVE_VARS = [...SURFACES.map((s) => s[1]), ...SEMANTIC.map((s) => s[0]), 'line', 'input']

/** Current computed value of CSS custom properties; re-read when the theme changes. */
function useCssVars(names: string[]) {
  const [vals, setVals] = useState<Record<string, string>>({})
  useEffect(() => {
    const root = document.documentElement
    const read = () => {
      const cs = getComputedStyle(root)
      setVals(Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(`--${n}`).trim()])))
    }
    read()
    const mo = new MutationObserver(read)
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
    // names is a module constant
  }, [])
  return vals
}

function DSBlock({
  n,
  title,
  desc,
  children,
}: {
  n: string
  title: string
  desc?: string
  children: ReactNode
}) {
  return (
    <section className="bd-t py-8 first:border-0" aria-label={title}>
      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <div>
          <div className="eyebrow">{n}</div>
          <h2 className="f-head mt-2 text-[24px] tracking-[-0.04em]">{title}</h2>
          {desc && <p className="mt-2 text-[13px] leading-relaxed c-muted">{desc}</p>}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  )
}

const Label = ({ children }: { children: ReactNode }) => (
  <div className="f-mono mb-3 text-micro c-subtle">{children}</div>
)

const route = getRouteApi('/dashboard/design-system')

const SPARK = Array.from({ length: 32 }, (_, i) => 30 + Math.sin(i / 3) * 4 + i * 0.35)
const fmtLimit = (v: number) => (Number.isFinite(v) ? String(v) : 'Không giới hạn')

export function DesignSystemPage() {
  const hm = useHm()
  const css = useCssVars(LIVE_VARS)
  const [demoV, setDemoV] = useState(34.85)
  const [seg, setSeg] = useState('6M')
  const [tab, setTab] = useState<'fin' | 'flow' | 'holders' | 'events'>('fin')
  const [dialog, setDialog] = useState(false)
  const [rrgSel, setRrgSel] = useState<string | null>(null)
  const sample = route.useLoaderData()

  return (
    <>
      <PageTitle
        eyebrow="00 / DESIGN SYSTEM · v1.0"
        title="Terminal theo phong cách biên tập."
        desc="Nguồn sự thật cho Horsemoon: token màu, kiểu chữ và thành phần. Mọi góc vuông, đường kẻ 1px, số luôn mono và căn phải. Một khối panel-glow duy nhất cho mỗi trang."
      />
      <div className="hm-panel px-5 md:px-8">
        <DSBlock
          n="00 / HAI CHẾ ĐỘ"
          title="Tối và Sáng"
          desc="Cùng một thương hiệu, hai bề mặt. Chế độ sáng giữ lime tươi cho nút và huy hiệu, nhưng đổi lime, coral, gold, mint, sky sang tông đậm để chữ và biểu đồ đạt WCAG AA (≥ 4.5:1) trên nền trắng. Logo và khối CTA coral giữ nguyên màu thương hiệu ở cả hai chế độ."
        >
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <span className="f-mono text-micro c-subtle">ĐANG XEM</span>
            {FLAGS.lightTheme ? (
              <Segmented<ThemePref>
                size="sm"
                label="Giao diện"
                value={hm.themePref}
                onChange={hm.setTheme}
                options={[
                  { v: 'dark', l: 'Tối' },
                  { v: 'light', l: 'Sáng' },
                  { v: 'system', l: 'Hệ thống' },
                ]}
              />
            ) : (
              <span className="text-[12px] c-muted">
                Tối · nút chuyển giao diện đang ẩn (HM_LIGHT_THEME, D3).
              </span>
            )}
          </div>
          <div className="scroll-thin bd overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Tối (Dark)</th>
                  <th>Sáng (Light)</th>
                  <th>Vai trò</th>
                </tr>
              </thead>
              <tbody>
                {TOKEN_ROWS.map(([tok, k, role]) => (
                  <tr key={tok}>
                    <td className="f-mono text-[12px]">{tok}</td>
                    {[T_DARK, T_LIGHT].map((pal, i) => (
                      <td key={i}>
                        <span className="inline-flex items-center gap-2">
                          <span
                            aria-hidden
                            className="inline-block h-5 w-5"
                            style={{
                              background: pal[k],
                              border: '1px solid rgba(128,128,128,.35)',
                            }}
                          />
                          <span className="num text-[12px]">{pal[k]}</span>
                        </span>
                      </td>
                    ))}
                    <td className="text-[12px] c-muted">{role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {(
              [
                ['dark', T_DARK, 'Tối'],
                ['light', T_LIGHT, 'Sáng'],
              ] as const
            ).map(([k, pal, name]) => (
              <div
                key={k}
                className="p-4"
                style={{
                  background: pal.panel,
                  border: `1px solid ${pal.line}`,
                  color: pal.foreground,
                }}
              >
                <div
                  className="f-mono text-micro tracking-[0.12em]"
                  style={{ color: pal.limeSoft }}
                >
                  {name.toUpperCase()} / XEM TRƯỚC
                </div>
                <div className="f-head mt-2 text-[22px]">Uptrend xác nhận</div>
                <div className="num mt-3 flex items-center gap-3 text-[13px]">
                  <span>34.85</span>
                  <span style={{ color: pal.lime }}>+4.18%</span>
                  <span style={{ color: pal.coral }}>{MINUS}0.21%</span>
                  <span style={{ color: pal.gold }}>±0.00%</span>
                </div>
                <div className="mt-3 flex gap-2">
                  <span
                    className={cn(buttonVariants({ size: 'sm' }))}
                    style={{ background: pal.limeFill, color: pal.onFill }}
                  >
                    Nâng cấp Pro
                  </span>
                  <span
                    className={cn(buttonVariants({ size: 'sm' }))}
                    style={{ border: `1px solid ${pal.line}`, color: pal.foreground }}
                  >
                    Đặt cảnh báo
                  </span>
                </div>
                <p className="mt-3 text-[12px]" style={{ color: pal.muted }}>
                  Không phải khuyến nghị đầu tư.
                </p>
              </div>
            ))}
          </div>
        </DSBlock>

        <DSBlock
          n="01 / MÀU NỀN & CHỮ"
          title="Bề mặt"
          desc="Xanh mực rất tối, độ sáng tăng dần theo cấp bề mặt. Đường kẻ là trắng-xanh 12%. Không dùng bóng đổ."
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SURFACES.map(([k, v, d]) => (
              <div key={k} className="bd">
                <div
                  className="h-16"
                  style={{ background: `var(--${v})`, borderBottom: '1px solid var(--line)' }}
                />
                <div className="p-2.5">
                  <div className="f-mono text-micro">--{k.split(' ')[0]}</div>
                  <div className="num text-micro c-subtle">{css[v] || '—'}</div>
                  <div className="mt-1 text-micro c-muted">{d}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div className="bd p-2.5">
              <div
                className="h-6"
                style={{
                  borderTop: '1px solid var(--line)',
                  borderBottom: '1px solid var(--line)',
                }}
              />
              <div className="f-mono mt-2 text-micro">--line / --border</div>
              <div className="num text-micro c-subtle">{css.line || '—'} · 1px hairline</div>
            </div>
            <div className="bd p-2.5">
              <div className="h-6" style={{ border: '1px solid var(--input)' }} />
              <div className="f-mono mt-2 text-micro">--input</div>
              <div className="num text-micro c-subtle">{css.input || '—'}</div>
            </div>
          </div>
        </DSBlock>

        <DSBlock
          n="02 / MÀU NGỮ NGHĨA"
          title="Tín hiệu"
          desc="Lime = tăng, coral = giảm, gold = tham chiếu/chờ. Màu luôn đi kèm dấu +/− hoặc nhãn chữ."
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SEMANTIC.map(([k, d]) => (
              <div key={k} className="bd flex">
                <div className="w-14 shrink-0" style={{ background: `var(--${k})` }} />
                <div className="min-w-0 p-2.5">
                  <div className="f-mono text-micro">--{k}</div>
                  <div className="num text-micro c-subtle">{css[k] || '—'}</div>
                  <div className="mt-0.5 text-micro c-muted">{d}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center gap-1">
            <span className="f-mono mr-2 text-micro c-subtle">CHART</span>
            {['lime', 'mint', 'coral', 'gold', 'sky'].map((c, i) => (
              <span
                key={c}
                className="f-mono flex h-6 max-w-[80px] flex-1 items-center justify-center text-micro"
                style={{ background: `var(--${c})`, color: 'var(--background)' }}
              >
                {i + 1}
              </span>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-4 text-[13px]">
            <Pct v={4.18} /> <Pct v={-0.21} /> <Pct v={0} />{' '}
            <span className="num">1.250.000.000 ₫</span>
            <span className="num">742 tỷ</span> <span className="num">34.85</span>
            <Spark data={SPARK} />
          </div>
        </DSBlock>

        <DSBlock
          n="03 / KIỂU CHỮ"
          title="Ba họ chữ, ba nhiệm vụ"
          desc="Space Grotesk cho tiêu đề (500, tracking âm mạnh). Be Vietnam Pro cho nội dung, đủ dấu tiếng Việt. IBM Plex Mono cho số, mã, nhãn."
        >
          <div className="space-y-5">
            {(
              [
                [
                  'Display · 56/0.98 · −0.068em',
                  <div className="f-head text-[44px] leading-[0.98] tracking-[-0.04em] md:text-[56px]">
                    Thấy con sóng trước đám đông.
                  </div>,
                ],
                [
                  'H1 · 34 · −0.06em',
                  <div className="f-head text-[34px] leading-tight tracking-[-0.04em]">
                    Uptrend xác nhận
                  </div>,
                ],
                [
                  'H2 · 20 · −0.04em',
                  <div className="f-head text-[20px] tracking-[-0.04em]">
                    Kết luận của trưởng phân tích
                  </div>,
                ],
                [
                  'Body · 14/1.5 · Be Vietnam Pro',
                  <p className="max-w-[60ch] text-[14px]">
                    Độ rộng thị trường cải thiện: 62% cổ phiếu nằm trên MA50, dòng tiền đang lan
                    rộng ra nhiều mã ngoài nhóm trụ.
                  </p>,
                ],
                [
                  'Small · 12.5 · muted',
                  <p className="text-[13px] c-muted">
                    Không phải khuyến nghị đầu tư. Dữ liệu trễ 15 phút với gói Free.
                  </p>,
                ],
                [
                  'Eyebrow · Mono 10 · 0.17em · lime-soft',
                  <div className="eyebrow">SÓNG NGÀNH</div>,
                ],
                [
                  'Numbers · Mono · tabular · right',
                  <div className="num max-w-[220px] text-right text-[22px] leading-tight">
                    34.85
                    <br />
                    128.40
                    <br />
                    1,284.36
                  </div>,
                ],
              ] as [string, ReactNode][]
            ).map(([k, el]) => (
              <div key={k} className="grid items-baseline gap-2 md:grid-cols-[200px_1fr]">
                <span className="f-mono text-micro c-subtle">{k}</span>
                {el}
              </div>
            ))}
          </div>
        </DSBlock>

        <DSBlock
          n="04 / NÚT"
          title="Hành động"
          desc="Primary lime chỉ dùng cho hành động chính của khối. Secondary: viền hairline, hover nền lime/10 chữ lime. Focus: viền lime 2px."
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button>Nâng cấp Pro</Button>
            <Button>
              <Plus size={13} aria-hidden /> Ghi giao dịch
            </Button>
            <Button secondary>Đặt cảnh báo</Button>
            <Button secondary>
              <Star size={13} aria-hidden /> Watchlist
            </Button>
            <Button ghost>Hủy</Button>
            <Button disabled>Đang lưu…</Button>
            <Button secondary disabled>
              <Lock size={12} aria-hidden /> Gói Pro
            </Button>
            <Button secondary small>
              Nhỏ · 28px
            </Button>
          </div>
          <div className="mt-4">
            <Segmented<string>
              label="Demo khung thời gian"
              value={seg}
              onChange={setSeg}
              options={['3M', '6M', '1Y', { v: '5Y', l: '5Y', locked: true, lockNote: 'Gói Max' }]}
            />
          </div>
        </DSBlock>

        <DSBlock
          n="05 / Ô NHẬP"
          title="Nhập liệu"
          desc="Nền ink, viền --input, focus viền lime. Nhãn mono 12px viết hoa."
        >
          <div className="grid max-w-[900px] gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Mã cổ phiếu">
              <Input placeholder="SSI" />
            </Field>
            <Field label="Ngành">
              <Select defaultValue="ck">
                <option value="ck">Chứng khoán</option>
                <option value="thep">Thép & Vật liệu</option>
              </Select>
            </Field>
            <Field label="Ngưỡng giá" hint="Đơn vị nghìn ₫">
              <Input className="num text-right" defaultValue="33.20" inputMode="decimal" />
            </Field>
            <Field label="Early tối thiểu · 60">
              <input type="range" className="h-[34px] w-full" min={0} max={100} defaultValue={60} />
            </Field>
          </div>
          <label className="mt-3 flex items-center gap-2 text-[13px] c-muted">
            <input type="checkbox" defaultChecked /> Nhận cảnh báo qua Email
          </label>
        </DSBlock>

        <DSBlock
          n="06 / PILL & NHÃN"
          title="Trạng thái"
          desc="Mono 11px (text-micro), viền hairline cùng màu, nền 8%. Luôn có chữ, không bao giờ chỉ là chấm màu."
        >
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(VERDICTS) as VerdictKey[]).map((v) => (
                <VerdictPill key={v} v={v} />
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(PHASES) as PhaseKey[]).map((p) => (
                <PhasePill key={p} p={p} />
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STAGES.map((s) => (
                <StagePill key={s} s={s} size="sm" />
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(REGIMES).map(([k, r]) => (
                <Pill key={k} color={r.color} solid>
                  {r.label}
                </Pill>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.values(SENTIMENTS).map((s) => (
                <Pill key={s.label} size="sm" color={s.color}>
                  {s.sign} {s.label}
                </Pill>
              ))}
              <Pill size="sm" color="var(--sky)">
                VN30
              </Pill>
              <Pill size="sm">HOSE</Pill>
            </div>
          </div>
        </DSBlock>

        <DSBlock
          n="07 / PANEL"
          title="Khối nội dung"
          desc="Panel thường cho mọi khối; panel-glow (viền lime/25 + quầng rất nhẹ) chỉ một lần mỗi trang cho khối quan trọng nhất."
        >
          <div className="grid gap-3 md:grid-cols-2">
            <Panel
              eyebrow="03 / PANEL"
              title="Khối tiêu chuẩn"
              right={<Freshness state="realtime" small />}
            >
              <p className="text-[13px] c-muted">
                Nền --panel, viền 1px --line, padding 16–20px, eyebrow + tiêu đề.
              </p>
            </Panel>
            <Panel glow eyebrow="01 / PANEL-GLOW" title="Khối quan trọng nhất trang">
              <p className="text-[13px] c-muted">
                Ví dụ: Chế độ thị trường, RRG, Kết luận của trưởng phân tích.
              </p>
            </Panel>
          </div>
        </DSBlock>

        <DSBlock
          n="08 / SCOREBAR & HEATSTRIP"
          title="Điểm 0–100"
          desc="10 ô vuông: lime ≥ 70, gold 45–69, coral < 45. Luôn hiện số bên cạnh."
        >
          <div className="flex flex-wrap items-center gap-8">
            <ScoreBar value={92} size="lg" /> <ScoreBar value={58} />{' '}
            <ScoreBar value={31} size="sm" />
            <HeatStrip scores={[92, 74, 88, 90, 81, 68]} />
            <HeatStrip scores={[38, 52, 41, 30, 47, 60]} />
          </div>
        </DSBlock>

        <DSBlock
          n="09 / LOCKED & GÓI"
          title="Nội dung theo gói"
          desc="Làm mờ nội dung giả (••.••), không bao giờ render số thật. Overlay nhẹ, eyebrow gói, một câu lợi ích cụ thể, một nút. Không tự bật popup."
        >
          <div className="grid gap-3 md:grid-cols-[1.4fr_1fr]">
            <div className="space-y-3">
              <Locked benefit="Gói Pro hiện vùng mua, dừng lỗ, 2 mục tiêu và tỷ trọng gợi ý cho từng mã." />
              <Locked
                plan="max"
                rows={1}
                benefit="Gói Max mở nến 1 phút trong phiên và đuôi RRG 12 tuần."
              />
            </div>
            <div className="bd space-y-3 p-4">
              <div className="f-mono text-micro c-subtle">INLINE</div>
              <div className="flex items-center justify-between text-[13px]">
                <span className="c-muted">Vùng mua</span>
                <Locked variant="inline" />
              </div>
              <div className="flex items-center justify-between text-[13px]">
                <span className="c-muted">Dừng lỗ</span>
                <Locked variant="inline" />
              </div>
              <div className="pt-2">
                <span className="f-mono text-micro c-subtle">
                  SO SÁNH GÓI · ĐANG DÙNG {TIERS[hm.tier].name.toUpperCase()}
                </span>
              </div>
              <div className="scroll-thin overflow-x-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Hạn mức</th>
                      {TIER_ORDER.map((t) => (
                        <th key={t} style={t === hm.tier ? { color: 'var(--lime)' } : undefined}>
                          {TIERS[t].name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        ['Giá', (t: Tier) => TIERS[t].quote],
                        ['Radar', (t: Tier) => TIERS[t].radar],
                        ['Cảnh báo', (t: Tier) => String(TIERS[t].alerts)],
                        ['Kênh', (t: Tier) => TIERS[t].channels.join(', ')],
                        ['Intraday', (t: Tier) => TIERS[t].intraday],
                        ['Lịch sử nến', (t: Tier) => `${TIERS[t].chartYears} năm`],
                        ['Watchlist', (t: Tier) => fmtLimit(TIERS[t].watchlistMax)],
                      ] as [string, (t: Tier) => string][]
                    ).map(([k, f]) => (
                      <tr key={k}>
                        <td className="!py-2 text-[12px] c-muted">{k}</td>
                        {TIER_ORDER.map((t) => (
                          <td key={t} className="f-mono !py-2 text-micro">
                            {f(t)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </DSBlock>

        <DSBlock
          n="10 / ĐỘ TƯƠI DỮ LIỆU"
          title="Freshness & phiên"
          desc="Một badge ở topbar và trên từng khối. Phiên: 09:00–11:30, 13:00–14:30, ATC 14:30–14:45."
        >
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            {(Object.keys(FRESHNESS) as FreshnessKey[]).map((f) => (
              <Freshness key={f} state={f} />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
            {(Object.keys(SESSIONS) as SessionKey[]).map((s) => (
              <SessionState key={s} state={s} />
            ))}
          </div>
          <div className="mt-5 flex items-center gap-3">
            <span className="f-mono text-micro c-subtle">FLASH 400ms</span>
            <Flash value={demoV} className="num px-1 text-[22px]">
              {fmtP(demoV)}
            </Flash>
            <Button secondary small onClick={() => setDemoV((v) => +(v + 0.05).toFixed(2))}>
              +0.05
            </Button>
            <Button secondary small onClick={() => setDemoV((v) => +(v - 0.05).toFixed(2))}>
              {MINUS}0.05
            </Button>
          </div>
        </DSBlock>

        <DSBlock
          n="11 / TRẠNG THÁI"
          title="Loading · Empty · Error"
          desc="Trang không bao giờ vỡ: một khối thiếu dữ liệu chỉ hiện skeleton và lời nhắn thử lại."
        >
          <div className="grid gap-3 md:grid-cols-3">
            <div className="bd p-4">
              <Label>LOADING</Label>
              <SkeletonBlock lines={5} />
            </div>
            <div className="bd">
              <div className="f-mono p-4 pb-0 text-micro c-subtle">EMPTY</div>
              <EmptyState
                title="Chưa có mã nào"
                desc="Thêm 3–5 mã dẫn dắt từ ngành Sóng mạnh."
                action={
                  <Link
                    to="/dashboard/sectors"
                    className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                  >
                    Mở Sóng ngành
                  </Link>
                }
              />
            </div>
            <div className="bd p-4">
              <Label>ERROR</Label>
              <ErrorState onRetry={() => undefined} lines={4} />
            </div>
          </div>
        </DSBlock>

        <DSBlock
          n="12 / TABS & DIALOG"
          title="Chuyển ngữ cảnh"
          desc="Tabs gạch chân lime cho các nhóm dữ liệu cùng một mã. Dialog có bẫy focus, Esc để đóng, focus trả về nút mở."
        >
          <Tabs
            label="Dữ liệu doanh nghiệp (demo)"
            value={tab}
            onChange={setTab}
            tabs={[
              { v: 'fin', l: 'Tài chính' },
              { v: 'flow', l: 'Khối ngoại' },
              { v: 'holders', l: 'Cổ đông' },
              { v: 'events', l: 'Sự kiện' },
            ]}
          />
          <p className="pt-3 text-[13px] c-muted" role="tabpanel">
            Đang xem tab:{' '}
            {{ fin: 'Tài chính', flow: 'Khối ngoại', holders: 'Cổ đông', events: 'Sự kiện' }[tab]}.
          </p>
          <div className="mt-4">
            <Button secondary onClick={() => setDialog(true)}>
              Mở dialog mẫu
            </Button>
          </div>
          <Dialog
            open={dialog}
            onClose={() => setDialog(false)}
            eyebrow="CẢNH BÁO GIÁ"
            title="Đặt cảnh báo cho SSI"
            footer={
              <>
                <Button ghost onClick={() => setDialog(false)}>
                  Hủy
                </Button>
                <Button onClick={() => setDialog(false)}>Lưu cảnh báo</Button>
              </>
            }
          >
            <Field label="Ngưỡng giá" hint="Đơn vị nghìn ₫">
              <Input className="num text-right" defaultValue="33.20" inputMode="decimal" />
            </Field>
            <Disclaimer className="mt-4" />
          </Dialog>
        </DSBlock>

        <DSBlock
          n="13 / LƯỚI & KHOẢNG CÁCH"
          title="Mật độ terminal, có chỗ thở"
          desc="Lưới 12 cột, gap 12px, padding khối 16–24px. Breakpoint: 390 · 768 · 1024 · 1440."
        >
          <div className="grid grid-cols-12 gap-3">
            {Array.from({ length: 12 }).map((_, i) => (
              <div
                key={i}
                className="num flex h-10 items-center justify-center text-micro c-subtle"
                style={{
                  background: mix('var(--lime)', 7),
                  border: `1px dashed ${mix('var(--lime)', 25)}`,
                }}
              >
                {i + 1}
              </div>
            ))}
          </div>
          <div className="f-mono mt-3 flex flex-wrap gap-2 text-micro c-muted">
            {[4, 8, 12, 16, 20, 24, 32].map((v) => (
              <span key={v} className="inline-flex items-center gap-1.5">
                <span className="bg-lime" style={{ width: v, height: 8 }} />
                {v}
              </span>
            ))}
          </div>
        </DSBlock>
        <DSBlock
          n="14 / BIỂU ĐỒ"
          title="Chart"
          desc="SVG thuần hoặc canvas, màu đọc từ CSS variables. Mọi biểu đồ có bản tóm tắt dạng text cho trình đọc màn hình. Dữ liệu mẫu lấy từ snapshot."
        >
          <ChartGallery sample={sample} tier={hm.tier} selected={rrgSel} onSelect={setRrgSel} />
        </DSBlock>
      </div>
    </>
  )
}

type Sample = ReturnType<typeof route.useLoaderData>

function ChartGallery({
  sample,
  tier,
  selected,
  onSelect,
}: {
  sample: Sample
  tier: Tier
  selected: string | null
  onSelect: (id: string | null) => void
}) {
  const { overview, asOf, bars, stock } = sample
  const plan = stock && !isLocked(stock.plan) ? stock.plan : null
  const planState = tier === 'free' ? 'locked' : plan ? 'open' : 'none'
  return (
    <div className="space-y-6">
      <div>
        <Label>INDEXCHART · VNINDEX 6 THÁNG</Label>
        <IndexChart
          data={overview.vnindex}
          marker={overview.ftdIndex}
          asOf={asOf}
          change={overview.indices[0]?.change}
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="min-w-0">
          <Label>RRGCHART · ĐUÔI {Math.max(...TIERS[tier].tails)} TUẦN</Label>
          <RRGChart
            sectors={overview.sectors}
            tail={Math.max(...TIERS[tier].tails)}
            selected={selected}
            onSelect={(id) => onSelect(id === selected ? null : id)}
          />
        </div>
        <div className="min-w-0 space-y-6">
          {stock && (
            <div>
              <Label>RADARSCORE · {stock.symbol}</Label>
              <RadarScore
                scores={stock.scores}
                center={stock.convergence}
                size={260}
                locked={tier === 'free'}
              />
            </div>
          )}
          <div>
            <Label>FLOWBARS · KHỐI NGOẠI RÒNG</Label>
            <FlowBars
              rows={overview.sectors.slice(0, 6)}
              field="foreignNet"
              labelKey="short"
              label="Khối ngoại ròng theo ngành"
            />
          </div>
        </div>
      </div>
      {stock && (
        <div>
          <Label>
            CANDLECHART · {stock.symbol} · GÓI {TIERS[tier].name.toUpperCase()}
          </Label>
          <CandleChart
            symbol={stock.symbol}
            bars={bars}
            pivot={stock.pivot}
            tier={tier}
            plan={planState === 'open' ? plan : null}
            planState={planState}
          />
        </div>
      )}
    </div>
  )
}
