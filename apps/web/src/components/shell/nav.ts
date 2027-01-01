/**
 * Dashboard navigation (09 §4): prototype `NAV` / `NAV_FLAT` with product routes.
 * Differences vs prototype: strategy → /dashboard/strategy, Tin tức added to
 * THỊ TRƯỜNG after Vĩ mô (D2), Design System is dev/staging only.
 */
import {
  Activity,
  Bell,
  Bot,
  GitCompareArrows,
  Sparkles,
  Briefcase,
  CandlestickChart,
  Compass,
  Filter,
  FlaskConical,
  Gauge,
  Globe,
  LayoutDashboard,
  LineChart,
  NotebookPen,
  Newspaper,
  Palette,
  Radar,
  Settings,
  SlidersHorizontal,
  Star,
  Wallet,
  Table2,
  Target,
  TrendingUp,
  Waves,
  type LucideIcon,
} from 'lucide-react'
import type { FileRoutesByTo } from '../../routeTree.gen'
import { FLAGS } from '../../lib/hm-state'

export type NavPath = keyof FileRoutesByTo
export type NavId =
  | 'overview'
  | 'strategy'
  | 'sectors'
  | 'macro'
  | 'news'
  | 'desk'
  | 'radar'
  | 'scr'
  | 'scr-perf'
  | 'scr-acc'
  | 'scr-bounce'
  | 'screener'
  | 'board'
  | 'chart'
  | 'factor-lab'
  | 'signal-perf'
  | 'ai'
  | 'agents'
  | 'compare'
  | 'watchlist'
  | 'portfolio'
  | 'net-worth'
  | 'journal'
  | 'alerts'
  | 'settings'
  | 'design'
  | 'landing'

export interface NavItem {
  id: NavId
  label: string
  icon: LucideIcon
  to: NavPath
  /** Collapsible parent: its rows live here; the parent itself is not a page. */
  children?: NavItem[]
  /** Set on flattened children: the parent's label (for the palette / breadcrumb). */
  parent?: string
}
export interface NavGroup {
  group: string
  items: NavItem[]
}

export const NAV: NavGroup[] = [
  {
    group: 'THỊ TRƯỜNG',
    items: [
      { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard, to: '/dashboard' },
      { id: 'strategy', label: 'Chiến lược chỉ số', icon: Compass, to: '/dashboard/strategy' },
      { id: 'sectors', label: 'Sóng ngành', icon: Waves, to: '/dashboard/sectors' },
      { id: 'macro', label: 'Vĩ mô', icon: Globe, to: '/dashboard/macro' },
      { id: 'news', label: 'Tin tức', icon: Newspaper, to: '/dashboard/news' },
    ],
  },
  {
    group: 'CƠ HỘI',
    items: [
      { id: 'desk', label: 'Bàn phân tích', icon: Table2, to: '/dashboard/analysis' },
      { id: 'radar', label: 'Radar mua sớm', icon: Radar, to: '/dashboard/radar' },
      {
        id: 'scr',
        label: 'Bộ lọc',
        icon: SlidersHorizontal,
        to: '/dashboard/screener/performance',
        children: [
          {
            id: 'scr-perf',
            label: 'Hiệu suất',
            icon: TrendingUp,
            to: '/dashboard/screener/performance',
          },
          {
            id: 'scr-acc',
            label: 'Tích lũy',
            icon: Target,
            to: '/dashboard/screener/accumulation',
          },
          {
            id: 'scr-bounce',
            label: 'Hồi & Điều chỉnh',
            icon: Activity,
            to: '/dashboard/screener/pullback',
          },
          {
            id: 'screener',
            label: 'Bộ lọc của bạn',
            icon: Filter,
            to: '/dashboard/screener/custom',
          },
        ],
      },
      { id: 'board', label: 'Bảng giá', icon: LineChart, to: '/dashboard/price-board' },
      { id: 'chart', label: 'Biểu đồ', icon: CandlestickChart, to: '/dashboard/chart' },
      {
        id: 'factor-lab',
        label: 'Factor Lab',
        icon: FlaskConical,
        to: '/dashboard/factor-lab',
      },
      {
        id: 'signal-perf',
        label: 'Hiệu suất tín hiệu',
        icon: Gauge,
        to: '/dashboard/hieu-suat-tin-hieu',
      },
    ],
  },
  {
    group: 'TRỢ LÝ AI',
    items: [
      { id: 'ai', label: 'Hỏi AI', icon: Sparkles, to: '/dashboard/ask-ai' },
      { id: 'agents', label: 'Agents', icon: Bot, to: '/dashboard/agents' },
      { id: 'compare', label: 'So sánh mã', icon: GitCompareArrows, to: '/dashboard/compare' },
    ],
  },
  {
    group: 'CỦA BẠN',
    items: [
      { id: 'watchlist', label: 'Watchlist', icon: Star, to: '/dashboard/watchlist' },
      { id: 'portfolio', label: 'Danh mục', icon: Briefcase, to: '/dashboard/portfolio' },
      { id: 'net-worth', label: 'Tổng tài sản', icon: Wallet, to: '/dashboard/tai-san' },
      { id: 'journal', label: 'Nhật ký luận điểm', icon: NotebookPen, to: '/dashboard/journal' },
      { id: 'alerts', label: 'Cảnh báo', icon: Bell, to: '/dashboard/alerts' },
    ],
  },
]

export const SETTINGS_ITEM: NavItem = {
  id: 'settings',
  label: 'Cài đặt',
  icon: Settings,
  to: '/dashboard/settings',
}
export const DESIGN_ITEM: NavItem = {
  id: 'design',
  label: 'Design System',
  icon: Palette,
  to: '/dashboard/design-system',
}
export const LANDING_ITEM: NavItem = {
  id: 'landing',
  label: 'Trang giới thiệu',
  icon: Compass,
  to: '/',
}

/** The Design System page exists only on dev/staging (route throws notFound otherwise). */
export const showDesignSystem = !!import.meta.env.DEV || FLAGS.demoTierSwitch

export const NAV_FLAT: NavItem[] = NAV.flatMap((g) =>
  g.items.flatMap((i) => (i.children ? i.children.map((c) => ({ ...c, parent: i.label })) : [i])),
).concat(
  // The Design System page stays reachable by URL on dev; it is not linked from the app.
  [SETTINGS_ITEM, LANDING_ITEM],
)

/** The collapsible parent id of a nav child (e.g. scr-acc → scr), else null. */
export function parentOf(id: NavId | null): NavId | null {
  return NAV.flatMap((g) => g.items).find((i) => i.children?.some((c) => c.id === id))?.id ?? null
}

const strip = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p)

/**
 * Which nav item is active for a pathname. Nested routes highlight their parent:
 * /dashboard/news/$slug → Tin tức, /dashboard/stocks/$symbol → Bàn phân tích
 * (prototype maps the stock page to the desk).
 */
export function activeNavId(pathname: string): NavId | null {
  const p = strip(pathname)
  if (p === '/dashboard') return 'overview'
  if (p.startsWith('/dashboard/stocks/')) return 'desk'
  let best: NavItem | null = null
  for (const it of NAV_FLAT) {
    if (it.to === '/' || it.to === '/dashboard') continue
    if ((p === it.to || p.startsWith(it.to + '/')) && (!best || it.to.length > best.to.length))
      best = it
  }
  return best?.id ?? null
}

/** Breadcrumb data for the top bar. */
export function routeMeta(pathname: string): {
  section: string | null
  path: string
  label: string
  stock?: string
} {
  const p = strip(pathname)
  const stock = /^\/dashboard\/stocks\/([^/]+)/.exec(p)?.[1]
  if (stock) return { section: 'Bàn phân tích', path: p, label: stock.toUpperCase(), stock }
  const id = activeNavId(p)
  const item = NAV_FLAT.find((n) => n.id === id)
  const group =
    NAV.find((g) => g.items.some((i) => i.id === id || i.id === parentOf(id)))?.group ?? null
  if (!item) return { section: null, path: p, label: 'VietLens' }
  return { section: group, path: p, label: item.label }
}
