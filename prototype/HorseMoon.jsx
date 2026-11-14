/* ==========================================================================
   HORSEMOON — "Editorial terminal" · Design System v1 + 4 màn hình chính
   Single-file React artifact · Tailwind (layout) · lucide-react (icons)

   Mục lục
   0. Tokens & global CSS
   1. Mock data (theo domain): market · sectors · stocks · SSI detail · news · alerts
   2. Helpers: format, seeded RNG, indicators, hooks
   3. Primitives: Panel, PageTitle, Pill, ScoreBar, HeatStrip, Freshness, Locked,
      Btn, Skeleton, EmptyState, ErrorState, Spark, Dialog, Flash
   4. Charts: IndexChart, RRGChart, CandleChart, RadarScore, FlowBars
   5. Domain: StockTable, PlanGrid, AnalystCard, TierSwitch
   6. Shell: Sidebar, Topbar, CommandPalette, MobileTabBar, Drawer, Footer, AppShell
   7. Pages: Overview, SectorWaves, AnalysisDesk, StockDetail, Watchlist,
      AI workspace (AIChat, AgentsPage, ComparePage),
      Strategy, Macro, Radar, Screener, Board, Portfolio, Journal, Alerts, Settings,
      404 fallback, DesignSystem
   ========================================================================== */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bell,
  BellRing,
  Captions,
  Check,
  Clock,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  CornerDownLeft,
  Globe,
  LayoutDashboard,
  LineChart,
  Lock,
  LogOut,
  Menu,
  Moon,
  Minus,
  NotebookPen,
  Palette,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sun,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Table2,
  Target,
  Waves,
  X,
  Zap,
  Activity,
  ArrowUp,
  AtSign,
  Bot,
  CalendarClock,
  CircleCheck,
  CircleStop,
  Copy,
  Database,
  FileText,
  GitCompareArrows,
  Paperclip,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  BookOpen,
  CreditCard,
  Download,
  Eye,
  Filter,
  History,
  KeyRound,
  Laptop,
  Mail,
  MessageCircle,
  Monitor,
  Pencil,
  Send,
  Smartphone,
  Trash2,
  TrendingDown,
  TrendingUp,
  User,
  Wallet,
  Webhook,
} from 'lucide-react';
import * as THREE from 'three';

/* ==========================================================================
   0. TOKENS & GLOBAL CSS
   ========================================================================== */
/* Dark mode = the original Horsemoon palette. Light mode = same brand, paper-white surfaces,
   accent colours deepened so text/marks pass WCAG AA (≥4.5:1) on white. */
const T_DARK = {
  background: '#07110d',
  sidebar: '#09150f',
  panel: '#102019',
  panel2: '#14271f',
  accent: '#1a3126',
  popover: '#12231b',
  foreground: '#eff5e9',
  muted: '#9bab9d',
  subtle: '#82958a',
  line: '#ebf4e71f',
  input: '#ebf4e72e',
  lime: '#d4f45a',
  limeFill: '#d4f45a',
  limeSoft: '#a9c454',
  coral: '#ff7355',
  gold: '#f6c76d',
  mint: '#8fe8bd',
  sky: '#b9c9ff',
  onFill: '#07110d',
  hl: '235,244,231',
  bgRGB: '7,17,13',
  sideRGB: '9,21,15',
};
const T_LIGHT = {
  background: '#ffffff',
  sidebar: '#f8faf5',
  panel: '#ffffff',
  panel2: '#f3f6ef',
  accent: '#e8efdc',
  popover: '#ffffff',
  foreground: '#0b1611',
  muted: '#47564d',
  subtle: '#5f6e65',
  line: '#0b161124',
  input: '#0b16113d',
  lime: '#447108',
  limeFill: '#d4f45a',
  limeSoft: '#557318',
  coral: '#c23d1d',
  gold: '#8f6200',
  mint: '#0f7556',
  sky: '#3b50bf',
  onFill: '#ffffff',
  hl: '11,22,17',
  bgRGB: '255,255,255',
  sideRGB: '248,250,245',
};
/** Live palette read by charts, canvases and SVG. AppShell swaps it when the theme changes. */
const T = { ...T_DARK };
/** Fixed brand colours (logo, coral CTA) — identical in both modes. */
const BRAND = { lime: '#d4f45a', ink: '#07110d', coral: '#ff7355', paper: '#eff5e9' };

const GLOBAL_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@300;400;500;600&family=IBM+Plex+Mono:wght@400;500&family=Space+Grotesk:wght@400;500;600&display=swap');
@layer components{
.hm{--background:#07110d;--ink:#07110d;--sidebar:#09150f;--panel:#102019;--panel-2:#14271f;--accent:#1a3126;--popover:#12231b;
--foreground:#eff5e9;--muted-foreground:#9bab9d;--subtle:#82958a;--line:#ebf4e71f;--input:#ebf4e72e;
--lime:#d4f45a;--lime-soft:#a9c454;--coral:#ff7355;--gold:#f6c76d;--mint:#8fe8bd;--sky:#b9c9ff;--sidebar-accent:#d4f45a17;
--s1:#7fa02a;--s2:#3987e5;--s3:#c98500;--s4:#d55181;--lime-fill:#d4f45a;--lime-fill-hover:#e3fb7f;--on-fill:#07110d;--hl:235,244,231;--lime-rgb:212,244,90;--glow-from:#172b20;--glow-to:#102019;
background:var(--background);color:var(--foreground);font-family:'Be Vietnam Pro',system-ui,sans-serif;font-size:14px;line-height:1.5;
-webkit-font-smoothing:antialiased;min-height:100vh;color-scheme:dark}
.hm[data-theme=light]{--background:#ffffff;--sidebar:#f8faf5;--panel:#ffffff;--panel-2:#f3f6ef;--accent:#e8efdc;--popover:#ffffff;
--foreground:#0b1611;--muted-foreground:#47564d;--subtle:#5f6e65;--line:#0b161124;--input:#0b16113d;
--lime:#447108;--lime-soft:#557318;--coral:#c23d1d;--gold:#8f6200;--mint:#0f7556;--sky:#3b50bf;--sidebar-accent:#4471081a;
--s1:#5f8a12;--s2:#2a78d6;--s3:#b07a00;--s4:#d55181;--lime-fill:#d4f45a;--lime-fill-hover:#c8ec3e;--on-fill:#ffffff;--hl:11,22,17;--lime-rgb:68,113,8;--glow-from:#f4fadf;--glow-to:#ffffff;color-scheme:light}
.hv-lime:hover,.group:hover .ghv-lime{color:var(--lime)!important}.hv-fg:hover,.group:hover .ghv-fg{color:var(--foreground)!important}.hv-coral:hover{color:var(--coral)!important}
.hv-limebg:hover{background:rgba(var(--lime-rgb),.09)}.hv-wash:hover{background:rgba(var(--hl),.05)}.hv-border:hover{border-color:rgba(var(--hl),.32)!important}
.ph-subtle::placeholder{color:var(--subtle)}
.bg-limefill{background:var(--lime-fill)}
.hm[data-theme=light] .hm-panel{box-shadow:0 1px 2px rgba(11,22,17,.04),0 12px 28px -20px rgba(11,22,17,.14)}
.hm *,.hm *::before,.hm *::after{border-radius:0!important;box-sizing:border-box;border-color:var(--line)}
.hm .hm-dot{border-radius:50%!important}
:where(.hm) button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;padding:0}
:where(.hm) button:disabled{cursor:not-allowed}
.hm :focus{outline:none}
.hm :focus-visible{outline:2px solid var(--lime);outline-offset:2px}
.f-head{font-family:'Space Grotesk',sans-serif;font-weight:500;letter-spacing:-0.05em}
.f-mono{font-family:'IBM Plex Mono',ui-monospace,monospace}
.num{font-family:'IBM Plex Mono',ui-monospace,monospace;font-variant-numeric:tabular-nums;letter-spacing:-0.01em}
.eyebrow{font-family:'IBM Plex Mono',monospace;font-size:10px;line-height:1.3;text-transform:uppercase;letter-spacing:.17em;color:var(--lime-soft);font-weight:500}
.c-fg{color:var(--foreground)}.c-muted{color:var(--muted-foreground)}.c-subtle{color:var(--subtle)}
.c-lime{color:var(--lime)}.c-coral{color:var(--coral)}.c-gold{color:var(--gold)}.c-mint{color:var(--mint)}.c-sky{color:var(--sky)}.c-ink{color:var(--ink)}
.bg-ink{background:var(--background)}.bg-side{background:var(--sidebar)}.bg-panel{background:var(--panel)}.bg-panel2{background:var(--panel-2)}
.bg-acc{background:var(--accent)}.bg-pop{background:var(--popover)}.bg-lime{background:var(--lime)}
.bd{border:1px solid var(--line)}.bd-b{border-bottom:1px solid var(--line)}.bd-t{border-top:1px solid var(--line)}
.bd-r{border-right:1px solid var(--line)}.bd-l{border-left:1px solid var(--line)}
.hm-panel{background:var(--panel);border:1px solid var(--line)}
.hm-glow{border-color:rgba(var(--lime-rgb),.28);background:linear-gradient(135deg,var(--glow-from) 0%,var(--glow-to) 60%);box-shadow:0 0 0 1px rgba(var(--lime-rgb),.03),0 0 56px -18px rgba(var(--lime-rgb),.22)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:34px;padding:0 14px;font-family:'IBM Plex Mono',monospace;font-size:12px;font-weight:500;letter-spacing:.02em;white-space:nowrap;transition:background .15s,color .15s,border-color .15s}
.btn-p{background:var(--lime-fill)!important;color:var(--ink)!important}.btn-p:hover:not(:disabled){background:var(--lime-fill-hover)!important}
.btn-s{border:1px solid var(--line)!important;color:var(--foreground)}.btn-s:hover:not(:disabled){background:rgba(var(--lime-rgb),.1)!important;color:var(--lime);border-color:rgba(var(--lime-rgb),.35)!important}
.btn-g{color:var(--muted-foreground)}.btn-g:hover:not(:disabled){color:var(--lime);background:rgba(var(--lime-rgb),.06)!important}
.btn:disabled{opacity:.45}
.btn-sm{height:28px;padding:0 10px;font-size:11px}
.hm-input{height:34px;background:var(--background);border:1px solid var(--input);color:var(--foreground);padding:0 10px;font-size:13px;transition:border-color .15s;width:100%}
.hm-input:hover{border-color:rgba(var(--hl),.32)}.hm-input:focus{border-color:var(--lime)}
.hm-input::placeholder{color:var(--subtle)}
select.hm-input{appearance:none;padding-right:28px;background-image:linear-gradient(45deg,transparent 50%,#9bab9d 50%),linear-gradient(135deg,#9bab9d 50%,transparent 50%);background-position:calc(100% - 14px) 15px,calc(100% - 10px) 15px;background-size:4px 4px;background-repeat:no-repeat}
.hm input[type=range]{accent-color:#d4f45a;width:100%}
.hm input[type=checkbox]{accent-color:#d4f45a;width:14px;height:14px}
.row-h{transition:background .15s}.row-h:hover{background:rgba(var(--lime-rgb),.035)}
.tbl{width:100%;border-collapse:collapse}
.tbl th{font-family:'IBM Plex Mono',monospace;font-size:10px;text-transform:uppercase;letter-spacing:.1em;color:var(--subtle);font-weight:500;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap;text-align:left;background:var(--panel)}
.tbl td{padding:11px 12px;border-bottom:1px solid var(--line);white-space:nowrap;font-size:13px}
.tbl th.r,.tbl td.r{text-align:right}
.tbl tbody tr:last-child td{border-bottom:0}
.sticky-h th{position:sticky;top:0;z-index:2}
.flash-up{animation:flashUp .4s ease-out}.flash-down{animation:flashDown .4s ease-out}
@keyframes flashUp{0%{background:rgba(var(--lime-rgb),.32)}100%{background:transparent}}
@keyframes flashDown{0%{background:rgba(255,115,85,.32)}100%{background:transparent}}
.glow-dot{background:var(--lime);box-shadow:0 0 0 3px rgba(var(--lime-rgb),.15),0 0 12px rgba(var(--lime-rgb),.7);animation:pulseDot 2s ease-in-out infinite}
@keyframes pulseDot{0%,100%{opacity:1}50%{opacity:.5}}
.sk{background:linear-gradient(90deg,rgba(var(--hl),.05) 0%,rgba(var(--hl),.11) 50%,rgba(var(--hl),.05) 100%);background-size:200% 100%;animation:sk 1.4s linear infinite}
@keyframes sk{0%{background-position:200% 0}100%{background-position:-200% 0}}
.view-in{animation:viewIn .32s ease both}@keyframes viewIn{0%{opacity:0;transform:translateY(6px)}100%{opacity:1;transform:none}}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.scroll-thin::-webkit-scrollbar{width:8px;height:8px}.scroll-thin::-webkit-scrollbar-thumb{background:rgba(var(--hl),.14)}.scroll-thin::-webkit-scrollbar-track{background:transparent}
.tick{font-family:'IBM Plex Mono',monospace;font-size:10px;fill:var(--subtle)}
.grain{pointer-events:none;position:fixed;inset:0;z-index:1;opacity:.035;background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.45'/%3E%3C/svg%3E")}
@media (prefers-reduced-motion: reduce){.hm *{animation-duration:.01ms!important;transition-duration:.01ms!important}}
.reveal{opacity:0;transform:translateY(18px);transition:opacity .7s ease,transform .7s ease}.reveal.in{opacity:1;transform:none}
.marquee{animation:marquee 60s linear infinite}.marquee:hover{animation-play-state:paused}@keyframes marquee{100%{transform:translateX(-50%)}}
@media (prefers-reduced-motion: reduce){.reveal{opacity:1;transform:none}.marquee{animation:none}}
.rrg-node:focus-visible{outline:2px solid var(--lime);outline-offset:2px}
.rrg-node:focus-visible text{fill:#d4f45a}
}
`;

/* ==========================================================================
   1. MOCK DATA
   ========================================================================== */

/* ---- 1.1 Domain enums ---- */
const PHASES = {
  improving: { label: 'Khởi sóng', code: 'KHỞI SÓNG', en: 'Improving', color: 'var(--gold)', hex: T.gold, abbr: 'K' },
  leading: { label: 'Sóng mạnh', code: 'SÓNG MẠNH', en: 'Leading', color: 'var(--lime)', hex: T.lime, abbr: 'M' },
  weakening: { label: 'Cuối sóng', code: 'CUỐI SÓNG', en: 'Weakening', color: 'var(--sky)', hex: T.sky, abbr: 'C' },
  lagging: { label: 'Ngoài sóng', code: 'NGOÀI SÓNG', en: 'Lagging', color: 'var(--coral)', hex: T.coral, abbr: 'N' },
};
const VERDICTS = {
  early: { label: 'Mua sớm', color: 'var(--lime)', rank: 5 },
  entry: { label: 'Chờ điểm mua', color: 'var(--mint)', rank: 4 },
  pullback: { label: 'Chờ nhịp chỉnh', color: 'var(--gold)', rank: 3 },
  watch: { label: 'Quan sát', color: 'var(--sky)', rank: 2 },
  out: { label: 'Đứng ngoài', color: 'var(--coral)', rank: 1 },
};
const STAGES = ['Khởi sóng sớm', 'Sát điểm mua', 'Vừa breakout', 'Đã chạy xa', 'Đi ngang', 'Suy yếu', 'Xu hướng giảm'];
const STAGE_COLOR = {
  'Khởi sóng sớm': 'var(--gold)',
  'Sát điểm mua': 'var(--mint)',
  'Vừa breakout': 'var(--lime)',
  'Đã chạy xa': 'var(--sky)',
  'Đi ngang': 'var(--muted-foreground)',
  'Suy yếu': 'var(--coral)',
  'Xu hướng giảm': 'var(--coral)',
};
const REGIMES = {
  'Uptrend xác nhận': 'var(--lime)',
  'Uptrend chịu áp lực': 'var(--gold)',
  'Điều chỉnh': 'var(--sky)',
  Downtrend: 'var(--coral)',
};

const ANALYSTS = [
  { key: 'tech', name: 'Kỹ thuật', role: 'Nhà phân tích Kỹ thuật', desc: 'Đọc cấu trúc nền giá, điểm pivot, khối lượng và sức mạnh tương đối (RS).' },
  { key: 'fund', name: 'Cơ bản & Định giá', role: 'Nhà phân tích Cơ bản & Định giá', desc: 'Chất lượng tăng trưởng lợi nhuận, ROE và mức định giá so với ngành.' },
  { key: 'flow', name: 'Dòng tiền', role: 'Nhà phân tích Dòng tiền', desc: 'Khối ngoại, tự doanh, lệnh lớn và tỷ trọng giá trị giao dịch.' },
  { key: 'macro', name: 'Vĩ mô & Ngành', role: 'Nhà phân tích Vĩ mô & Ngành', desc: 'Pha sóng ngành trên RRG, lãi suất, tỷ giá và chính sách.' },
  { key: 'news', name: 'Tin tức', role: 'Nhà phân tích Tin tức', desc: 'Cảm xúc và mức tác động của tin, sự kiện doanh nghiệp, giao dịch nội bộ.' },
  { key: 'risk', name: 'Rủi ro', role: 'Nhà phân tích Rủi ro', desc: 'Biến động, beta, khoảng cách dừng lỗ và rủi ro sự kiện.' },
];

const TIERS = {
  free: { name: 'Free', quote: 'Trễ 15 phút', radar: 'Top 10 · cập nhật cuối ngày', alerts: 3, channels: ['Email'], tails: [0], intraday: '—' },
  pro: { name: 'Pro', quote: 'Realtime', radar: 'Toàn bộ · mỗi 15 phút', alerts: 30, channels: ['Email', 'Telegram', 'Push'], tails: [0, 4], intraday: '5 phút' },
  max: { name: 'Max', quote: 'Realtime', radar: 'Toàn bộ · mỗi 60 giây', alerts: 200, channels: ['Email', 'Telegram', 'Push', 'Zalo', 'Webhook'], tails: [0, 4, 12], intraday: '1 phút' },
};
const ALL_CHANNELS = ['Email', 'Telegram', 'Push', 'Zalo', 'Webhook'];

/* ---- 1.2 Navigation ---- */
const NAV = [
  {
    group: 'THỊ TRƯỜNG',
    items: [
      { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard, path: '/dashboard' },
      { id: 'strategy', label: 'Chiến lược chỉ số', icon: Compass, path: '/dashboard/chien-luoc-chi-so' },
      { id: 'sectors', label: 'Sóng ngành', icon: Waves, path: '/dashboard/song-nganh' },
      { id: 'macro', label: 'Vĩ mô', icon: Globe, path: '/dashboard/vi-mo' },
    ],
  },
  {
    group: 'CƠ HỘI',
    items: [
      { id: 'desk', label: 'Bàn phân tích', icon: Table2, path: '/dashboard/ban-phan-tich' },
      { id: 'radar', label: 'Radar mua sớm', icon: Radar, path: '/dashboard/radar' },
      {
        id: 'scr',
        label: 'Bộ lọc',
        icon: SlidersHorizontal,
        path: '/dashboard/bo-loc',
        children: [
          { id: 'scr-perf', label: 'Hiệu suất', icon: TrendingUp, path: '/dashboard/bo-loc/hieu-suat' },
          { id: 'scr-acc', label: 'Tích lũy', icon: Target, path: '/dashboard/bo-loc/tich-luy' },
          { id: 'scr-bounce', label: 'Hồi & Điều chỉnh', icon: Activity, path: '/dashboard/bo-loc/hoi-dieu-chinh' },
          { id: 'screener', label: 'Bộ lọc của bạn', icon: Filter, path: '/dashboard/bo-loc/tu-tao' },
        ],
      },
      { id: 'board', label: 'Bảng giá', icon: LineChart, path: '/dashboard/bang-gia' },
    ],
  },
  {
    group: 'TRỢ LÝ AI',
    items: [
      { id: 'ai', label: 'Hỏi AI', icon: Sparkles, path: '/dashboard/hoi-ai' },
      { id: 'agents', label: 'Agents', icon: Bot, path: '/dashboard/agents' },
      { id: 'compare', label: 'So sánh mã', icon: GitCompareArrows, path: '/dashboard/so-sanh' },
    ],
  },
  {
    group: 'CỦA BẠN',
    items: [
      { id: 'watchlist', label: 'Watchlist', icon: Star, path: '/dashboard/watchlist' },
      { id: 'portfolio', label: 'Danh mục', icon: Briefcase, path: '/dashboard/danh-muc' },
      { id: 'journal', label: 'Nhật ký luận điểm', icon: NotebookPen, path: '/dashboard/nhat-ky' },
      { id: 'alerts', label: 'Cảnh báo', icon: Bell, path: '/dashboard/canh-bao' },
    ],
  },
];
const NAV_ITEMS = NAV.flatMap((g) => g.items.flatMap((i) => (i.children ? i.children.map((c) => ({ ...c, parent: i.label })) : [i])));
const NAV_FLAT = NAV_ITEMS.concat([
  { id: 'settings', label: 'Cài đặt', icon: Settings, path: '/dashboard/cai-dat' },
  { id: 'design', label: 'Design System', icon: Palette, path: '/dashboard/design-system' },
  { id: 'landing', label: 'Trang giới thiệu', icon: Compass, path: '/' },
]);

/* ---- 1.3 Market ---- */
const INDICES = [
  { id: 'VNINDEX', value: 1284.36, chg: 0.92, pts: 11.71, traded: '21.480 tỷ', seed: 11, trend: 1 },
  { id: 'VN30', value: 1352.18, chg: 1.14, pts: 15.24, traded: '11.920 tỷ', seed: 23, trend: 1 },
  { id: 'HNX', value: 231.47, chg: 0.63, pts: 1.45, traded: '1.840 tỷ', seed: 37, trend: 1 },
  { id: 'UPCOM', value: 94.82, chg: -0.21, pts: -0.2, traded: '742 tỷ', seed: 41, trend: -1 },
];
const REGIME = {
  state: 'Uptrend xác nhận',
  exposure: 85,
  since: 'Từ 21/10 · 13 phiên',
  reasons: [
    { k: 'Độ rộng', v: '62%', text: 'cổ phiếu nằm trên MA50 — tăng từ 38% hai tuần trước, dòng tiền lan tỏa chứ không dồn vào vài mã trụ.' },
    { k: 'Ngày phân phối', v: '2 / 25', text: 'phiên phân phối trong 25 phiên — dưới ngưỡng cảnh báo 4, áp lực bán của tổ chức còn thấp.' },
    { k: 'Khối ngoại', v: '3 / 5', text: 'phiên mua ròng gần nhất, tổng +612 tỷ — lần đầu mua ròng chiếm đa số kể từ tháng 7.' },
  ],
};
const BREADTH = { adv: 248, dec: 146, unch: 72, ceil: 9, floor: 2, aboveMA50: 62, newHigh: 31, newLow: 6 };
const MARKET_BRIEF = [
  'VNINDEX đóng cửa phiên trước tại 1,272.65, phiên tăng thứ hai liên tiếp sau ngày follow-through 21/10; khối lượng vẫn trên trung bình 20 phiên.',
  'Chứng khoán dẫn sóng: 5/6 mã lớn trong ngành đã vượt nền, điểm ngành tăng +6 lên 88 — cao nhất 10 tuần.',
  'Thép và Hóa chất chuyển sang Khởi sóng: RS-Momentum vượt 100 hai tuần liền, nên đưa HPG, HSG, DCM vào danh sách theo dõi sát.',
  'Rủi ro cần để ý: Bất động sản vẫn Ngoài sóng và bị khối ngoại bán ròng 126 tỷ; tránh bắt đáy nhóm này khi chưa có nền giá.',
];
const NEWS = [
  { time: '14:05', src: 'Hồ sơ doanh nghiệp', title: 'SSI hoàn tất phát hành 1.000 tỷ trái phiếu, nâng hạn mức margin lên 30.000 tỷ', tickers: ['SSI'], sent: 'pos', impact: 'Cao' },
  { time: '11:42', src: 'Vĩ mô', title: 'NHNN giữ nguyên lãi suất điều hành, tỷ giá trung tâm giảm 12 đồng', tickers: ['VCB', 'TCB'], sent: 'neu', impact: 'Cao' },
  { time: '10:18', src: 'Ngành', title: 'Giá thép HRC Trung Quốc tăng tuần thứ 3, biên lợi nhuận nhà sản xuất nội địa cải thiện', tickers: ['HPG', 'HSG', 'NKG'], sent: 'pos', impact: 'Trung bình' },
  { time: '09:31', src: 'Doanh nghiệp', title: 'Vinhomes lùi thời điểm mở bán dự án mới sang quý 1/2027', tickers: ['VHM'], sent: 'neg', impact: 'Trung bình' },
];
const SENT = { pos: { label: 'Tích cực', color: 'var(--lime)', sign: '+' }, neu: { label: 'Trung lập', color: 'var(--sky)', sign: '±' }, neg: { label: 'Tiêu cực', color: 'var(--coral)', sign: '−' } };

/* ---- 1.4 Sectors ---- (rs = RS-Ratio, mom = RS-Momentum, centred on 100) */
const SECTORS = [
  { id: 'ck', name: 'Chứng khoán', short: 'Chứng khoán', score: 88, delta: 6, share: 14.2, rs: 104.2, mom: 102.6, idx: 512.4, idxChg: 3.12, foreign: 182, prop: 64 },
  { id: 'tech', name: 'Công nghệ & Viễn thông', short: 'CN & Viễn thông', score: 81, delta: 2, share: 8.6, rs: 103.1, mom: 100.9, idx: 1180.6, idxChg: 1.36, foreign: 96, prop: 21 },
  { id: 'steel', name: 'Thép & Vật liệu', short: 'Thép', score: 74, delta: 9, share: 9.8, rs: 98.9, mom: 103.0, idx: 386.2, idxChg: 2.48, foreign: 74, prop: 38 },
  { id: 'kcn', name: 'Khu công nghiệp', short: 'KCN', score: 72, delta: 3, share: 4.1, rs: 101.6, mom: 101.4, idx: 274.9, idxChg: 1.62, foreign: 22, prop: 15 },
  { id: 'chem', name: 'Hóa chất & Phân bón', short: 'Hóa chất', score: 70, delta: 7, share: 3.7, rs: 99.2, mom: 102.1, idx: 341.5, idxChg: 1.71, foreign: 41, prop: -6 },
  { id: 'retail', name: 'Bán lẻ & Tiêu dùng', short: 'Bán lẻ', score: 63, delta: 4, share: 6.3, rs: 99.6, mom: 100.8, idx: 628.3, idxChg: 1.05, foreign: 18, prop: 9 },
  { id: 'bank', name: 'Ngân hàng', short: 'Ngân hàng', score: 58, delta: -3, share: 22.4, rs: 101.9, mom: 98.6, idx: 702.8, idxChg: 0.28, foreign: -58, prop: 44 },
  { id: 'port', name: 'Cảng biển & Logistics', short: 'Cảng biển', score: 55, delta: -5, share: 2.6, rs: 102.8, mom: 97.9, idx: 418.0, idxChg: -0.72, foreign: -31, prop: -12 },
  { id: 'oil', name: 'Dầu khí', short: 'Dầu khí', score: 41, delta: 1, share: 3.9, rs: 97.9, mom: 99.2, idx: 295.7, idxChg: -0.51, foreign: -42, prop: -18 },
  { id: 're', name: 'Bất động sản', short: 'BĐS', score: 38, delta: -4, share: 11.8, rs: 96.8, mom: 98.1, idx: 389.1, idxChg: -1.04, foreign: -126, prop: -27 },
];

/* ---- 1.5 Stocks ----
   [ticker, name, exchange, sector, price, %chg, stage, verdict, convergence, early, vn30, volX, pivot, analysts?] */
const STOCK_ROWS = [
  ['SSI', 'CTCP Chứng khoán SSI', 'HOSE', 'ck', 34.85, 4.18, 'Vừa breakout', 'early', 90, 91, true, 1.81, 33.20, [92, 74, 88, 90, 81, 68]],
  ['VCI', 'CTCP Chứng khoán Vietcap', 'HOSE', 'ck', 41.2, 3.25, 'Sát điểm mua', 'early', 84, 86, false, 1.52, 41.6],
  ['SHS', 'CTCP Chứng khoán Sài Gòn – Hà Nội', 'HNX', 'ck', 17.3, 3.59, 'Vừa breakout', 'early', 81, 84, false, 2.04, 16.8],
  ['HCM', 'CTCP Chứng khoán Thành phố Hồ Chí Minh', 'HOSE', 'ck', 29.45, 2.61, 'Sát điểm mua', 'entry', 79, 80, false, 1.34, 30.1],
  ['VND', 'CTCP Chứng khoán VNDIRECT', 'HOSE', 'ck', 18.7, 1.9, 'Khởi sóng sớm', 'entry', 72, 77, false, 1.21, 19.35],
  ['DCM', 'CTCP Phân bón Dầu khí Cà Mau', 'HOSE', 'chem', 37.95, 2.29, 'Vừa breakout', 'early', 83, 87, false, 1.93, 36.8],
  ['HPG', 'CTCP Tập đoàn Hòa Phát', 'HOSE', 'steel', 27.65, 2.41, 'Khởi sóng sớm', 'early', 82, 85, true, 1.64, 28.1],
  ['DGC', 'CTCP Tập đoàn Hóa chất Đức Giang', 'HOSE', 'chem', 102.6, 1.18, 'Sát điểm mua', 'early', 80, 83, false, 1.29, 104.0],
  ['SZC', 'CTCP Sonadezi Châu Đức', 'HOSE', 'kcn', 38.4, 2.67, 'Vừa breakout', 'early', 78, 82, false, 1.77, 37.6],
  ['FPT', 'CTCP FPT', 'HOSE', 'tech', 128.4, 1.42, 'Đã chạy xa', 'pullback', 76, 52, true, 1.08, 118.5],
  ['HSG', 'CTCP Tập đoàn Hoa Sen', 'HOSE', 'steel', 19.85, 3.12, 'Sát điểm mua', 'entry', 75, 81, false, 1.72, 20.3],
  ['CMG', 'CTCP Tập đoàn Công nghệ CMC', 'HOSE', 'tech', 46.85, 2.08, 'Sát điểm mua', 'entry', 74, 79, false, 1.36, 47.5],
  ['KBC', 'TCT Phát triển Đô thị Kinh Bắc', 'HOSE', 'kcn', 31.25, 1.79, 'Sát điểm mua', 'entry', 73, 79, false, 1.41, 31.9],
  ['MWG', 'CTCP Đầu tư Thế Giới Di Động', 'HOSE', 'retail', 61.8, 1.31, 'Khởi sóng sớm', 'entry', 72, 76, true, 1.26, 63.4],
  ['NKG', 'CTCP Thép Nam Kim', 'HOSE', 'steel', 17.4, 2.96, 'Khởi sóng sớm', 'entry', 71, 78, false, 1.58, 18.05],
  ['PNJ', 'CTCP Vàng bạc Đá quý Phú Nhuận', 'HOSE', 'retail', 93.5, 0.86, 'Sát điểm mua', 'entry', 71, 75, false, 1.11, 95.2],
  ['STB', 'Ngân hàng TMCP Sài Gòn Thương Tín', 'HOSE', 'bank', 38.9, 1.04, 'Đã chạy xa', 'pullback', 70, 51, true, 1.18, 35.6],
  ['DPM', 'TCT Phân bón và Hóa chất Dầu khí', 'HOSE', 'chem', 36.1, 1.12, 'Khởi sóng sớm', 'entry', 70, 74, false, 1.22, 37.2],
  ['DGW', 'CTCP Thế Giới Số', 'HOSE', 'retail', 41.65, 2.21, 'Khởi sóng sớm', 'entry', 69, 73, false, 1.47, 43.0],
  ['VGC', 'TCT Viglacera', 'HOSE', 'kcn', 47.3, 1.29, 'Khởi sóng sớm', 'entry', 69, 72, false, 1.24, 48.8],
  ['TCB', 'Ngân hàng TMCP Kỹ Thương Việt Nam', 'HOSE', 'bank', 24.35, 0.41, 'Đã chạy xa', 'pullback', 68, 49, true, 1.02, 22.4],
  ['FRT', 'CTCP Bán lẻ Kỹ thuật số FPT', 'HOSE', 'retail', 178.5, 1.85, 'Đã chạy xa', 'pullback', 67, 48, false, 1.13, 165.0],
  ['VPB', 'Ngân hàng TMCP Việt Nam Thịnh Vượng', 'HOSE', 'bank', 19.45, 0.52, 'Khởi sóng sớm', 'entry', 66, 68, true, 1.19, 20.1],
  ['IDC', 'TCT IDICO', 'HNX', 'kcn', 54.8, 0.92, 'Đi ngang', 'watch', 64, 61, false, 0.98, 57.0],
  ['CTR', 'TCT Công trình Viettel', 'UPCOM', 'tech', 112.3, 0.81, 'Đi ngang', 'watch', 63, 58, false, 0.92, 118.0],
  ['VCB', 'Ngân hàng TMCP Ngoại thương Việt Nam', 'HOSE', 'bank', 64.2, -0.31, 'Đi ngang', 'watch', 61, 44, true, 0.86, 67.5],
  ['MBB', 'Ngân hàng TMCP Quân đội', 'HOSE', 'bank', 23.1, -0.21, 'Đi ngang', 'watch', 60, 47, true, 0.91, 24.2],
  ['MSN', 'CTCP Tập đoàn Masan', 'HOSE', 'retail', 74.1, 0.54, 'Đi ngang', 'watch', 59, 55, true, 0.88, 78.0],
  ['ACB', 'Ngân hàng TMCP Á Châu', 'HOSE', 'bank', 25.4, 0.2, 'Đi ngang', 'watch', 58, 45, true, 0.79, 26.3],
  ['GMD', 'CTCP Gemadept', 'HOSE', 'port', 61.7, -0.48, 'Đi ngang', 'watch', 57, 42, false, 0.84, 65.2],
  ['GAS', 'TCT Khí Việt Nam', 'HOSE', 'oil', 68.9, -0.43, 'Đi ngang', 'watch', 53, 41, true, 0.74, 72.0],
  ['HAH', 'CTCP Vận tải và Xếp dỡ Hải An', 'HOSE', 'port', 52.3, -0.95, 'Suy yếu', 'watch', 52, 38, false, 1.12, 58.0],
  ['PLX', 'Tập đoàn Xăng dầu Việt Nam', 'HOSE', 'oil', 38.2, -0.26, 'Đi ngang', 'watch', 50, 39, true, 0.69, 40.0],
  ['KDH', 'CTCP Đầu tư và KD Nhà Khang Điền', 'HOSE', 're', 30.2, -0.66, 'Đi ngang', 'watch', 49, 40, false, 0.81, 32.8],
  ['BSR', 'CTCP Lọc hóa dầu Bình Sơn', 'UPCOM', 'oil', 21.3, -0.47, 'Đi ngang', 'watch', 48, 37, false, 0.83, 23.0],
  ['VSC', 'CTCP Tập đoàn Container Việt Nam', 'HOSE', 'port', 18.95, -1.3, 'Suy yếu', 'out', 46, 33, false, 1.05, 22.1],
  ['PVS', 'TCT CP Dịch vụ Kỹ thuật Dầu khí VN', 'HNX', 'oil', 33.4, -0.89, 'Suy yếu', 'out', 45, 34, false, 1.09, 36.5],
  ['NLG', 'CTCP Đầu tư Nam Long', 'HOSE', 're', 36.75, -0.54, 'Suy yếu', 'out', 44, 36, false, 0.93, 40.2],
  ['VIC', 'Tập đoàn Vingroup', 'HOSE', 're', 45.6, -0.87, 'Suy yếu', 'out', 42, 28, true, 0.97, 50.1],
  ['PVD', 'TCT CP Khoan và DV Khoan Dầu khí', 'HOSE', 'oil', 22.15, -1.12, 'Xu hướng giảm', 'out', 39, 27, false, 1.02, 25.4],
  ['VHM', 'CTCP Vinhomes', 'HOSE', 're', 42.3, -1.17, 'Xu hướng giảm', 'out', 38, 22, true, 1.15, 48.5],
  ['DXG', 'CTCP Tập đoàn Đất Xanh', 'HOSE', 're', 15.85, -2.16, 'Xu hướng giảm', 'out', 33, 19, false, 1.38, 18.9],
];
const TOTAL_TICKERS = 1612;

/* ---- 1.6 SSI detail (exact brief values) ---- */
const SSI_PLAN = { zoneLo: 33.2, zoneHi: 34.85, stop: 32.2, stopPct: -7.6, t1: 41.45, t1Pct: 18.9, t2: 45.45, t2Pct: 30.4, rr: 2.49, size: 13 };
const SSI_ANALYST = {
  tech: {
    summary: 'Breakout khỏi nền giá 31 phiên với khối lượng xác nhận — cấu trúc đẹp nhất nhóm Chứng khoán.',
    points: ['Giá vượt pivot 33.20 sau nền 31 phiên, biên độ nền 9.6%', 'Khối lượng phiên breakout 1.81× trung bình 20 phiên', 'MA20 cắt lên MA50 từ 24/10, cả hai đường đều dốc lên', 'Đường RS lập đỉnh mới trước giá — dấu hiệu cổ phiếu dẫn dắt', 'RSI(14) = 67, chưa vào vùng quá mua'],
  },
  fund: {
    summary: 'Lợi nhuận tăng trưởng đều, nhưng định giá không còn rẻ so với ngành.',
    points: ['LNST Q3/26 đạt 862 tỷ, +31% so với cùng kỳ', 'ROE 12.4%, cải thiện 4 quý liên tiếp', 'P/E 17.8 so với trung vị ngành 15.2', 'P/B 2.1, cao hơn trung bình 5 năm (1.8)', 'Dư nợ margin 24.600 tỷ, +9% so với quý trước'],
  },
  flow: {
    summary: 'Dòng tiền lớn quay lại rõ ràng; khối ngoại mua ròng 4/5 phiên.',
    points: ['Khối ngoại mua ròng 186 tỷ trong 5 phiên', 'Tự doanh mua ròng 3 phiên liên tiếp, tổng 42 tỷ', 'Chiếm 3.4% GTGD toàn thị trường — cao nhất 3 tháng', 'Lệnh lớn (> 1 tỷ) chiếm 46% giá trị khớp', 'Không có dấu hiệu phân phối trong 10 phiên'],
  },
  macro: {
    summary: 'Ngành Chứng khoán ở pha Sóng mạnh, hưởng lợi trực tiếp khi thanh khoản tăng.',
    points: ['Ngành ở pha Sóng mạnh 3 tuần liên tiếp, điểm 88', 'Thanh khoản thị trường 21.480 tỷ, +18% so với TB 20 phiên', 'Lộ trình nâng hạng thị trường hỗ trợ dòng vốn ngoại', 'Lãi suất liên ngân hàng ổn định quanh 4.1%'],
  },
  news: {
    summary: 'Dòng tin nghiêng tích cực, chưa có tin gây nhiễu cho luận điểm.',
    points: ['7 tin tích cực / 1 tiêu cực trong 10 ngày', 'Phát hành 1.000 tỷ trái phiếu, nâng hạn mức margin', 'Ra mắt nền tảng giao dịch mới — tác động thấp', 'Không có giao dịch nội bộ bán ra trong 30 ngày'],
  },
  risk: {
    summary: 'Rủi ro trung bình: beta cao và phụ thuộc vào thanh khoản chung.',
    points: ['Beta 1.42 so với VNINDEX', 'Biến động 20 phiên 2.6% mỗi ngày', 'Khoảng cách tới dừng lỗ 7.5% — trong ngưỡng kỷ luật 8%', 'Rủi ro sự kiện: phát hành thêm cổ phiếu quý 1/2027'],
  },
};
const SSI_LEAD = {
  summary: 'Năm trên sáu nhà phân tích đồng thuận tích cực: breakout có khối lượng xác nhận, ngành ở pha Sóng mạnh và dòng tiền lớn quay lại. Chỉ giải ngân trong vùng mua của kế hoạch; vượt vùng thì chờ nhịp kiểm định.',
  thesis: [
    'Nền giá 31 phiên chặt, breakout đúng pivot với khối lượng gần gấp đôi bình thường.',
    'Ngành dẫn sóng: Chứng khoán có điểm 88, đứng đầu bảng xếp hạng ngành 3 tuần.',
    'Khối ngoại và tự doanh cùng mua ròng — hiếm khi xảy ra đồng thời.',
    'Lợi nhuận tăng trưởng 31% so với cùng kỳ, ROE cải thiện liên tục.',
    'Chế độ thị trường "Uptrend xác nhận" cho phép tỷ trọng cổ phiếu tới 85%.',
  ],
  disagreements: [
    { who: 'Rủi ro · 68', text: 'Beta 1.42 khiến cổ phiếu giảm mạnh hơn thị trường nếu VNINDEX điều chỉnh; nên giữ tỷ trọng gợi ý, không gia tăng.' },
    { who: 'Cơ bản · 74', text: 'P/E 17.8 đã phản ánh phần lớn tăng trưởng; biên an toàn định giá mỏng nếu thanh khoản thị trường giảm.' },
  ],
  invalid: 'Đóng cửa dưới 32.20, hoặc khối lượng không duy trì trên 1.2× trung bình trong 3 phiên sau breakout.',
};
const SSI_FIN = {
  quarters: ['Q4/24', 'Q1/25', 'Q2/25', 'Q3/25', 'Q4/25', 'Q1/26', 'Q2/26', 'Q3/26'],
  revenue: [1842, 1910, 2105, 2240, 2310, 2385, 2560, 2795],
  profit: [541, 573, 612, 658, 702, 731, 798, 862],
  ratios: [
    { k: 'P/E', v: '17.8', note: 'Ngành 15.2' },
    { k: 'P/B', v: '2.1', note: 'TB 5 năm 1.8' },
    { k: 'ROE', v: '12.4%', note: '+0.8 điểm %' },
    { k: 'Tăng trưởng EPS', v: '+28.0%', note: '4 quý gần nhất', tone: 1 },
  ],
};
const SSI_HOLDERS = [
  { name: 'Daiwa Securities Group Inc.', type: 'Tổ chức nước ngoài', pct: 14.3, chg: 0 },
  { name: 'CTCP Đầu tư NDH', type: 'Tổ chức trong nước', pct: 8.1, chg: 0 },
  { name: 'Quỹ ngoại khác (tổng hợp)', type: 'Nhóm quỹ', pct: 22.6, chg: 1.4 },
  { name: 'Ban lãnh đạo & người liên quan', type: 'Nội bộ', pct: 3.4, chg: -0.1 },
  { name: 'Cổ đông khác', type: 'Đại chúng', pct: 51.6, chg: -1.3 },
];
const SSI_ACTIONS = [
  { date: '18/12/2026', type: 'Cổ tức tiền mặt', detail: '1.000 ₫ / cổ phiếu', status: 'Sắp tới' },
  { date: '05/11/2026', type: 'Phát hành trái phiếu', detail: '1.000 tỷ, kỳ hạn 3 năm', status: 'Hoàn tất' },
  { date: '22/08/2026', type: 'ESOP', detail: '10 triệu cổ phiếu, giá 10.000 ₫', status: 'Hoàn tất' },
  { date: 'Q1/2027', type: 'Chào bán cổ phiếu', detail: 'Tỷ lệ 10:1, giá dự kiến 15.000 ₫', status: 'Đã thông qua' },
];

/* ---- 1.7 Alerts & notifications ---- */
const NOTIFS = [
  { t: '14:05', title: 'SSI vượt pivot 33.20', body: 'Khối lượng 1.81× — điều kiện "Breakout có khối lượng" đã thoả.', tone: 'lime' },
  { t: '13:22', title: 'Thép chuyển pha Khởi sóng', body: 'RS-Momentum vượt 100 tuần thứ 2.', tone: 'gold' },
  { t: '10:47', title: 'VHM thủng hỗ trợ 43.00', body: 'Mã trong watchlist của bạn — xem lại luận điểm.', tone: 'coral' },
];

/* ==========================================================================
   2. HELPERS
   ========================================================================== */
const MINUS = '−';
const fmtP = (v) => (v == null ? '—' : v.toFixed(2));
const fmtPct = (v, d = 2) => (v > 0 ? '+' : v < 0 ? MINUS : '±') + Math.abs(v).toFixed(d) + '%';
const fmtInt = (v) => (v < 0 ? MINUS : '') + Math.round(Math.abs(v)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const fmtSigned = (v, unit = '') => (v > 0 ? '+' : v < 0 ? MINUS : '±') + fmtInt(Math.abs(v)) + unit;
const fmtVND = (v) => fmtInt(v) + ' ₫';
const fmtIdx = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtVol = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + ' tr' : fmtInt(v));
const toneColor = (v) => (v > 0 ? 'var(--lime)' : v < 0 ? 'var(--coral)' : 'var(--gold)');
const scoreColor = (v) => (v >= 70 ? 'var(--lime)' : v >= 45 ? 'var(--gold)' : 'var(--coral)');
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cx = (...a) => a.filter(Boolean).join(' ');
const mix = (c, p) => `color-mix(in srgb, ${c} ${p}%, transparent)`;
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Trading dates ending Fri 07/11/2026 (mock calendar treats 07/11 as Friday, per brief). */
function tradingDates(n) {
  const out = [];
  let d = new Date(2026, 10, 7);
  let dow = 5;
  while (out.length < n) {
    if (dow !== 0 && dow !== 6) out.unshift({ d: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`, y: d.getFullYear(), m: d.getMonth() });
    d = new Date(d.getTime() - 86400000);
    dow = (dow + 6) % 7;
  }
  return out;
}

/** Smooth path through anchors [[index, value]] + mean-reverting noise. */
function pathSeries(anchors, n, seed, noise = 0.01) {
  const r = rng(seed);
  const out = [];
  let dev = 0;
  for (let i = 0; i < n; i++) {
    let j = 0;
    while (j < anchors.length - 2 && anchors[j + 1][0] <= i) j++;
    const [x0, y0] = anchors[j];
    const [x1, y1] = anchors[j + 1];
    const t = clamp((i - x0) / (x1 - x0 || 1), 0, 1);
    const base = y0 + (y1 - y0) * (0.5 - 0.5 * Math.cos(Math.PI * t));
    dev = dev * 0.86 + (r() - 0.5) * noise;
    out.push(base * (1 + dev));
  }
  return out;
}

function genCandles({ seed, n, anchors, last, prevClose, volBase, lastVolX, pivot }) {
  const r = rng(seed);
  const closes = pathSeries(anchors, n, seed + 1, 0.03);
  const dates = tradingDates(n);
  const out = [];
  let prev = closes[0];
  for (let i = 0; i < n; i++) {
    let c = closes[i];
    if (pivot && i >= n - 130 && i < n - 2) c = Math.min(c, pivot * (i >= n - 34 ? 0.985 : 0.975));
    const o = prev * (1 + (r() - 0.5) * 0.012);
    let h = Math.max(o, c) * (1 + r() * 0.013);
    const l = Math.min(o, c) * (1 - r() * 0.013);
    if (pivot && i >= n - 130 && i < n - 2) h = Math.min(h, pivot * (i >= n - 34 ? 1 : 0.995));
    const v = volBase * (0.55 + r() * 0.8) * (c >= o ? 1.12 : 0.88);
    out.push({ ...dates[i], o, h, l, c, v });
    prev = c;
  }
  if (pivot) out[n - 34] = { ...out[n - 34], h: pivot, c: Math.min(out[n - 34].c, pivot * 0.99) };
  if (prevClose) {
    const p = out[n - 2];
    out[n - 2] = { ...p, c: prevClose, h: Math.max(p.h, prevClose * 1.004), o: Math.min(p.o, prevClose * 0.99) };
  }
  const avg20 = out.slice(n - 21, n - 1).reduce((a, b) => a + b.v, 0) / 20;
  out[n - 1] = { ...out[n - 1], ...last, v: avg20 * lastVolX };
  return out.map((k) => ({ ...k, o: +k.o.toFixed(2), h: +k.h.toFixed(2), l: +k.l.toFixed(2), c: +k.c.toFixed(2) }));
}
function toWeekly(d) {
  const out = [];
  for (let i = d.length % 5; i < d.length; i += 5) {
    const s = d.slice(i, i + 5);
    out.push({ d: s[s.length - 1].d, y: s[s.length - 1].y, m: s[s.length - 1].m, o: s[0].o, h: Math.max(...s.map((x) => x.h)), l: Math.min(...s.map((x) => x.l)), c: s[s.length - 1].c, v: s.reduce((a, b) => a + b.v, 0) });
  }
  return out;
}
const sma = (a, p) => a.map((_, i) => (i < p - 1 ? null : a.slice(i - p + 1, i + 1).reduce((x, y) => x + y, 0) / p));
function ema(a, p) {
  const k = 2 / (p + 1);
  const out = [];
  a.forEach((v, i) => out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k)));
  return out;
}
function rsi(c, p = 14) {
  const out = [null];
  let g = 0;
  let l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    const up = Math.max(d, 0);
    const dn = Math.max(-d, 0);
    if (i <= p) {
      g += up / p;
      l += dn / p;
      out.push(i === p ? 100 - 100 / (1 + g / (l || 1e-9)) : null);
    } else {
      g = (g * (p - 1) + up) / p;
      l = (l * (p - 1) + dn) / p;
      out.push(100 - 100 / (1 + g / (l || 1e-9)));
    }
  }
  return out;
}
function macd(c) {
  const e12 = ema(c, 12);
  const e26 = ema(c, 26);
  const m = c.map((_, i) => e12[i] - e26[i]);
  const s = ema(m, 9);
  return { m, s, h: m.map((v, i) => v - s[i]) };
}

const phaseOf = (x, y) => (x >= 100 ? (y >= 100 ? 'leading' : 'weakening') : y >= 100 ? 'improving' : 'lagging');

/** 12-week tail rotating clockwise (in time). k=0 is the current week. */
function rrgTail(rs, mom, seed) {
  const r = rng(seed);
  const dx = rs - 100;
  const dy = mom - 100;
  const rad = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const pts = [[rs, mom]];
  for (let k = 1; k <= 12; k++) {
    const a = ang + k * 0.19;
    const rr = Math.max(0.6, rad * (1 - k * 0.03) + (r() - 0.5) * 0.4);
    pts.push([100 + rr * Math.cos(a), 100 + rr * Math.sin(a)]);
  }
  return pts;
}

/* Derived data */
const SECTOR_MAP = {};
SECTORS.forEach((s, i) => {
  s.phase = phaseOf(s.rs, s.mom);
  s.tail = rrgTail(s.rs, s.mom, 100 + i * 17);
  s.history = s.tail.slice().reverse().map(([x, y]) => phaseOf(x, y));
  s.spark = pathSeries([[0, 100], [20, 100 + s.idxChg * 2.4], [39, 100 + s.idxChg * 4]], 40, 300 + i, 0.02);
  SECTOR_MAP[s.id] = s;
});

const STOCKS = STOCK_ROWS.map(([t, name, ex, sector, price, chg, stage, verdict, conv, early, vn30, volX, pivot, a]) => {
  const r = rng(hash(t));
  const analysts = a || ANALYSTS.map(() => clamp(Math.round(conv + (r() - 0.55) * 30), 12, 97));
  return { t, name, ex, sector, price, chg, stage, verdict, conv, early, vn30, volX, pivot, analysts };
});
const STOCK_MAP = Object.fromEntries(STOCKS.map((s) => [s.t, s]));

function planFor(s) {
  if (s.t === 'SSI') return SSI_PLAN;
  const zoneLo = s.pivot;
  const zoneHi = +(s.pivot * 1.05).toFixed(2);
  const stop = +(s.price * 0.93).toFixed(2);
  const t1 = +(s.price * 1.18).toFixed(2);
  const t2 = +(s.price * 1.3).toFixed(2);
  return { zoneLo, zoneHi, stop, stopPct: -7, t1, t1Pct: 18, t2, t2Pct: 30, rr: 2.57, size: s.conv >= 80 ? 12 : 8 };
}

const CANDLE_CACHE = {};
function candlesFor(s) {
  if (CANDLE_CACHE[s.t]) return CANDLE_CACHE[s.t];
  const prevClose = +(s.price / (1 + s.chg / 100)).toFixed(2);
  const k = s.t === 'SSI' ? 1 : prevClose / 32.2;
  const anchors = [[0, 17.2], [160, 26.5], [330, 19.8], [520, 31.4], [700, 21.6], [900, 28.2], [1060, 23.4], [1216, 33.0], [1226, 30.6], [1236, 32.4], [1243, 31.2], [1249, 32.2]].map(([i, v]) => [i, v * k]);
  const data = genCandles({
    seed: hash(s.t),
    n: 1250,
    anchors,
    pivot: s.t === 'SSI' ? 33.20 : null,
    prevClose,
    last: s.t === 'SSI' ? { o: 33.45, h: 35.05, l: 33.3, c: 34.85 } : { o: prevClose, h: +(Math.max(prevClose, s.price) * 1.006).toFixed(2), l: +(Math.min(prevClose, s.price) * 0.994).toFixed(2), c: s.price },
    volBase: 18e6,
    lastVolX: s.volX,
  });
  CANDLE_CACHE[s.t] = data;
  return data;
}

function analystTextFor(s, i) {
  if (s.t === 'SSI') return SSI_ANALYST[ANALYSTS[i].key];
  const v = s.analysts[i];
  const sec = SECTOR_MAP[s.sector];
  const good = v >= 70;
  const mid = v >= 45;
  const T2 = {
    tech: [good ? `Giá cách pivot ${fmtP(s.pivot)} ${Math.abs((s.price / s.pivot - 1) * 100).toFixed(1)}%, nền giá chặt.` : mid ? 'Giá đi ngang, chưa hình thành nền rõ ràng.' : 'Giá nằm dưới MA50, cấu trúc xu hướng giảm.', [`Khối lượng ${s.volX.toFixed(2)}× trung bình 20 phiên`, `Giai đoạn: ${s.stage}`, `Pivot ${fmtP(s.pivot)}`, 'RS so với VNINDEX ' + (good ? 'đang tăng' : 'đi ngang')]],
    fund: [good ? 'Tăng trưởng lợi nhuận ổn định, định giá hợp lý.' : mid ? 'Lợi nhuận đi ngang, định giá trung tính.' : 'Lợi nhuận suy giảm, chưa có điểm sáng.', ['LNST 4 quý ' + (good ? 'tăng' : 'giảm'), 'P/E so với ngành ' + (good ? 'thấp hơn' : 'cao hơn'), 'ROE ' + (good ? 'trên 15%' : 'dưới 12%'), 'Nợ vay / vốn chủ ở mức kiểm soát']],
    flow: [good ? 'Dòng tiền lớn đang tích lũy.' : mid ? 'Dòng tiền chưa rõ xu hướng.' : 'Bị bán ròng liên tục.', ['Khối ngoại ' + (good ? 'mua ròng' : 'bán ròng') + ' 5 phiên', 'Tự doanh ' + (mid ? 'mua ròng nhẹ' : 'bán ròng'), 'Tỷ trọng GTGD ổn định', 'Lệnh lớn chiếm ' + (good ? '41%' : '22%')]],
    macro: [`Ngành ${sec.name} ở pha ${PHASES[sec.phase].label}.`, [`Điểm ngành ${sec.score}`, `Δ tuần ${fmtSigned(sec.delta)}`, `Tỷ trọng GTGD ngành ${sec.share}%`, 'Chính sách không có thay đổi lớn']],
    news: [good ? 'Dòng tin tích cực.' : mid ? 'Tin tức trung lập.' : 'Có tin tiêu cực ảnh hưởng luận điểm.', ['Tin 10 ngày: ' + (good ? '5 tích cực' : '2 tích cực, 3 tiêu cực'), 'Không có tin bất thường', 'Sự kiện doanh nghiệp: chưa có', 'Giao dịch nội bộ: không']],
    risk: [good ? 'Rủi ro thấp, biến động ổn định.' : mid ? 'Rủi ro trung bình.' : 'Rủi ro cao, biến động lớn.', ['Beta ' + (1 + (100 - v) / 120).toFixed(2), 'Biến động 20 phiên ' + (1.2 + (100 - v) / 40).toFixed(1) + '%', 'Khoảng cách dừng lỗ 7.0%', 'Thanh khoản đủ cho vị thế cá nhân']],
  }[ANALYSTS[i].key];
  return { summary: T2[0], points: T2[1] };
}

function leadFor(s) {
  if (s.t === 'SSI') return SSI_LEAD;
  const pos = s.analysts.filter((v) => v >= 70).length;
  const weak = ANALYSTS.map((a, i) => [a, s.analysts[i]]).filter(([, v]) => v < 55);
  return {
    summary: `${pos} trên 6 nhà phân tích tích cực. Giai đoạn "${s.stage}" và ngành ${SECTOR_MAP[s.sector].name} ở pha ${PHASES[SECTOR_MAP[s.sector].phase].label} — kết luận: ${VERDICTS[s.verdict].label.toLowerCase()}.`,
    thesis: [`Giai đoạn giá: ${s.stage}.`, `Ngành ${SECTOR_MAP[s.sector].name} điểm ${SECTOR_MAP[s.sector].score}.`, `Điểm Early ${s.early} / 100.`, `Khối lượng ${s.volX.toFixed(2)}× trung bình.`, 'Chế độ thị trường: Uptrend xác nhận.'],
    disagreements: weak.slice(0, 2).map(([a, v]) => ({ who: `${a.name} · ${v}`, text: `${a.name} chấm dưới 55 — cần thêm xác nhận trước khi hành động.` })),
    invalid: `Đóng cửa dưới ${fmtP(planFor(s).stop)} hoặc ngành chuyển sang pha Cuối sóng.`,
  };
}

/* VNINDEX 6-month series */
const VNI_DATES = tradingDates(126);
const FTD_IDX = VNI_DATES.findIndex((x) => x.d === '21/10');
const VNI = (() => {
  const s = pathSeries([[0, 1214], [28, 1262], [52, 1301], [70, 1270], [88, 1212], [FTD_IDX - 3, 1166], [FTD_IDX, 1193], [125, 1284.36]], 126, 7, 0.012);
  s[125] = 1284.36;
  return s.map((v, i) => ({ ...VNI_DATES[i], v: +v.toFixed(2) }));
})();
const INDEX_SPARKS = Object.fromEntries(INDICES.map((ix) => [ix.id, pathSeries([[0, 100], [20, 100 - ix.trend], [39, 100 + ix.chg * 2.5]], 40, ix.seed, 0.02)]));

/* SSI flows: 20 sessions (tỷ) */
const FLOW_DATES = tradingDates(20);
const SSI_FLOWS = (() => {
  const r = rng(77);
  return FLOW_DATES.map((d, i) => ({ d: d.d, foreign: Math.round((r() - (i > 14 ? 0.15 : 0.55)) * 90), prop: Math.round((r() - (i > 16 ? 0.2 : 0.5)) * 30) }));
})();

/* ==========================================================================
   2b. HOOKS & CONTEXT
   ========================================================================== */
const AppCtx = createContext(null);
const useApp = () => useContext(AppCtx);

function useMeasure() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    setW(ref.current.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
function useDismiss(ref, open, onClose) {
  useEffect(() => {
    if (!open) return;
    const h = (e) => ref.current && !ref.current.contains(e.target) && onClose();
    const k = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('mousedown', h);
      document.removeEventListener('keydown', k);
    };
  }, [open, onClose, ref]);
}
const prefersReduced = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ==========================================================================
   3. PRIMITIVES
   ========================================================================== */
function Panel({ eyebrow, title, glow, right, children, className = '', bodyClass = '', noPad, as: As = 'section', id }) {
  const hid = id || (title ? 'p-' + hash(String(title)) : undefined);
  return (
    <As className={cx('hm-panel min-w-0 flex flex-col', glow && 'hm-glow', className)} aria-labelledby={title ? hid : undefined}>
      {(eyebrow || title || right) && (
        <header className="flex items-start justify-between gap-3 px-4 md:px-5 pt-4 md:pt-5">
          <div className="min-w-0">
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            {title && (
              <h2 id={hid} className="f-head text-[18px] md:text-[20px] leading-tight mt-1.5 tracking-[-0.04em]">
                {title}
              </h2>
            )}
          </div>
          {right && <div className="shrink-0 flex items-center gap-2 flex-wrap justify-end">{right}</div>}
        </header>
      )}
      <div className={cx(noPad ? '' : 'p-4 md:p-5', 'flex-1 min-w-0', bodyClass)}>{children}</div>
    </As>
  );
}

function PageTitle({ eyebrow, title, desc, right }) {
  return (
    <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 mb-6 md:mb-8">
      <div className="min-w-0">
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="f-head mt-3 text-[34px] sm:text-[44px] xl:text-[56px] leading-[0.98] tracking-[-0.068em] max-w-[18ch]">{title}</h1>
        {desc && <p className="mt-4 c-muted text-[14px] md:text-[15px] max-w-[64ch] leading-relaxed">{desc}</p>}
      </div>
      {right && <div className="flex items-center gap-2 flex-wrap">{right}</div>}
    </div>
  );
}

function Pill({ children, color = 'var(--muted-foreground)', solid, className = '', title, size = 'md' }) {
  return (
    <span
      title={title}
      className={cx('f-mono inline-flex items-center gap-1.5 whitespace-nowrap leading-none', size === 'sm' ? 'text-[10px] px-1.5 py-[3px]' : 'text-[11px] px-2 py-[5px]', className)}
      style={solid ? { background: color, color: 'var(--on-fill)', border: `1px solid ${color}` } : { color, border: `1px solid ${mix(color, 42)}`, background: mix(color, 8) }}
    >
      {children}
    </span>
  );
}
const VerdictPill = ({ v, size }) => <Pill color={VERDICTS[v].color} size={size}>{VERDICTS[v].label}</Pill>;
const PhasePill = ({ p, size }) => (
  <Pill color={PHASES[p].color} size={size}>
    <span aria-hidden className="w-1.5 h-1.5" style={{ background: PHASES[p].color }} />
    {PHASES[p].label}
  </Pill>
);
const StagePill = ({ s, size }) => <Pill color={STAGE_COLOR[s]} size={size}>{s}</Pill>;

function ScoreBar({ value, label = 'Điểm', size = 'md', showValue = true }) {
  const filled = Math.round(value / 10);
  const c = scoreColor(value);
  const w = size === 'sm' ? 5 : size === 'lg' ? 10 : 7;
  const h = size === 'sm' ? 10 : size === 'lg' ? 16 : 12;
  return (
    <span className="inline-flex items-center gap-2" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={`${label}: ${value} trên 100`}>
      <span className="inline-flex gap-[2px]" aria-hidden>
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} style={{ width: w, height: h, background: i < filled ? c : `rgba(${T.hl},.09)` }} />
        ))}
      </span>
      {showValue && (
        <span className={cx('num', size === 'lg' ? 'text-[15px]' : 'text-[12px]')} style={{ color: c, minWidth: 18, textAlign: 'right' }}>
          {value}
        </span>
      )}
    </span>
  );
}

function HeatStrip({ scores }) {
  return (
    <span className="inline-flex gap-[2px]" role="img" aria-label={ANALYSTS.map((a, i) => `${a.name} ${scores[i]}`).join(', ')}>
      {scores.map((v, i) => (
        <span key={i} title={`${ANALYSTS[i].name}: ${v}`} className="num text-[9.5px] w-[22px] h-[18px] inline-flex items-center justify-center" style={{ background: mix(scoreColor(v), v >= 70 ? 85 : v >= 45 ? 70 : 72), color: 'var(--on-fill)' }}>
          {v}
        </span>
      ))}
    </span>
  );
}

const FRESH = {
  realtime: { sym: '●', label: 'Realtime', color: 'var(--lime)' },
  delayed: { sym: '◐', label: 'Trễ 2 phút', color: 'var(--gold)' },
  delayed15: { sym: '◐', label: 'Trễ 15 phút', color: 'var(--gold)' },
  closed: { sym: '○', label: 'Dữ liệu đóng cửa 06/11', color: 'var(--subtle)' },
  down: { sym: '✕', label: 'Nguồn đang bảo trì', color: 'var(--coral)' },
};
function Freshness({ state, small }) {
  const app = useApp();
  const s = state || app.freshEff;
  const f = FRESH[s];
  return (
    <span className={cx('f-mono inline-flex items-center gap-1.5 whitespace-nowrap', small ? 'text-[10px]' : 'text-[11px]')} style={{ color: f.color }} role="status" aria-label={`Độ tươi dữ liệu: ${f.label}`}>
      {s === 'realtime' ? <span aria-hidden className="hm-dot glow-dot w-[7px] h-[7px] inline-block" /> : <span aria-hidden className="text-[11px] leading-none">{f.sym}</span>}
      {f.label}
    </span>
  );
}
const SESSIONS = {
  live: { label: 'Đang giao dịch · Phiên chiều', color: 'var(--foreground)' },
  lunch: { label: 'Nghỉ trưa', color: 'var(--gold)' },
  closed: { label: 'Đã đóng cửa', color: 'var(--subtle)' },
};
function SessionState({ state }) {
  const app = useApp();
  const s = SESSIONS[state || app.session];
  return <span className="f-mono text-[11px] whitespace-nowrap" style={{ color: s.color }}>{s.label}</span>;
}

/** Locked — never renders real numbers. Blurred placeholder + light overlay + one benefit + upgrade CTA. */
function Locked({ plan = 'Pro', benefit, rows = 2, cols = 3, variant = 'block', className = '', minH }) {
  const { setTier } = useApp();
  if (variant === 'inline') {
    return (
      <span className={cx('inline-flex items-center gap-2', className)}>
        <span aria-hidden className="num select-none" style={{ filter: 'blur(3.5px)', opacity: 0.7 }}>
          ••.•• – ••.••
        </span>
        <button className="f-mono text-[10px] c-lime inline-flex items-center gap-1 hover:underline" onClick={() => setTier(plan.toLowerCase())} aria-label={`Mở khoá bằng gói ${plan}`}>
          <Lock size={10} /> {plan.toUpperCase()}
        </button>
      </span>
    );
  }
  return (
    <div className={cx('relative overflow-hidden bd whitespace-normal grid', className)} style={{ minHeight: minH }} role="group" aria-label={`Nội dung gói ${plan}: ${benefit}`}>
      <div aria-hidden className="select-none p-3 grid gap-2 content-start" style={{ gridArea: '1 / 1', gridTemplateColumns: `repeat(${cols},minmax(0,1fr))`, filter: 'blur(5px)', opacity: 0.55 }}>
        {Array.from({ length: rows * cols }).map((_, i) => (
          <div key={i} className="bd p-3 bg-panel2">
            <div className="h-[6px] w-14 mb-3" style={{ background: `rgba(${T.hl},.18)` }} />
            <div className="num text-[20px]">••.••</div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-center p-4" style={{ gridArea: '1 / 1', background: `linear-gradient(180deg, rgba(${T.bgRGB},.25), rgba(${T.bgRGB},.7))` }}>
        <div className="text-center max-w-[360px]">
          <div className="eyebrow inline-flex items-center gap-1.5">
            <Lock size={11} /> GÓI {plan.toUpperCase()}
          </div>
          <p className="mt-2 text-[13px] leading-relaxed">{benefit}</p>
          <button className="btn btn-p mt-3" onClick={() => setTier(plan.toLowerCase())}>
            Nâng cấp {plan}
          </button>
        </div>
      </div>
    </div>
  );
}

function Skeleton({ h = 12, w = '100%', className = '' }) {
  return <div aria-hidden className={cx('sk', className)} style={{ height: h, width: w }} />;
}
function SkeletonBlock({ lines = 4 }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Đang tải">
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} h={i === 0 ? 18 : 11} w={i === 0 ? '45%' : `${92 - i * 9}%`} />
      ))}
    </div>
  );
}

/** Minimal line-art for empty states (wave + crescent). */
function LineArt({ kind = 'wave', size = 120 }) {
  return (
    <svg width={size} height={size * 0.6} viewBox="0 0 120 72" fill="none" aria-hidden>
      <rect x="0.5" y="0.5" width="119" height="71" stroke="var(--line)" />
      {kind === 'wave' ? (
        <>
          <path d="M8 52 C 24 52, 28 30, 44 30 S 64 46, 78 40 S 98 18, 112 20" stroke="var(--lime-soft)" strokeWidth="1.2" />
          <path d="M8 60 C 26 60, 34 46, 50 46 S 72 56, 112 44" stroke="var(--subtle)" strokeWidth="1" strokeDasharray="2 3" />
          <circle cx="92" cy="22" r="7" stroke="var(--lime)" strokeWidth="1.2" />
          <circle cx="95" cy="20" r="6" fill="var(--panel)" />
        </>
      ) : (
        <>
          <path d="M14 56 H106" stroke="var(--line)" />
          <path d="M22 50 V30 M40 50 V22 M58 50 V36 M76 50 V26 M94 50 V40" stroke="var(--subtle)" strokeDasharray="2 3" />
          <path d="M50 18 L70 18 M60 8 L60 28" stroke="var(--coral)" strokeWidth="1.2" transform="rotate(45 60 18)" />
        </>
      )}
    </svg>
  );
}
function EmptyState({ title, desc, action, kind }) {
  return (
    <div className="flex flex-col items-center text-center py-10 px-4">
      <LineArt kind={kind} />
      <div className="f-head text-[18px] mt-5">{title}</div>
      {desc && <p className="c-muted text-[13px] mt-1.5 max-w-[42ch]">{desc}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
function ErrorState({ text = 'Chưa tải được tin tức', onRetry, lines = 3 }) {
  return (
    <div role="alert">
      <div className="space-y-3 opacity-60">
        {Array.from({ length: lines }).map((_, i) => (
          <Skeleton key={i} h={11} w={`${88 - i * 12}%`} />
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2 text-[13px]">
        <AlertTriangle size={14} className="c-coral" aria-hidden />
        <span className="c-muted">{text}</span>
        <span className="c-subtle">·</span>
        <button className="c-lime f-mono text-[12px] inline-flex items-center gap-1 hover:underline" onClick={onRetry}>
          <RefreshCw size={12} /> Thử lại
        </button>
      </div>
    </div>
  );
}

function Spark({ data, color = 'var(--lime)', w = 120, h = 34, fill = true }) {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const pts = data.map((v, i) => [(i / (data.length - 1)) * w, h - 2 - ((v - min) / (max - min || 1)) * (h - 4)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const gid = 'sg' + hash(color + data.length + data[3]);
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
  );
}

/** Wraps a value; flashes lime/coral for 400ms on change. */
function Flash({ value, children, className = '' }) {
  const prev = useRef(value);
  const [f, setF] = useState('');
  useEffect(() => {
    if (value === prev.current) return;
    const dir = value > prev.current ? 'flash-up' : 'flash-down';
    prev.current = value;
    setF('');
    const a = requestAnimationFrame(() => setF(dir));
    const t = setTimeout(() => setF(''), 420);
    return () => {
      cancelAnimationFrame(a);
      clearTimeout(t);
    };
  }, [value]);
  return <span className={cx(className, f)}>{children}</span>;
}
const Pct = ({ v, className = '' }) => (
  <span className={cx('num', className)} style={{ color: toneColor(v) }}>
    {fmtPct(v)}
  </span>
);

function Segmented({ options, value, onChange, label, size = 'md' }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex bd">
      {options.map((o) => {
        const opt = typeof o === 'object' ? o : { v: o, l: o };
        const active = value === opt.v;
        return (
          <button
            key={opt.v}
            role="radio"
            aria-checked={active}
            disabled={opt.locked}
            title={opt.locked ? opt.lockNote : undefined}
            onClick={() => !opt.locked && onChange(opt.v)}
            className={cx('f-mono inline-flex items-center gap-1 transition-colors', size === 'sm' ? 'text-[10.5px] h-7 px-2' : 'text-[11px] h-8 px-2.5', active ? 'bg-limefill c-ink' : 'c-muted hv-lime', opt.locked && 'opacity-60')}
          >
            {opt.locked && <Lock size={9} aria-hidden />}
            {opt.l}
          </button>
        );
      })}
    </div>
  );
}

function Tabs({ tabs, value, onChange, label }) {
  return (
    <div role="tablist" aria-label={label} className="flex bd-b overflow-x-auto overflow-y-hidden scroll-thin">
      {tabs.map((t) => (
        <button
          key={t.v}
          role="tab"
          aria-selected={value === t.v}
          onClick={() => onChange(t.v)}
          className={cx('f-mono text-[11.5px] px-3 h-9 -mb-px whitespace-nowrap transition-colors', value === t.v ? 'c-lime' : 'c-muted hv-fg')}
          style={{ borderBottom: `2px solid ${value === t.v ? 'var(--lime)' : 'transparent'}` }}
        >
          {t.l}
        </button>
      ))}
    </div>
  );
}

function Dialog({ open, onClose, title, eyebrow, children, footer, width = 460 }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const k = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    const t = setTimeout(() => (ref.current?.querySelector('input,select,textarea') || ref.current?.querySelector('button'))?.focus(), 30);
    return () => {
      document.removeEventListener('keydown', k);
      clearTimeout(t);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-6" style={{ background: 'rgba(3,8,6,.72)', backdropFilter: 'blur(3px)' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="bg-pop bd w-full view-in" style={{ maxWidth: width }}>
        <div className="flex items-start justify-between px-5 pt-5">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <div className="f-head text-[20px] mt-1">{title}</div>
          </div>
          <button className="btn btn-g btn-sm" onClick={onClose} aria-label="Đóng">
            <X size={14} />
          </button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="px-5 pb-5 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

function Field({ label, children, hint }) {
  return (
    <label className="block">
      <span className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="block text-[11px] c-subtle mt-1">{hint}</span>}
    </label>
  );
}

const Disclaimer = ({ className = '' }) => <p className={cx('f-mono text-[10px] c-subtle', className)}>Không phải khuyến nghị đầu tư.</p>;

/* ==========================================================================
   4. CHARTS
   ========================================================================== */
function IndexChart({ data, height = 260, marker }) {
  const [ref, w] = useMeasure();
  const [hover, setHover] = useState(null);
  const H = height;
  const m = { l: 8, r: 48, t: 16, b: 24 };
  const W = Math.max(w, 280);
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const vals = data.map((d) => d.v);
  const min = Math.floor(Math.min(...vals) / 20) * 20 - 10;
  const max = Math.ceil(Math.max(...vals) / 20) * 20 + 10;
  const x = (i) => m.l + (i / (data.length - 1)) * pw;
  const y = (v) => m.t + (1 - (v - min) / (max - min)) * ph;
  const d = data.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.v).toFixed(1)).join(' ');
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);
  const months = data.map((p, i) => [p, i]).filter(([p, i]) => i === 0 || p.m !== data[i - 1].m);
  const hp = hover != null ? data[hover] : null;
  const last = data[data.length - 1];
  return (
    <div ref={ref} className="relative">
      <div className="flex items-baseline gap-3 mb-2 num text-[11px] c-muted h-4">
        {hp ? (
          <>
            <span>{hp.d}/{hp.y}</span>
            <span className="c-fg">{fmtIdx(hp.v)}</span>
          </>
        ) : (
          <>
            <span>07/11/2026</span>
            <span className="c-fg">{fmtIdx(last.v)}</span>
            <Pct v={0.92} />
          </>
        )}
      </div>
      {w > 0 && (
        <svg width={W} height={H} role="img" aria-label={`Biểu đồ VNINDEX 6 tháng, từ ${fmtIdx(data[0].v)} lên ${fmtIdx(last.v)}. Ngày follow-through 21/10.`} onMouseLeave={() => setHover(null)} onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(clamp(Math.round(((e.clientX - r.left - m.l) / pw) * (data.length - 1)), 0, data.length - 1));
        }}>
          <defs>
            <linearGradient id="vniFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={T.lime} stopOpacity=".16" />
              <stop offset="1" stopColor={T.lime} stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={`rgba(${T.hl},.07)`} />
              <text x={W - m.r + 6} y={y(t) + 3} className="tick">{Math.round(t).toLocaleString('en-US')}</text>
            </g>
          ))}
          {months.map(([p, i]) => (
            <text key={i} x={x(i)} y={H - 6} className="tick">{'T' + (p.m + 1)}</text>
          ))}
          <path d={`${d} L${x(data.length - 1)} ${m.t + ph} L${m.l} ${m.t + ph} Z`} fill="url(#vniFill)" />
          <path d={d} fill="none" stroke={T.lime} strokeWidth="1.5" />
          {marker != null && (
            <g>
              <line x1={x(marker)} x2={x(marker)} y1={m.t} y2={m.t + ph} stroke={T.gold} strokeDasharray="3 3" />
              <rect x={x(marker) - 4} y={y(data[marker].v) - 4} width="8" height="8" fill={T.gold} />
              {(() => {
                const left = x(marker) + 132 > W - m.r;
                const bx = left ? x(marker) - 128 : x(marker) + 6;
                return (
                  <>
                    <rect x={bx} y={m.t + 2} width="122" height="18" fill={T.background} stroke={mix(T.gold, 50)} />
                    <text x={bx + 6} y={m.t + 14} className="f-mono" fontSize="10" fill={T.gold}>Follow-through 21/10</text>
                  </>
                );
              })()}
            </g>
          )}
          <rect x={x(data.length - 1) - 3} y={y(last.v) - 3} width="6" height="6" fill={T.lime} />
          {hover != null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ph} stroke={`rgba(${T.hl},.25)`} />
              <rect x={x(hover) - 3} y={y(hp.v) - 3} width="6" height="6" fill={T.foreground} />
            </g>
          )}
        </svg>
      )}
      <table className="sr-only">
        <caption>VNINDEX theo tháng</caption>
        <tbody>
          {months.map(([p, i]) => (
            <tr key={i}>
              <td>{p.d}/{p.y}</td>
              <td>{fmtIdx(p.v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Relative Rotation Graph. tail = weeks of history to draw; anim = fractional week offset during replay. */
function RRGChart({ sectors, tail = 0, selected, onSelect, anim }) {
  const VW = 640;
  const VH = 500;
  const m = { l: 44, r: 16, t: 16, b: 40 };
  const D = { x0: 95.5, x1: 105.5, y0: 95.5, y1: 105.5 };
  const sx = (v) => m.l + ((clamp(v, D.x0, D.x1) - D.x0) / (D.x1 - D.x0)) * (VW - m.l - m.r);
  const sy = (v) => m.t + (1 - (clamp(v, D.y0, D.y1) - D.y0) / (D.y1 - D.y0)) * (VH - m.t - m.b);
  const cx0 = sx(100);
  const cy0 = sy(100);
  const offset = anim ?? 0;
  const at = (s, k) => {
    const k0 = Math.floor(k);
    const k1 = Math.min(12, k0 + 1);
    const f = k - k0;
    const a = s.tail[k0];
    const b = s.tail[k1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  const pos = sectors.map((s) => {
    const p = at(s, offset);
    return { s, x: sx(p[0]), y: sy(p[1]), raw: p };
  });
  // label placement — greedy, avoids overlaps with other labels & dots
  const placed = [];
  const labels = [...pos]
    .sort((a, b) => a.y - b.y)
    .map((p) => {
      const w = p.s.short.length * 6.4 + 8;
      const h = 14;
      const cands = [[9, -16], [9, 4], [-w - 9, -16], [-w - 9, 4], [9, -30], [9, 18], [-w / 2, -30], [-w / 2, 14]];
      let best = cands[0];
      for (const c of cands) {
        const r = { x: p.x + c[0], y: p.y + c[1], w, h };
        const hit = placed.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y) || pos.some((o) => o !== p && o.x > r.x - 4 && o.x < r.x + r.w + 4 && o.y > r.y - 4 && o.y < r.y + r.h + 4) || r.x < m.l || r.x + r.w > VW - m.r || r.y < m.t;
        if (!hit) {
          best = c;
          break;
        }
      }
      const r = { x: p.x + best[0], y: p.y + best[1], w, h };
      placed.push(r);
      return { ...p, lx: r.x, ly: r.y, lw: w };
    });
  const quads = [
    { k: 'improving', x: m.l, y: m.t, w: cx0 - m.l, h: cy0 - m.t, lx: m.l + 10, ly: m.t + 18, anchor: 'start' },
    { k: 'leading', x: cx0, y: m.t, w: VW - m.r - cx0, h: cy0 - m.t, lx: VW - m.r - 10, ly: m.t + 18, anchor: 'end' },
    { k: 'weakening', x: cx0, y: cy0, w: VW - m.r - cx0, h: VH - m.b - cy0, lx: VW - m.r - 10, ly: VH - m.b - 10, anchor: 'end' },
    { k: 'lagging', x: m.l, y: cy0, w: cx0 - m.l, h: VH - m.b - cy0, lx: m.l + 10, ly: VH - m.b - 10, anchor: 'start' },
  ];
  const ticks = [96, 98, 100, 102, 104];
  return (
    <div>
      <svg viewBox={`0 0 ${VW} ${VH}`} className="w-full h-auto block" role="img" aria-label={`Biểu đồ xoay vòng ngành (RRG). ${sectors.map((s) => `${s.name}: ${PHASES[s.phase].label}`).join('; ')}.`}>
        {quads.map((q) => (
          <g key={q.k}>
            <rect x={q.x} y={q.y} width={q.w} height={q.h} fill={PHASES[q.k].hex} fillOpacity="0.045" />
            <text x={q.lx} y={q.ly} textAnchor={q.anchor} className="f-mono" fontSize="10" letterSpacing="1.6" fill={PHASES[q.k].hex} fillOpacity=".85">{PHASES[q.k].code}</text>
          </g>
        ))}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={sx(t)} x2={sx(t)} y1={m.t} y2={VH - m.b} stroke={`rgba(${T.hl},.05)`} />
            <line x1={m.l} x2={VW - m.r} y1={sy(t)} y2={sy(t)} stroke={`rgba(${T.hl},.05)`} />
            <text x={sx(t)} y={VH - m.b + 16} textAnchor="middle" className="tick">{t}</text>
            <text x={m.l - 8} y={sy(t) + 3} textAnchor="end" className="tick">{t}</text>
          </g>
        ))}
        <line x1={cx0} x2={cx0} y1={m.t} y2={VH - m.b} stroke={`rgba(${T.hl},.28)`} />
        <line x1={m.l} x2={VW - m.r} y1={cy0} y2={cy0} stroke={`rgba(${T.hl},.28)`} />
        <rect x={m.l} y={m.t} width={VW - m.l - m.r} height={VH - m.t - m.b} fill="none" stroke="var(--line)" />
        <text x={VW - m.r} y={VH - 6} textAnchor="end" className="tick">RS-RATIO →</text>
        <text x={12} y={m.t + 4} className="tick" transform={`rotate(-90 12 ${m.t + 4})`} textAnchor="end">RS-MOMENTUM →</text>

        {tail > 0 &&
          pos.map(({ s }) => {
            const end = Math.min(12, offset + tail);
            const pts = [at(s, offset)];
            for (let k = Math.ceil(offset + 0.0001); k <= end; k++) pts.push(s.tail[k]);
            const dim = selected && selected !== s.id;
            return (
              <g key={s.id + 't'} opacity={dim ? 0.3 : 1} pointerEvents="none">
                {pts.slice(1).map((p, i) => {
                  const a = pts[i];
                  const op = 0.85 * (1 - (i + 1) / (pts.length + 1)) + 0.1;
                  return <line key={i} x1={sx(a[0])} y1={sy(a[1])} x2={sx(p[0])} y2={sy(p[1])} stroke={PHASES[s.phase].hex} strokeOpacity={op} strokeWidth="1.4" />;
                })}
                {pts.slice(1).map((p, i) => (
                  <rect key={'d' + i} x={sx(p[0]) - 1.5} y={sy(p[1]) - 1.5} width="3" height="3" fill={PHASES[s.phase].hex} fillOpacity={0.75 * (1 - (i + 1) / (pts.length + 1)) + 0.1} />
                ))}
              </g>
            );
          })}

        {labels.map(({ s, x, y, raw, lx, ly, lw }) => {
          const ph = phaseOf(raw[0], raw[1]);
          const sel = selected === s.id;
          const dim = selected && !sel;
          return (
            <g
              key={s.id}
              tabIndex={0}
              role="button"
              aria-pressed={sel}
              aria-label={`${s.name}: ${PHASES[ph].label}, RS-Ratio ${raw[0].toFixed(1)}, RS-Momentum ${raw[1].toFixed(1)}`}
              onClick={() => onSelect?.(s.id)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect?.(s.id))}
              style={{ cursor: 'pointer' }}
              opacity={dim ? 0.45 : 1}
              className="rrg-node"
            >
              <line x1={x} y1={y} x2={lx < x ? lx + lw : lx} y2={ly + 7} stroke={PHASES[ph].hex} strokeOpacity=".35" />
              <rect x={x - (sel ? 6 : 4.5)} y={y - (sel ? 6 : 4.5)} width={sel ? 12 : 9} height={sel ? 12 : 9} fill={PHASES[ph].hex} stroke={sel ? T.foreground : T.background} strokeWidth={sel ? 1.5 : 1} />
              <rect x={lx} y={ly} width={lw} height={14} fill={T.background} fillOpacity=".82" stroke={sel ? PHASES[ph].hex : 'none'} />
              <text x={lx + 4} y={ly + 10.5} className="f-mono" fontSize="10.5" fill={sel ? PHASES[ph].hex : T.foreground}>{s.short}</text>
            </g>
          );
        })}
      </svg>
      <table className="sr-only">
        <caption>Vị trí ngành trên RRG</caption>
        <thead>
          <tr>
            <th>Ngành</th>
            <th>Pha</th>
            <th>RS-Ratio</th>
            <th>RS-Momentum</th>
          </tr>
        </thead>
        <tbody>
          {sectors.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>{PHASES[s.phase].label}</td>
              <td>{s.rs}</td>
              <td>{s.mom}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const RANGES = [
  { v: '3M', n: 63 },
  { v: '6M', n: 126 },
  { v: '1Y', n: 250 },
  { v: '5Y', n: 0 },
];
function CandleChart({ stock, plan, showPlan }) {
  const [range, setRange] = useState('6M');
  const [ind, setInd] = useState('vol');
  const [hover, setHover] = useState(null);
  const [ref, w] = useMeasure();
  const all = useMemo(() => candlesFor(stock), [stock]);
  const { rows, ma20, ma50, r14, md } = useMemo(() => {
    const src = range === '5Y' ? toWeekly(all) : all;
    const c = src.map((k) => k.c);
    const a20 = sma(c, 20);
    const a50 = sma(c, 50);
    const rs = rsi(c);
    const mc = macd(c);
    const n = range === '5Y' ? src.length : RANGES.find((r) => r.v === range).n;
    const s0 = src.length - n;
    return { rows: src.slice(s0), ma20: a20.slice(s0), ma50: a50.slice(s0), r14: rs.slice(s0), md: { m: mc.m.slice(s0), s: mc.s.slice(s0), h: mc.h.slice(s0) } };
  }, [all, range]);
  const W = Math.max(w, 300);
  const m = { l: 6, r: 52, t: 10, b: 4 };
  const H1 = w < 600 ? 240 : 320;
  const H2 = 84;
  const pw = W - m.l - m.r;
  const ph = H1 - m.t - m.b;
  const n = rows.length;
  const step = pw / n;
  const bw = Math.max(1, step * 0.62);
  const levels = showPlan ? [plan.stop, plan.zoneHi] : [];
  const lo = Math.min(...rows.map((k) => k.l), ...(showPlan ? [plan.stop] : []), stock.pivot) * 0.985;
  const hi = Math.max(...rows.map((k) => k.h), ...levels, stock.pivot) * 1.015;
  const x = (i) => m.l + i * step + step / 2;
  const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * ph;
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 5);
  const line = (arr) => arr.map((v, i) => (v == null ? '' : (arr[i - 1] == null ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(v).toFixed(1))).join(' ');
  const k = hover != null ? rows[hover] : rows[n - 1];
  const vmax = Math.max(...rows.map((r) => r.v));
  const labels = rows.map((r, i) => [r, i]).filter(([r, i]) => i > 0 && (range === '5Y' ? r.y !== rows[i - 1].y : r.m !== rows[i - 1].m));
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(clamp(Math.floor((e.clientX - r.left - m.l) / step), 0, n - 1));
  };
  const zoneX = x(Math.max(0, n - Math.min(n, range === '5Y' ? 6 : 24)));
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="num text-[11px] c-muted flex flex-wrap gap-x-3 gap-y-1" aria-live="polite">
          <span className="c-fg">{k.d}/{k.y}</span>
          <span>M <span className="c-fg">{fmtP(k.o)}</span></span>
          <span>C <span className="c-fg">{fmtP(k.h)}</span></span>
          <span>T <span className="c-fg">{fmtP(k.l)}</span></span>
          <span>Đ <span style={{ color: k.c >= k.o ? 'var(--lime)' : 'var(--coral)' }}>{fmtP(k.c)}</span></span>
          <span>KL <span className="c-fg">{fmtVol(k.v)}</span></span>
        </div>
        <Segmented size="sm" label="Khung thời gian" options={RANGES.map((r) => r.v)} value={range} onChange={setRange} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 f-mono text-[10px] c-muted">
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-[2px]" style={{ background: T.lime }} />MA20</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-[2px]" style={{ background: T.sky }} />MA50</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-3 border-t border-dashed" style={{ borderColor: T.gold }} />Pivot {fmtP(stock.pivot)}</span>
        {showPlan ? (
          <>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2" style={{ background: mix(T.lime, 22) }} />Vùng mua</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-[2px]" style={{ background: T.coral }} />Dừng lỗ</span>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 c-subtle"><Lock size={9} />Vùng mua & dừng lỗ — gói Pro</span>
        )}
      </div>
      <div ref={ref} className="relative">
        {w > 0 && (
          <svg width={W} height={H1} onMouseMove={move} onMouseLeave={() => setHover(null)} role="img" aria-label={`Biểu đồ nến ${stock.t} khung ${range}. Giá hiện tại ${fmtP(stock.price)}, pivot ${fmtP(stock.pivot)}.`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={`rgba(${T.hl},.06)`} />
                <text x={W - m.r + 6} y={y(t) + 3} className="tick">{fmtP(t)}</text>
              </g>
            ))}
            {labels.map(([r, i]) => (
              <line key={i} x1={x(i)} x2={x(i)} y1={m.t} y2={H1 - m.b} stroke={`rgba(${T.hl},.04)`} />
            ))}
            {showPlan && (
              <g>
                <rect x={zoneX} y={y(plan.zoneHi)} width={W - m.r - zoneX} height={Math.max(2, y(plan.zoneLo) - y(plan.zoneHi))} fill={T.lime} fillOpacity=".09" />
                <line x1={zoneX} x2={W - m.r} y1={y(plan.stop)} y2={y(plan.stop)} stroke={T.coral} strokeWidth="1.2" />
                <rect x={W - m.r} y={y(plan.stop) - 8} width={m.r} height={16} fill={T.coral} />
                <text x={W - m.r + 4} y={y(plan.stop) + 3.5} className="f-mono" fontSize="10" fill={T.background}>{fmtP(plan.stop)}</text>
                <text x={zoneX + 6} y={y(plan.stop) - 5} className="f-mono" fontSize="9.5" fill={T.coral}>DỪNG LỖ {fmtPct(plan.stopPct, 1)}</text>
                <text x={zoneX + 6} y={y(plan.zoneHi) + 12} className="f-mono" fontSize="9.5" fill={T.lime}>VÙNG MUA</text>
              </g>
            )}
            <line x1={m.l} x2={W - m.r} y1={y(stock.pivot)} y2={y(stock.pivot)} stroke={T.gold} strokeDasharray="5 4" />
            <rect x={W - m.r} y={y(stock.pivot) - 8} width={m.r} height={16} fill={T.background} stroke={T.gold} />
            <text x={W - m.r + 4} y={y(stock.pivot) + 3.5} className="f-mono" fontSize="10" fill={T.gold}>{fmtP(stock.pivot)}</text>
            {rows.map((r, i) => {
              const up = r.c >= r.o;
              const col = up ? T.lime : T.coral;
              const top = y(Math.max(r.o, r.c));
              const bh = Math.max(1, Math.abs(y(r.o) - y(r.c)));
              return (
                <g key={i}>
                  <line x1={x(i)} x2={x(i)} y1={y(r.h)} y2={y(r.l)} stroke={col} strokeOpacity=".8" />
                  <rect x={x(i) - bw / 2} y={top} width={bw} height={bh} fill={up ? col : T.background} stroke={col} strokeWidth={up ? 0 : 1} />
                </g>
              );
            })}
            <path d={line(ma50)} fill="none" stroke={T.sky} strokeWidth="1.2" />
            <path d={line(ma20)} fill="none" stroke={T.lime} strokeWidth="1.2" strokeOpacity=".9" />
            <rect x={W - m.r} y={y(rows[n - 1].c) - 8} width={m.r} height={16} fill={rows[n - 1].c >= rows[n - 1].o ? T.lime : T.coral} />
            <text x={W - m.r + 4} y={y(rows[n - 1].c) + 3.5} className="f-mono" fontSize="10" fill={T.background}>{fmtP(rows[n - 1].c)}</text>
            {hover != null && (
              <g pointerEvents="none">
                <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={H1} stroke={`rgba(${T.hl},.25)`} strokeDasharray="2 3" />
              </g>
            )}
          </svg>
        )}
        <div className="mt-2">
          <Tabs label="Chỉ báo phụ" value={ind} onChange={setInd} tabs={[{ v: 'vol', l: 'Khối lượng' }, { v: 'rsi', l: 'RSI 14' }, { v: 'macd', l: 'MACD 12·26·9' }]} />
        </div>
        {w > 0 && (
          <svg width={W} height={H2} className="mt-2" role="img" aria-label={ind === 'vol' ? 'Khối lượng giao dịch' : ind === 'rsi' ? `RSI 14: ${r14[n - 1]?.toFixed(0)}` : 'MACD'}>
            {ind === 'vol' &&
              rows.map((r, i) => {
                const h = (r.v / vmax) * (H2 - 14);
                return <rect key={i} x={x(i) - bw / 2} y={H2 - h} width={bw} height={h} fill={r.c >= r.o ? T.lime : T.coral} fillOpacity={i === n - 1 ? 0.95 : 0.4} />;
              })}
            {ind === 'vol' && <text x={W - m.r + 6} y={12} className="tick">{fmtVol(vmax)}</text>}
            {ind === 'rsi' && (
              <g>
                {[30, 50, 70].map((lv) => (
                  <g key={lv}>
                    <line x1={m.l} x2={W - m.r} y1={H2 - (lv / 100) * H2} y2={H2 - (lv / 100) * H2} stroke={lv === 50 ? `rgba(${T.hl},.08)` : `rgba(${T.hl},.16)`} strokeDasharray={lv === 50 ? '' : '3 3'} />
                    <text x={W - m.r + 6} y={H2 - (lv / 100) * H2 + 3} className="tick">{lv}</text>
                  </g>
                ))}
                <path d={r14.map((v, i) => (v == null ? '' : (r14[i - 1] == null ? 'M' : 'L') + x(i).toFixed(1) + ' ' + (H2 - (v / 100) * H2).toFixed(1))).join(' ')} fill="none" stroke={T.mint} strokeWidth="1.2" />
              </g>
            )}
            {ind === 'macd' &&
              (() => {
                const mx = Math.max(...md.m.map(Math.abs), ...md.h.map(Math.abs)) || 1;
                const yy = (v) => H2 / 2 - (v / mx) * (H2 / 2 - 4);
                return (
                  <g>
                    <line x1={m.l} x2={W - m.r} y1={H2 / 2} y2={H2 / 2} stroke={`rgba(${T.hl},.12)`} />
                    {md.h.map((v, i) => (
                      <rect key={i} x={x(i) - bw / 2} y={Math.min(yy(v), H2 / 2)} width={bw} height={Math.abs(yy(v) - H2 / 2)} fill={v >= 0 ? T.lime : T.coral} fillOpacity=".45" />
                    ))}
                    <path d={md.m.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + yy(v).toFixed(1)).join(' ')} fill="none" stroke={T.sky} strokeWidth="1.1" />
                    <path d={md.s.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + yy(v).toFixed(1)).join(' ')} fill="none" stroke={T.gold} strokeWidth="1.1" />
                  </g>
                );
              })()}
          </svg>
        )}
        <div className="flex justify-between num text-[10px] c-subtle mt-1 pr-[52px]" aria-hidden>
          {labels.filter((_, i, a) => i % Math.ceil(a.length / 6 || 1) === 0).map(([r, i]) => (
            <span key={i}>{range === '5Y' ? r.y : `T${r.m + 1}/${String(r.y).slice(2)}`}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function RadarScore({ scores, center, size = 280, locked }) {
  const c = size / 2;
  const R = size / 2 - 38;
  const ang = (i) => -Math.PI / 2 + (i * Math.PI * 2) / 6;
  const pt = (i, v) => [c + Math.cos(ang(i)) * R * (v / 100), c + Math.sin(ang(i)) * R * (v / 100)];
  const poly = scores.map((v, i) => pt(i, v).join(',')).join(' ');
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${size} ${size}`} className="w-full h-auto max-w-[300px] mx-auto block" role="img" aria-label={`Điểm hội tụ ${center}. ${ANALYSTS.map((a, i) => `${a.name} ${scores[i]}`).join(', ')}.`}>
        {[25, 50, 75, 100].map((lv) => (
          <polygon key={lv} points={ANALYSTS.map((_, i) => pt(i, lv).join(',')).join(' ')} fill="none" stroke={`rgba(${T.hl},.09)`} />
        ))}
        {ANALYSTS.map((_, i) => (
          <line key={i} x1={c} y1={c} x2={pt(i, 100)[0]} y2={pt(i, 100)[1]} stroke={`rgba(${T.hl},.07)`} />
        ))}
        <polygon points={poly} fill={T.lime} fillOpacity=".13" stroke={T.lime} strokeWidth="1.3" />
        {scores.map((v, i) => {
          const [px, py] = pt(i, v);
          return <rect key={i} x={px - 2.5} y={py - 2.5} width="5" height="5" fill={scoreColor(v).includes('lime') ? T.lime : scoreColor(v).includes('gold') ? T.gold : T.coral} />;
        })}
        {ANALYSTS.map((a, i) => {
          const [lx, ly] = pt(i, 128);
          return (
            <g key={a.key}>
              <text x={lx} y={ly - 3} textAnchor="middle" className="f-mono" fontSize="9" fill={T.subtle}>{a.name.split(' ')[0].toUpperCase()}</text>
              <text x={lx} y={ly + 9} textAnchor="middle" className="f-mono" fontSize="11" fill={T.foreground}>{scores[i]}</text>
            </g>
          );
        })}
        <rect x={c - 30} y={c - 22} width="60" height="44" fill={T.background} stroke={mix(T.lime, 40)} />
        <text x={c} y={c + 4} textAnchor="middle" fontFamily="Space Grotesk" fontSize="24" fontWeight="500" fill={T.lime} letterSpacing="-1">{locked ? '••' : center}</text>
        <text x={c} y={c + 16} textAnchor="middle" className="f-mono" fontSize="7.5" fill={T.subtle} letterSpacing="1">HỘI TỤ</text>
      </svg>
    </figure>
  );
}

function FlowBars({ rows, field, labelKey = 'short', unit = ' tỷ' }) {
  const mx = Math.max(...rows.map((r) => Math.abs(r[field]))) || 1;
  return (
    <div className="space-y-[7px]" role="img" aria-label={rows.map((r) => `${r[labelKey]} ${fmtSigned(r[field], unit)}`).join(', ')}>
      {rows.map((r) => {
        const v = r[field];
        const pct = (Math.abs(v) / mx) * 50;
        return (
          <div key={r.id || r[labelKey]} className="grid grid-cols-[96px_1fr_64px] sm:grid-cols-[120px_1fr_72px] items-center gap-2">
            <span className="text-[12px] c-muted truncate">{r[labelKey]}</span>
            <span className="relative h-[10px]">
              <span className="absolute top-0 bottom-0 left-1/2 w-px" style={{ background: `rgba(${T.hl},.2)` }} />
              <span className="absolute top-0 bottom-0" style={{ left: v >= 0 ? '50%' : `${50 - pct}%`, width: `${pct}%`, background: v >= 0 ? T.lime : T.coral, opacity: 0.85 }} />
            </span>
            <span className="num text-[12px] text-right" style={{ color: toneColor(v) }}>{fmtSigned(v)}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ==========================================================================
   5. DOMAIN COMPONENTS
   ========================================================================== */
function StockTable({ rows, compact, lockedRest = 0, maxH, empty }) {
  const { go, live, watch, toggleWatch, tier } = useApp();
  if (!rows.length && !lockedRest) return empty || null;
  const cols = compact ? 6 : 12;
  return (
    <div className={cx('overflow-auto scroll-thin', maxH && 'relative')} style={{ maxHeight: maxH }}>
      <table className={cx('tbl', maxH && 'sticky-h')}>
        <thead>
          <tr>
            <th className="w-8"><span className="sr-only">Watchlist</span></th>
            <th>Mã</th>
            {!compact && <th>Ngành</th>}
            <th className="r">Giá</th>
            <th className="r">+/−</th>
            {!compact && <th>Giai đoạn</th>}
            <th>Kết luận</th>
            <th>Hội tụ</th>
            {!compact && <th className="r">Early</th>}
            {!compact && <th title="Kỹ thuật · Cơ bản · Dòng tiền · Vĩ mô · Tin tức · Rủi ro">6 nhà phân tích</th>}
            {!compact && <th className="r">KL/TB20</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const lv = live[s.t] || { p: s.price, c: s.chg };
            const starred = watch.includes(s.t);
            return (
              <tr key={s.t} className="row-h cursor-pointer" onClick={() => go('stock', s.t)} onKeyDown={(e) => e.key === 'Enter' && go('stock', s.t)} tabIndex={0} aria-label={`${s.t}, ${s.name}`}>
                <td className="!pr-0">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleWatch(s.t);
                    }}
                    aria-label={starred ? `Bỏ ${s.t} khỏi watchlist` : `Thêm ${s.t} vào watchlist`}
                    aria-pressed={starred}
                    className="p-1 -m-1 transition-colors hv-lime"
                    style={{ color: starred ? T.lime : T.subtle }}
                  >
                    <Star size={14} fill={starred ? T.lime : 'none'} />
                  </button>
                </td>
                <td>
                  <div className="flex items-baseline gap-2">
                    <span className="f-mono text-[13px] font-medium">{s.t}</span>
                    <span className="f-mono text-[9.5px] c-subtle">{s.ex}</span>
                    {s.vn30 && <span className="f-mono text-[9px] c-sky">VN30</span>}
                  </div>
                  {!compact && <div className="text-[11.5px] c-subtle truncate max-w-[200px]">{s.name}</div>}
                </td>
                {!compact && <td className="c-muted text-[12px]">{SECTOR_MAP[s.sector].name}</td>}
                <td className="r">
                  <Flash value={lv.p} className="num px-1">{fmtP(lv.p)}</Flash>
                </td>
                <td className="r"><Pct v={lv.c} /></td>
                {!compact && <td><StagePill s={s.stage} size="sm" /></td>}
                <td><VerdictPill v={s.verdict} size="sm" /></td>
                <td><ScoreBar value={s.conv} size="sm" label="Điểm hội tụ" /></td>
                {!compact && <td className="r num" style={{ color: scoreColor(s.early) }}>{s.early}</td>}
                {!compact && <td><HeatStrip scores={s.analysts} /></td>}
                {!compact && <td className="r num c-muted">{s.volX.toFixed(2)}×</td>}
              </tr>
            );
          })}
          {lockedRest > 0 && (
            <tr>
              <td colSpan={cols} className="!p-3">
                <Locked rows={2} cols={4} benefit={`Còn ${lockedRest} mã ngoài VN30 khớp bộ lọc. Gói Pro mở toàn bộ ${fmtInt(TOTAL_TICKERS)} mã với điểm hội tụ cập nhật realtime.`} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function PlanGrid({ plan, stock }) {
  const tiles = [
    { k: 'Vùng mua', v: `${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}`, sub: `Pivot ${fmtP(stock.pivot)}`, c: 'var(--lime)' },
    { k: 'Dừng lỗ', v: fmtP(plan.stop), sub: fmtPct(plan.stopPct, 1) + ' từ giá', c: 'var(--coral)' },
    { k: 'Mục tiêu 1', v: fmtP(plan.t1), sub: fmtPct(plan.t1Pct, 1), c: 'var(--foreground)' },
    { k: 'Mục tiêu 2', v: fmtP(plan.t2), sub: fmtPct(plan.t2Pct, 1), c: 'var(--foreground)' },
    { k: 'R:R', v: `1:${plan.rr.toFixed(2)}`, sub: 'Lợi nhuận / rủi ro', c: 'var(--mint)' },
    { k: 'Tỷ trọng gợi ý', v: `${plan.size}%`, sub: 'của tổng vốn', c: 'var(--gold)' },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-px" style={{ background: 'var(--line)', border: '1px solid var(--line)' }}>
      {tiles.map((t) => (
        <div key={t.k} className="bg-panel p-3 md:p-4">
          <div className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle">{t.k}</div>
          <div className="num text-[19px] md:text-[22px] mt-1.5 leading-none" style={{ color: t.c }}>{t.v}</div>
          <div className="num text-[11px] c-subtle mt-1.5">{t.sub}</div>
        </div>
      ))}
    </div>
  );
}

function AnalystCard({ idx, stock, locked }) {
  const a = ANALYSTS[idx];
  const v = stock.analysts[idx];
  const txt = analystTextFor(stock, idx);
  return (
    <article className="hm-panel p-4 md:p-5 flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="eyebrow">{String(idx + 1).padStart(2, '0')} / {a.name.toUpperCase()}</div>
          <h3 className="f-head text-[17px] mt-1.5">{a.role}</h3>
        </div>
        <span className="f-head text-[30px] leading-none tracking-[-0.06em]" style={{ color: scoreColor(v) }}>{v}</span>
      </div>
      <div className="mt-3"><ScoreBar value={v} showValue={false} label={a.name} /></div>
      <p className="text-[13px] mt-3 leading-relaxed">{txt.summary}</p>
      <div className="mt-3 flex-1">
        {locked ? (
          <Locked rows={1} cols={2} benefit="Xem 5 luận cứ có số liệu phía sau điểm số của từng nhà phân tích." />
        ) : (
          <ul className="space-y-1.5">
            {txt.points.map((p, i) => (
              <li key={i} className="flex gap-2 text-[12.5px] c-muted">
                <span className="f-mono text-[10px] c-subtle pt-[3px]">{String(i + 1).padStart(2, '0')}</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

function TierSwitch({ compact }) {
  const { tier, setTier } = useApp();
  return (
    <div className="flex items-center gap-2">
      {!compact && <span className="f-mono text-[9.5px] tracking-[0.14em] c-subtle hidden 2xl:inline whitespace-nowrap">DEMO GÓI</span>}
      <Segmented size={compact ? 'sm' : 'md'} label="Chuyển gói (demo)" value={tier} onChange={setTier} options={[{ v: 'free', l: 'FREE' }, { v: 'pro', l: 'PRO' }, { v: 'max', l: 'MAX' }]} />
    </div>
  );
}

/* ==========================================================================
   6. SHELL
   ========================================================================== */
/* Official Horsemoon mark (from horsemoon/src/components/Wordmark.tsx & public/favicon.svg) */
const HM_HORSE_PATH =
  'M8.25 51.9Q7.59 46.61 8.29 40.8L5.3 42.26C5 38.8 9.475 34.09 10.22 31.7L6.32 32.79C6.62 29.39 12.58 25.47 13.82 23.3L9.78 23.52C10.3 20.3 17.225 18.22 19.04 16.5Q21.3 14.37 24 13L25.5 12Q26 6 28.5 3.6Q31.6 6.5 31.5 11.5C37 14.2 45 22.5 50 29C54 32 54 39 48.5 41.5C46.8 42.3 44.8 42.6 43 42C41 41.4 38.8 39.2 36.6 38.9C34.2 38.6 29.6 43.6 28.6 39.3C27.6 46.5 33 55 41.58 61.48A31 31 0 0 1 8.25 51.9Z';
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="31" fill="#d4f45a"/><path d="${HM_HORSE_PATH}" fill="#07110d"/><circle cx="34.6" cy="20.4" r="2" fill="#d4f45a"/></svg>`;

function HorseMoonMark({ size = 24, glow }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false" className="shrink-0" style={glow ? { filter: 'drop-shadow(0 0 10px rgba(var(--lime-rgb),.35))' } : undefined}>
      <circle cx="32" cy="32" r="31" fill={BRAND.lime} />
      <path d={HM_HORSE_PATH} fill={BRAND.ink} />
      <circle cx="34.6" cy="20.4" r="2" fill={BRAND.lime} />
    </svg>
  );
}

/** Wordmark: mark + "horse" + lime "moon" (Space Grotesk 600, −0.06em). */
function Logo({ small, markOnly }) {
  const fs = small ? 18 : 22;
  return (
    <span className="inline-flex items-center gap-2.5" aria-label="Horsemoon">
      <HorseMoonMark size={Math.round(fs * 1.45)} glow />
      {!markOnly && (
        <span aria-hidden className="f-head whitespace-nowrap leading-none" style={{ fontSize: fs, fontWeight: 600, letterSpacing: '-0.06em' }}>
          horse<span className="c-lime">moon</span>
        </span>
      )}
    </span>
  );
}

/** Sets the document favicon + theme colour from the inline brand mark (works inside a single-file artifact). */
function useBrandHead() {
  useEffect(() => {
    let link = document.querySelector("link[rel~='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.type = 'image/svg+xml';
    link.href = 'data:image/svg+xml,' + encodeURIComponent(FAVICON_SVG);
    let meta = document.querySelector("meta[name='theme-color']");
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = T.background;
  }, []);
}

function NavList({ onNavigate }) {
  const { page, go } = useApp();
  const activeId = page === 'stock' ? 'desk' : page;
  const [openG, setOpenG] = useState(() => NAV.flatMap((g) => g.items).filter((i) => i.children?.some((c) => c.id === activeId)).map((i) => i.id));
  useEffect(() => {
    const parent = NAV.flatMap((g) => g.items).find((i) => i.children?.some((c) => c.id === activeId));
    if (parent) setOpenG((x) => (x.includes(parent.id) ? x : [...x, parent.id]));
  }, [activeId]);
  const row = (it, active, sub) => {
    const Icon = it.icon;
    return (
      <button
        onClick={() => {
          go(it.id);
          onNavigate?.();
        }}
        aria-current={active ? 'page' : undefined}
        className={cx('w-full flex items-center gap-3 text-[13px] transition-colors', sub ? 'h-8 pl-[38px] pr-3 text-[12.5px]' : 'h-9 px-3', active ? 'c-lime' : 'c-muted hv-fg hv-wash')}
        style={active ? { background: 'var(--sidebar-accent)', boxShadow: 'inset 2px 0 0 var(--lime)' } : undefined}
      >
        {sub ? <Icon size={13} strokeWidth={1.6} aria-hidden /> : <Icon size={15} strokeWidth={1.6} aria-hidden />}
        {it.label}
      </button>
    );
  };
  return (
    <nav aria-label="Điều hướng chính" className="space-y-5">
      {NAV.map((g) => (
        <div key={g.group}>
          <div className="f-mono text-[9.5px] tracking-[0.17em] c-subtle px-3 mb-1.5">{g.group}</div>
          <ul>
            {g.items.map((it) => {
              if (!it.children) return <li key={it.id}>{row(it, activeId === it.id)}</li>;
              const open = openG.includes(it.id);
              const inside = it.children.some((c) => c.id === activeId);
              const Icon = it.icon;
              return (
                <li key={it.id}>
                  <button
                    onClick={() => setOpenG((x) => (open ? x.filter((y) => y !== it.id) : [...x, it.id]))}
                    aria-expanded={open}
                    aria-controls={`nav-${it.id}`}
                    className={cx('w-full flex items-center gap-3 px-3 h-9 text-[13px] transition-colors', inside ? 'c-fg' : 'c-muted hv-fg hv-wash')}
                  >
                    <Icon size={15} strokeWidth={1.6} aria-hidden />
                    <span className="flex-1 text-left">{it.label}</span>
                    <ChevronDown size={13} className="c-subtle transition-transform" style={{ transform: open ? 'rotate(180deg)' : undefined }} aria-hidden />
                  </button>
                  {open && (
                    <ul id={`nav-${it.id}`} className="relative">
                      <span aria-hidden className="absolute left-[19px] top-1 bottom-1 w-px" style={{ background: 'var(--line)' }} />
                      {it.children.map((c) => <li key={c.id}>{row(c, activeId === c.id, true)}</li>)}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function PlanCard() {
  const { tier, setTier } = useApp();
  const t = TIERS[tier];
  return (
    <div className="bd p-3" style={{ background: tier === 'free' ? 'transparent' : 'var(--sidebar-accent)' }}>
      <div className="flex items-center justify-between">
        <span className="f-mono text-[10px] tracking-[0.15em] c-lime-soft" style={{ color: 'var(--lime-soft)' }}>GÓI {t.name.toUpperCase()}</span>
        <span className="f-mono text-[10px] c-subtle">{t.quote}</span>
      </div>
      <p className="text-[12px] c-muted mt-1.5 leading-snug">
        {tier === 'free' ? 'Mở kế hoạch giao dịch và toàn bộ 1.612 mã.' : tier === 'pro' ? 'Radar mỗi 15 phút · 30 cảnh báo.' : 'Radar 60 giây · RRG 12 tuần · backtest.'}
      </p>
      {tier !== 'max' && (
        <button className="btn btn-s btn-sm w-full mt-2.5" onClick={() => setTier(tier === 'free' ? 'pro' : 'max')}>
          Nâng cấp {tier === 'free' ? 'Pro' : 'Max'} <ArrowRight size={12} />
        </button>
      )}
    </div>
  );
}

function Sidebar() {
  const { go, page } = useApp();
  return (
    <aside className="hidden md:flex fixed inset-y-0 left-0 w-[232px] bg-side bd-r flex-col z-30">
      <div className="h-14 flex items-center px-4 bd-b">
        <button onClick={() => go('overview')} aria-label="Horsemoon — về Tổng quan">
          <Logo />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto scroll-thin py-5 px-2">
        <NavList />
      </div>
      <div className="p-3 bd-t space-y-3">
        <button onClick={() => go('settings')} aria-current={page === 'settings' ? 'page' : undefined} className={cx('w-full flex items-center gap-3 px-3 h-9 text-[13px] transition-colors', page === 'settings' ? 'c-lime' : 'c-muted hv-fg')}>
          <Settings size={15} strokeWidth={1.6} aria-hidden /> Cài đặt
        </button>
        <PlanCard />
      </div>
    </aside>
  );
}

/** Light / dark switch. Dark is the original Horsemoon look. */
function ThemeToggle({ className = '' }) {
  const { theme, toggleTheme } = useApp();
  const light = theme === 'light';
  return (
    <button onClick={toggleTheme} className={cx('btn btn-g btn-sm !px-2', className)} aria-label={light ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'} title={light ? 'Giao diện tối' : 'Giao diện sáng'}>
      {light ? <Moon size={16} strokeWidth={1.6} /> : <Sun size={16} strokeWidth={1.6} />}
    </button>
  );
}

/** Page scroll progress (0–1), rAF-throttled. */
function useScrollProgress() {
  const [st, setSt] = useState({ p: 0, y: 0 });
  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      const el = document.documentElement;
      const max = el.scrollHeight - window.innerHeight;
      setSt({ p: max > 0 ? clamp(window.scrollY / max, 0, 1) : 0, y: window.scrollY });
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, []);
  return st;
}

/** Hairline lime progress bar pinned to the bottom edge of a sticky header. */
function ScrollProgress({ value }) {
  const pct = Math.round(value * 100);
  return (
    <div aria-hidden className="absolute left-0 right-0 -bottom-px h-[2px] pointer-events-none" style={{ opacity: value > 0.002 ? 1 : 0, transition: 'opacity .2s' }}>
      <div className="absolute inset-y-0 left-0 w-full origin-left bg-lime" style={{ transform: `scaleX(${value})`, boxShadow: '0 0 8px rgba(var(--lime-rgb),.55)' }} />
      <div className="absolute top-1/2 -translate-y-1/2 w-[6px] h-[6px] bg-lime" style={{ left: `calc(${pct}% - 3px)`, boxShadow: '0 0 10px 1px rgba(var(--lime-rgb),.7)', opacity: value < 0.995 ? 1 : 0 }} />
    </div>
  );
}

function Topbar() {
  const app = useApp();
  const { page, param, go, openPalette, setFresh, fresh, newsError, setNewsError } = app;
  const [bell, setBell] = useState(false);
  const [menu, setMenu] = useState(false);
  const bellRef = useRef(null);
  const menuRef = useRef(null);
  const closeBell = useCallback(() => setBell(false), []);
  const closeMenu = useCallback(() => setMenu(false), []);
  useDismiss(bellRef, bell, closeBell);
  useDismiss(menuRef, menu, closeMenu);
  const { p: scrollP } = useScrollProgress();
  const cur = page === 'stock' ? { label: param, path: `/dashboard/co-phieu/${param}` } : NAV_FLAT.find((n) => n.id === page);
  const section = page === 'stock' ? 'Bàn phân tích' : NAV.find((g) => g.items.some((i) => i.id === page || i.children?.some((c) => c.id === page)))?.group;
  return (
    <header className="sticky top-0 z-20 bd-b" style={{ background: `rgba(${T.sideRGB},.88)`, backdropFilter: 'blur(10px)' }}>
      <div className="h-14 flex items-center gap-3 px-4 md:px-6">
        <div className="md:hidden"><Logo small /></div>
        <div className="hidden md:block min-w-0">
          <div className="f-mono text-[9.5px] tracking-[0.15em] c-subtle uppercase truncate">
            {section ? (
              <>
                {page === 'stock' ? (
                  <button className="hv-lime" onClick={() => go('desk')}>Bàn phân tích</button>
                ) : (
                  section
                )}
                <span className="mx-1.5">/</span>
              </>
            ) : null}
            <span className="c-muted">{cur?.path}</span>
          </div>
          <div className="text-[13.5px] truncate">{cur?.parent && <span className="c-muted">{cur.parent} · </span>}{cur?.label}</div>
        </div>
        <button onClick={openPalette} className="ml-auto md:ml-6 lg:ml-10 flex items-center gap-2 h-9 md:w-[280px] lg:w-[340px] px-2.5 md:px-3 bd hv-border transition-colors bg-ink" aria-label="Tìm mã hoặc trang (Ctrl K)">
          <Search size={14} className="c-subtle" aria-hidden />
          <span className="hidden md:inline text-[13px] c-subtle">Tìm mã, tên doanh nghiệp…</span>
          <span className="hidden md:inline ml-auto f-mono text-[10px] c-subtle bd px-1.5 py-[1px]">⌘K</span>
        </button>
        <div className="hidden lg:flex flex-col items-end leading-tight ml-auto gap-0.5">
          <Freshness />
          <SessionState />
        </div>
        <div className="hidden sm:block"><TierSwitch /></div>
        <ThemeToggle />
        <div ref={bellRef} className="relative">
          <button onClick={() => setBell((b) => !b)} className="btn btn-g btn-sm !px-2 relative" aria-label={`Thông báo, ${NOTIFS.length} mới`} aria-expanded={bell}>
            <Bell size={16} strokeWidth={1.6} />
            <span className="absolute -top-0.5 -right-0.5 num text-[9px] bg-limefill c-ink px-[4px] leading-[13px]">{NOTIFS.length}</span>
          </button>
          {bell && (
            <div className="absolute right-0 mt-2 w-[320px] bg-pop bd z-40 view-in" role="menu">
              <div className="flex items-center justify-between px-4 py-3 bd-b">
                <span className="eyebrow">Tín hiệu hôm nay</span>
                <button className="f-mono text-[10px] c-muted hv-lime" onClick={() => { go('alerts'); setBell(false); }}>Quản lý cảnh báo</button>
              </div>
              {NOTIFS.map((n, i) => (
                <div key={i} className="px-4 py-3 bd-b last:border-0 flex gap-3 row-h">
                  <span className="w-[3px] self-stretch" style={{ background: `var(--${n.tone})` }} aria-hidden />
                  <div className="min-w-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[13px]">{n.title}</span>
                      <span className="num text-[10px] c-subtle">{n.t}</span>
                    </div>
                    <p className="text-[12px] c-muted mt-0.5">{n.body}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div ref={menuRef} className="relative">
          <button onClick={() => setMenu((m) => !m)} className="flex items-center gap-2 h-9 pl-1 pr-1.5 hv-wash" aria-label="Tài khoản" aria-expanded={menu}>
            <span className="w-7 h-7 bg-acc bd flex items-center justify-center f-mono text-[11px] c-lime">MT</span>
            <ChevronDown size={12} className="c-subtle hidden sm:block" aria-hidden />
          </button>
          {menu && (
            <div className="absolute right-0 mt-2 w-[280px] bg-pop bd z-40 view-in" role="menu">
              <div className="px-4 py-3 bd-b">
                <div className="text-[13.5px]">Minh Trần</div>
                <div className="f-mono text-[10.5px] c-subtle">minh@horsemoon.vn · Gói {TIERS[app.tier].name}</div>
              </div>
              <div className="sm:hidden px-4 py-3 bd-b"><TierSwitch compact /></div>
              <div className="px-4 py-3 bd-b flex items-center justify-between gap-3">
                <span className="f-mono text-[9.5px] tracking-[0.15em] c-subtle">GIAO DIỆN</span>
                <Segmented size="sm" label="Giao diện" value={app.theme} onChange={app.setTheme} options={[{ v: 'dark', l: 'Tối' }, { v: 'light', l: 'Sáng' }]} />
              </div>
              <button role="menuitem" className="w-full text-left px-4 h-10 flex items-center gap-3 text-[13px] hv-limebg hv-lime" onClick={() => { go('design'); setMenu(false); }}>
                <Palette size={14} /> Design System
              </button>
              <button role="menuitem" className="w-full text-left px-4 h-10 flex items-center gap-3 text-[13px] hv-limebg hv-lime" onClick={() => { go('landing'); setMenu(false); }}>
                <Compass size={14} /> Trang giới thiệu
              </button>
              <button role="menuitem" className="w-full text-left px-4 h-10 flex items-center gap-3 text-[13px] hv-limebg hv-lime" onClick={() => { go('settings'); setMenu(false); }}>
                <Settings size={14} /> Cài đặt
              </button>
              <div className="px-4 pt-3 pb-2 bd-t">
                <div className="f-mono text-[9.5px] tracking-[0.15em] c-subtle mb-2">MÔ PHỎNG NGUỒN DỮ LIỆU</div>
                <div className="grid grid-cols-2 gap-1">
                  {['realtime', 'delayed', 'closed', 'down'].map((f) => (
                    <button key={f} onClick={() => setFresh(f)} aria-pressed={fresh === f} className={cx('text-left px-2 py-1.5 bd text-[11px]', fresh === f && 'bg-acc')}>
                      <Freshness state={f} small />
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 mt-3 text-[12px] c-muted cursor-pointer">
                  <input type="checkbox" checked={newsError} onChange={(e) => setNewsError(e.target.checked)} /> Mô phỏng lỗi khối tin tức
                </label>
              </div>
              <button role="menuitem" className="w-full text-left px-4 h-10 flex items-center gap-3 text-[13px] c-muted bd-t hv-coral">
                <LogOut size={14} /> Đăng xuất
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="lg:hidden flex items-center justify-between gap-3 px-4 h-8 bd-t">
        <Freshness small />
        <SessionState />
      </div>
      <ScrollProgress value={scrollP} />
    </header>
  );
}

function CommandPalette({ open, onClose }) {
  const { go } = useApp();
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const inputRef = useRef(null);
  useEffect(() => {
    if (open) {
      setQ('');
      setI(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);
  const results = useMemo(() => {
    const n = norm(q.trim());
    const pages = NAV_FLAT.filter((p) => !n || norm(p.label).includes(n) || p.path.includes(n)).map((p) => ({ type: 'page', id: p.id, label: p.label, sub: p.path, icon: p.icon }));
    const stocks = STOCKS.filter((s) => !n || norm(s.t).startsWith(n) || norm(s.name).includes(n) || norm(SECTOR_MAP[s.sector].name).includes(n))
      .sort((a, b) => (norm(a.t).startsWith(n) ? 0 : 1) - (norm(b.t).startsWith(n) ? 0 : 1) || b.conv - a.conv)
      .slice(0, n ? 8 : 5)
      .map((s) => ({ type: 'stock', id: s.t, label: s.t, sub: s.name, s }));
    return n ? [...stocks, ...pages.slice(0, 5)] : [...pages.slice(0, 6), ...stocks];
  }, [q]);
  useEffect(() => setI(0), [q]);
  if (!open) return null;
  const pick = (r) => {
    if (!r) return;
    r.type === 'page' ? go(r.id) : go('stock', r.id);
    onClose();
  };
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center pt-[10vh] px-3" style={{ background: 'rgba(3,8,6,.7)', backdropFilter: 'blur(3px)' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Bảng lệnh" className="w-full max-w-[600px] bg-pop bd view-in">
        <div className="flex items-center gap-3 px-4 h-14 bd-b">
          <Search size={16} className="c-subtle" aria-hidden />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(results.length - 1, x + 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
              if (e.key === 'Enter') pick(results[i]);
              if (e.key === 'Escape') onClose();
            }}
            placeholder="Gõ mã (SSI), tên không dấu (hoa phat) hoặc trang…"
            className="flex-1 bg-transparent text-[15px] outline-none ph-subtle"
            aria-label="Tìm kiếm"
            aria-controls="cmd-list"
            aria-activedescendant={results[i] ? `cmd-${results[i].type}-${results[i].id}` : undefined}
          />
          <span className="f-mono text-[10px] c-subtle bd px-1.5">ESC</span>
        </div>
        <ul id="cmd-list" role="listbox" className="max-h-[52vh] overflow-y-auto scroll-thin py-2">
          {results.length === 0 && <li className="px-4 py-8 text-center c-muted text-[13px]">Không tìm thấy “{q}”. Thử mã 3 ký tự hoặc tên không dấu.</li>}
          {results.map((r, k) => {
            const Icon = r.icon;
            const first = k === 0 || results[k - 1].type !== r.type;
            return (
              <React.Fragment key={r.type + r.id}>
                {first && <li className="f-mono text-[9.5px] tracking-[0.15em] c-subtle px-4 pt-2 pb-1">{r.type === 'page' ? 'TRANG' : 'CỔ PHIẾU'}</li>}
                <li
                  id={`cmd-${r.type}-${r.id}`}
                  role="option"
                  aria-selected={k === i}
                  onMouseEnter={() => setI(k)}
                  onClick={() => pick(r)}
                  className={cx('mx-2 px-3 h-11 flex items-center gap-3 cursor-pointer', k === i && 'bg-acc')}
                  style={k === i ? { boxShadow: 'inset 2px 0 0 var(--lime)' } : undefined}
                >
                  {r.type === 'page' ? <Icon size={15} className="c-subtle" aria-hidden /> : <span className="f-mono text-[13px] w-10 c-lime">{r.label}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="text-[13px] block truncate">{r.type === 'page' ? r.label : r.sub}</span>
                    <span className="f-mono text-[10px] c-subtle block truncate">{r.type === 'page' ? r.sub : `${r.s.ex} · ${SECTOR_MAP[r.s.sector].name}`}</span>
                  </span>
                  {r.type === 'stock' && <VerdictPill v={r.s.verdict} size="sm" />}
                  {k === i && <CornerDownLeft size={13} className="c-subtle" aria-hidden />}
                </li>
              </React.Fragment>
            );
          })}
        </ul>
        <div className="px-4 h-9 bd-t flex items-center gap-4 f-mono text-[10px] c-subtle">
          <span>↑↓ di chuyển</span>
          <span>↵ mở</span>
          <span className="ml-auto">Tìm không dấu: “duc giang” → DGC</span>
        </div>
      </div>
    </div>
  );
}

function MobileTabBar({ onMore }) {
  const { page, go } = useApp();
  const items = [
    { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard },
    { id: 'sectors', label: 'Sóng ngành', icon: Waves },
    { id: 'radar', label: 'Radar', icon: Radar },
    { id: 'watchlist', label: 'Watchlist', icon: Star },
  ];
  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-side bd-t grid grid-cols-5 h-[60px]" aria-label="Điều hướng nhanh" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
      {items.map((it) => {
        const active = page === it.id;
        const Icon = it.icon;
        return (
          <button key={it.id} onClick={() => go(it.id)} aria-current={active ? 'page' : undefined} className={cx('flex flex-col items-center justify-center gap-1', active ? 'c-lime' : 'c-muted')} style={active ? { boxShadow: 'inset 0 2px 0 var(--lime)' } : undefined}>
            <Icon size={18} strokeWidth={1.6} aria-hidden />
            <span className="text-[10px]">{it.label}</span>
          </button>
        );
      })}
      <button onClick={onMore} className="flex flex-col items-center justify-center gap-1 c-muted" aria-label="Thêm trang">
        <Menu size={18} strokeWidth={1.6} aria-hidden />
        <span className="text-[10px]">Thêm</span>
      </button>
    </nav>
  );
}

function Drawer({ open, onClose }) {
  useEffect(() => {
    if (!open) return;
    const k = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="md:hidden fixed inset-0 z-[70]" style={{ background: 'rgba(3,8,6,.7)' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Menu" className="absolute right-0 inset-y-0 w-[86%] max-w-[320px] bg-side bd-l flex flex-col view-in">
        <div className="h-14 flex items-center justify-between px-4 bd-b">
          <Logo small />
          <button className="btn btn-g btn-sm" onClick={onClose} aria-label="Đóng menu"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto py-4 px-2"><NavList onNavigate={onClose} /></div>
        <div className="p-3 bd-t space-y-3">
          <TierSwitch compact />
          <PlanCard />
        </div>
      </div>
    </div>
  );
}

function Footer() {
  const { clock } = useApp();
  return (
    <footer className="mt-10 bd-t pt-4 pb-2 flex flex-col sm:flex-row gap-2 sm:items-center justify-between f-mono text-[10.5px] c-subtle">
      <span>Không phải khuyến nghị đầu tư. Horsemoon là công cụ phân tích — không đặt lệnh, không giữ tiền của bạn.</span>
      <span className="num">Dữ liệu cập nhật lúc {clock}</span>
    </footer>
  );
}

function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Đang tải trang">
      <Skeleton h={10} w={160} />
      <Skeleton h={44} w="min(560px,90%)" className="mt-4" />
      <Skeleton h={12} w="min(640px,95%)" className="mt-4" />
      <div className="grid grid-cols-12 gap-3 mt-8">
        {[3, 3, 3, 3, 5, 7, 7, 5].map((c, i) => (
          <div key={i} className="hm-panel p-5 col-span-12 sm:col-span-6" style={{ gridColumn: `span ${c} / span ${c}` }}>
            <SkeletonBlock lines={i < 4 ? 3 : 5} />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ==========================================================================
   7. PAGES
   ========================================================================== */

/* ---- 7.1 OVERVIEW ---- */
function IndexCard({ ix }) {
  const { tick } = useApp();
  const jitter = useMemo(() => (tick ? Math.sin(tick + ix.seed) * 0.6 : 0), [tick, ix.seed]);
  const val = +(ix.value + jitter * (ix.value / 1300)).toFixed(2);
  const chg = ix.chg + (jitter / ix.value) * 100 * (ix.value / 1300);
  return (
    <div className="hm-panel p-4 min-w-0">
      <div className="flex items-center justify-between">
        <span className="f-mono text-[11px] tracking-[0.12em] c-muted">{ix.id}</span>
        <Pct v={chg} className="text-[11.5px]" />
      </div>
      <div className="flex items-end justify-between gap-2 mt-2">
        <Flash value={val} className="num text-[22px] md:text-[26px] leading-none tracking-[-0.03em] px-0.5">{fmtIdx(val)}</Flash>
        <div className="hidden sm:block"><Spark data={INDEX_SPARKS[ix.id]} color={ix.chg >= 0 ? T.lime : T.coral} w={84} h={30} /></div>
      </div>
      <div className="flex justify-between mt-3 f-mono text-[10.5px] c-subtle">
        <span className="num" style={{ color: toneColor(ix.pts) }}>{(ix.pts > 0 ? '+' : MINUS) + Math.abs(ix.pts).toFixed(2)} điểm</span>
        <span>GTGD {ix.traded}</span>
      </div>
    </div>
  );
}

function RegimePanel({ className }) {
  const r = REGIME;
  return (
    <Panel glow className={className} eyebrow="01 / CHẾ ĐỘ THỊ TRƯỜNG" title="Thị trường đang cho phép tấn công" right={<Freshness small />}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="f-head text-[34px] md:text-[40px] leading-none tracking-[-0.06em]" style={{ color: REGIMES[r.state] }}>{r.state}</div>
          <div className="f-mono text-[11px] c-subtle mt-2">{r.since} · 4 trạng thái: Uptrend xác nhận → chịu áp lực → Điều chỉnh → Downtrend</div>
        </div>
      </div>
      <div className="mt-6">
        <div className="flex items-baseline justify-between">
          <span className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle">Tỷ trọng cổ phiếu khuyến nghị</span>
          <span className="num text-[22px] c-lime">{r.exposure}%</span>
        </div>
        <div className="relative h-3 mt-2 bg-panel2 bd" role="meter" aria-valuenow={r.exposure} aria-valuemin={0} aria-valuemax={100} aria-label="Tỷ trọng cổ phiếu khuyến nghị">
          <div className="absolute inset-y-0 left-0 bg-lime" style={{ width: `${r.exposure}%` }} />
          {[25, 50, 75].map((t) => (
            <span key={t} className="absolute inset-y-0 w-px" style={{ left: `${t}%`, background: `rgba(${T.bgRGB},.6)` }} />
          ))}
        </div>
        <div className="flex justify-between num text-[10px] c-subtle mt-1">
          <span>0%</span><span>Phòng thủ</span><span>Cân bằng</span><span>Tấn công</span><span>100%</span>
        </div>
      </div>
      <ul className="mt-6 space-y-3">
        {r.reasons.map((x) => (
          <li key={x.k} className="grid grid-cols-[112px_1fr] gap-3 text-[13px]">
            <span>
              <span className="f-mono text-[10px] uppercase tracking-[0.1em] c-subtle block">{x.k}</span>
              <span className="num text-[16px] c-fg">{x.v}</span>
            </span>
            <span className="c-muted leading-relaxed">{x.text}</span>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex items-center justify-between gap-3 flex-wrap">
        <Disclaimer />
        <button className="btn btn-s btn-sm">Xem kế hoạch phân bổ vốn <ArrowRight size={12} /></button>
      </div>
    </Panel>
  );
}

function SectorHeatmap() {
  const { go } = useApp();
  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-[6px]" role="list">
      {SECTORS.map((s) => {
        const c = scoreColor(s.score);
        const intensity = 10 + Math.abs(s.score - 55) * 0.42;
        return (
          <button
            key={s.id}
            role="listitem"
            onClick={() => go('sectors', s.id)}
            aria-label={`${s.name}: điểm ${s.score}, ${PHASES[s.phase].label}, thay đổi tuần ${fmtSigned(s.delta)}`}
            className="text-left p-3 min-h-[96px] flex flex-col justify-between transition-[filter] hover:brightness-125"
            style={{ background: `color-mix(in srgb, ${c} ${intensity}%, var(--panel-2))`, border: `1px solid ${mix(c, 30)}` }}
          >
            <span className="text-[12px] leading-tight">{s.name}</span>
            <span className="flex items-end justify-between gap-2 mt-2">
              <span className="f-head text-[26px] leading-none tracking-[-0.05em]" style={{ color: c }}>{s.score}</span>
              <span className="text-right">
                <span className="f-mono text-[9.5px] block" style={{ color: PHASES[s.phase].color }}>{PHASES[s.phase].label}</span>
                <span className="num text-[10px] block" style={{ color: toneColor(s.delta) }}>{fmtSigned(s.delta)} tuần</span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Opportunities({ className = 'col-span-12 lg:col-span-5' }) {
  const { go, tier, live } = useApp();
  const list = ['SSI', 'DCM', 'HPG', 'SZC', 'VCI'].map((t) => STOCK_MAP[t]);
  const [sel, setSel] = useState('SSI');
  const s = STOCK_MAP[sel];
  const plan = planFor(s);
  const lv = live[s.t];
  const locked = tier === 'free';
  return (
    <Panel className={className} eyebrow="05 / CƠ HỘI CÓ KẾ HOẠCH" title="5 mã đủ điều kiện hôm nay" right={<button className="btn btn-g btn-sm" onClick={() => go('desk')}>Tất cả <ArrowRight size={12} /></button>}>
      <div role="tablist" aria-label="Cơ hội" className="grid grid-cols-5 bd">
        {list.map((x, i) => (
          <button key={x.t} role="tab" aria-selected={sel === x.t} onClick={() => setSel(x.t)} className={cx('h-12 flex flex-col items-center justify-center transition-colors', i && 'bd-l', sel === x.t ? 'bg-acc c-lime' : 'c-muted hv-fg')} style={sel === x.t ? { boxShadow: 'inset 0 -2px 0 var(--lime)' } : undefined}>
            <span className="f-mono text-[12.5px]">{x.t}</span>
            <span className="num text-[10px]" style={{ color: toneColor(live[x.t].c) }}>{fmtPct(live[x.t].c)}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] truncate">{s.name}</div>
            <div className="flex flex-wrap gap-1.5 mt-2">
              <VerdictPill v={s.verdict} />
              <StagePill s={s.stage} />
            </div>
          </div>
          <div className="text-right">
            <Flash value={lv.p} className="num text-[24px] leading-none">{fmtP(lv.p)}</Flash>
            <div className="mt-1"><Pct v={lv.c} className="text-[12px]" /></div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-px mt-4 bd" style={{ background: 'var(--line)' }}>
          <div className="bg-panel p-3">
            <div className="f-mono text-[10px] uppercase tracking-[0.1em] c-subtle">Điểm hội tụ</div>
            <div className="mt-2"><ScoreBar value={s.conv} label="Điểm hội tụ" /></div>
          </div>
          <div className="bg-panel p-3">
            <div className="f-mono text-[10px] uppercase tracking-[0.1em] c-subtle">Early · KL</div>
            <div className="num text-[15px] mt-1.5"><span style={{ color: scoreColor(s.early) }}>{s.early}</span> <span className="c-subtle text-[12px]">· {s.volX.toFixed(2)}×</span></div>
          </div>
          <div className="bg-panel p-3">
            <div className="f-mono text-[10px] uppercase tracking-[0.1em] c-subtle">Vùng mua</div>
            <div className="num text-[15px] mt-1.5 c-lime">{locked ? <Locked variant="inline" /> : `${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}`}</div>
          </div>
          <div className="bg-panel p-3">
            <div className="f-mono text-[10px] uppercase tracking-[0.1em] c-subtle">Dừng lỗ · R:R</div>
            <div className="num text-[15px] mt-1.5 c-coral">{locked ? <Locked variant="inline" /> : <>{fmtP(plan.stop)} <span className="c-mint text-[12px]">· 1:{plan.rr.toFixed(2)}</span></>}</div>
          </div>
        </div>
        <div className="flex items-center justify-between mt-4 gap-2">
          <Disclaimer />
          <button className="btn btn-s btn-sm" onClick={() => go('stock', s.t)}>Mở bàn phân tích {s.t} <ArrowUpRight size={12} /></button>
        </div>
      </div>
    </Panel>
  );
}

function NewsList({ items }) {
  return (
    <ul className="-my-3">
      {items.map((n, i) => (
        <li key={i} className="py-3 bd-b last:border-0 grid grid-cols-[44px_1fr] gap-3">
          <span className="num text-[11px] c-subtle pt-0.5">{n.time}</span>
          <div className="min-w-0">
            <p className="text-[13.5px] leading-snug">{n.title}</p>
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              <Pill size="sm" color={SENT[n.sent].color}>{SENT[n.sent].sign} {SENT[n.sent].label}</Pill>
              <Pill size="sm" color={n.impact === 'Cao' ? 'var(--gold)' : 'var(--muted-foreground)'}>Tác động {n.impact.toLowerCase()}</Pill>
              <span className="f-mono text-[10px] c-subtle">{n.src}</span>
              <span className="f-mono text-[10.5px] c-sky">{n.tickers.join(' · ')}</span>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function NewsPanel({ className, items = NEWS, eyebrow = '08 / TIN TÁC ĐỘNG CAO', title = 'Tin có thể đổi luận điểm' }) {
  const { newsError, setNewsError } = useApp();
  const [loading, setLoading] = useState(false);
  const retry = () => {
    setLoading(true);
    setTimeout(() => {
      setLoading(false);
      setNewsError(false);
    }, 900);
  };
  return (
    <Panel className={className} eyebrow={eyebrow} title={title} right={newsError ? <Freshness state="down" small /> : <Freshness small />}>
      {loading ? <SkeletonBlock lines={6} /> : newsError ? <ErrorState onRetry={retry} lines={5} /> : <NewsList items={items} />}
    </Panel>
  );
}

/* Top movers: gainers need a volume surge (≥ 1.3× TB20), losers rank by % drop. */
const SURGE_VOLX = 1.3;
const TOP_GAINERS = STOCKS.filter((s) => s.chg > 0 && s.volX >= SURGE_VOLX).sort((a, b) => b.chg - a.chg).slice(0, 10);
const TOP_LOSERS = STOCKS.filter((s) => s.chg < 0).sort((a, b) => a.chg - b.chg).slice(0, 10);

function MoversPanel({ kind, className }) {
  const { go, live } = useApp();
  const up = kind === 'up';
  const rows = up ? TOP_GAINERS : TOP_LOSERS;
  const tone = up ? 'var(--lime)' : 'var(--coral)';
  return (
    <Panel
      className={className}
      eyebrow={up ? 'TOP 10 / TĂNG ĐỘT BIẾN' : 'TOP 10 / GIẢM MẠNH'}
      title={up ? 'Tăng mạnh, khối lượng bùng nổ' : 'Đang bị bán mạnh nhất'}
      right={<Freshness small />}
      noPad
    >
      <div className="overflow-x-auto scroll-thin">
        <table className="tbl">
          <thead>
            <tr>
              <th className="w-8">#</th>
              <th>Mã</th>
              <th className="r">Giá</th>
              <th className="r">+/−</th>
              <th className="min-w-[132px]">KL / TB 20 phiên</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s, i) => {
              const lv = live[s.t] || { p: s.price, c: s.chg };
              return (
                <tr key={s.t} className="row-h cursor-pointer" onClick={() => go('stock', s.t)}>
                  <td className="num text-[12px] c-subtle">{String(i + 1).padStart(2, '0')}</td>
                  <td>
                    <button className="text-left" onClick={(e) => { e.stopPropagation(); go('stock', s.t); }} aria-label={`Mở bàn phân tích ${s.t}`}>
                      <span className="f-mono text-[13px] c-fg hv-lime">{s.t}</span>
                      <span className="block text-[11px] c-subtle">{s.ex} · {SECTOR_MAP[s.sector]?.short ?? s.sector}</span>
                    </button>
                  </td>
                  <td className="r"><Flash value={lv.p} className="num">{fmtP(lv.p)}</Flash></td>
                  <td className="r"><Pct v={lv.c} /></td>
                  <td>
                    <span className="flex items-center gap-2">
                      <span className="relative h-1.5 flex-1 min-w-[56px] bg-panel2" aria-hidden>
                        <span className="absolute inset-y-0 left-0" style={{ width: `${Math.min(100, (s.volX / 2.5) * 100)}%`, background: tone }} />
                      </span>
                      <span className="num text-[12px] w-11 text-right" style={{ color: up && s.volX >= 1.5 ? tone : undefined }}>{s.volX.toFixed(2)}×</span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="f-mono bd-t px-4 md:px-5 py-3 text-[10px] c-subtle">
        {up ? 'Đột biến: tăng giá và khối lượng ≥ 1,3× trung bình 20 phiên. Thanh khoản ≥ 1 tỷ ₫.' : 'Xếp theo % giảm trong phiên. Thanh khoản ≥ 1 tỷ ₫.'}
      </p>
    </Panel>
  );
}

function Overview() {
  const [flowKey, setFlowKey] = useState('foreign');
  const total = BREADTH.adv + BREADTH.dec + BREADTH.unch;
  return (
    <>
      <PageTitle
        eyebrow="Thứ Sáu, 07 tháng 11 · Phiên chiều"
        title="Chào Minh, bắt nhịp nhé."
        desc="VNINDEX tăng phiên thứ ba với thanh khoản trên trung bình; dòng tiền dồn vào Chứng khoán và Thép, còn Bất động sản tiếp tục bị bán ròng — thị trường đủ khỏe để giải ngân có chọn lọc."
      />
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-12 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {INDICES.map((ix) => (
            <IndexCard key={ix.id} ix={ix} />
          ))}
        </div>
        <RegimePanel className="col-span-12 lg:col-span-5" />
        <Panel className="col-span-12 lg:col-span-7" eyebrow="02 / VNINDEX 6 THÁNG" title="Nhịp điều chỉnh đã kết thúc vào 21/10" right={<Freshness small />}>
          <IndexChart data={VNI} marker={FTD_IDX} height={290} />
          <p className="text-[12.5px] c-muted mt-3 leading-relaxed">
            Follow-through day là phiên tăng mạnh với khối lượng lớn, xuất hiện từ ngày thứ 4 của nỗ lực hồi phục — tín hiệu xác nhận xu hướng tăng mới. Kể từ đó chỉ số tăng <span className="num c-lime">+7.7%</span>.
          </p>
        </Panel>
        <MoversPanel kind="up" className="col-span-12 lg:col-span-6" />
        <MoversPanel kind="down" className="col-span-12 lg:col-span-6" />
        <Panel className="col-span-12" eyebrow="03 / BẢN ĐỒ NHIỆT NGÀNH" title="Dòng tiền đang ở đâu" right={<span className="f-mono text-[10px] c-subtle hidden sm:inline">Bấm ô để mở Sóng ngành</span>}>
          <SectorHeatmap />
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-4 f-mono text-[10px] c-subtle">
            <span><span className="c-lime">■</span> ≥ 70 mạnh</span>
            <span><span className="c-gold">■</span> 45–69 trung tính</span>
            <span><span className="c-coral">■</span> &lt; 45 yếu</span>
          </div>
        </Panel>
        <Panel className="col-span-12 lg:col-span-4" eyebrow="04 / ĐỘ RỘNG THỊ TRƯỜNG" title="Số đông đang đồng thuận">
          <div className="flex h-3 bd" role="img" aria-label={`${BREADTH.adv} mã tăng, ${BREADTH.dec} mã giảm, ${BREADTH.unch} đứng giá`}>
            <span className="bg-lime" style={{ width: `${(BREADTH.adv / total) * 100}%` }} />
            <span style={{ width: `${(BREADTH.unch / total) * 100}%`, background: T.gold, opacity: 0.8 }} />
            <span style={{ width: `${(BREADTH.dec / total) * 100}%`, background: T.coral }} />
          </div>
          <div className="grid grid-cols-3 mt-3">
            <div><div className="f-mono text-[10px] c-subtle">TĂNG</div><div className="num text-[22px] c-lime">+{BREADTH.adv}</div></div>
            <div className="text-center"><div className="f-mono text-[10px] c-subtle">ĐỨNG</div><div className="num text-[22px] c-gold">{BREADTH.unch}</div></div>
            <div className="text-right"><div className="f-mono text-[10px] c-subtle">GIẢM</div><div className="num text-[22px] c-coral">{MINUS}{BREADTH.dec}</div></div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-px bd" style={{ background: 'var(--line)' }}>
            {[
              ['Trần', BREADTH.ceil, 'var(--mint)'],
              ['Sàn', BREADTH.floor, 'var(--sky)'],
              ['Đỉnh 52 tuần', BREADTH.newHigh, 'var(--lime)'],
              ['Đáy 52 tuần', BREADTH.newLow, 'var(--coral)'],
            ].map(([k, v, c]) => (
              <div key={k} className="bg-panel px-3 py-2.5 flex justify-between items-baseline">
                <dt className="text-[12px] c-muted">{k}</dt>
                <dd className="num text-[14px]" style={{ color: c }}>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[12px] c-muted mt-3">Tỷ lệ tăng/giảm <span className="num c-fg">1.70</span> — đủ rộng để xác nhận xu hướng, không chỉ là nhóm trụ kéo chỉ số.</p>
        </Panel>
        <Opportunities className="col-span-12 lg:col-span-8" />
        <Panel
          className="col-span-12"
          eyebrow="06 / DÒNG TIỀN KHỐI NGOẠI & TỰ DOANH"
          title="Tổ chức đang mua gì"
          right={<Segmented size="sm" label="Nhà đầu tư" value={flowKey} onChange={setFlowKey} options={[{ v: 'foreign', l: 'Khối ngoại' }, { v: 'prop', l: 'Tự doanh' }]} />}
        >
          <div className="flex justify-between f-mono text-[10px] c-subtle mb-2 pl-[104px] sm:pl-[128px] pr-[72px] sm:pr-[80px]">
            <span>{MINUS} Bán ròng</span>
            <span>Mua ròng +</span>
          </div>
          <FlowBars rows={[...SECTORS].sort((a, b) => b[flowKey] - a[flowKey])} field={flowKey} />
          <div className="flex justify-between mt-4 text-[12px] c-muted">
            <span>Tổng phiên (tỷ ₫)</span>
            <span className="num" style={{ color: toneColor(SECTORS.reduce((a, s) => a + s[flowKey], 0)) }}>{fmtSigned(SECTORS.reduce((a, s) => a + s[flowKey], 0), ' tỷ')}</span>
          </div>
        </Panel>
        <Panel className="col-span-12 lg:col-span-5" eyebrow="07 / MARKET BRIEF 08:15" title="4 điều cần biết trước giờ mở cửa">
          <ol className="space-y-4">
            {MARKET_BRIEF.map((b, i) => (
              <li key={i} className="grid grid-cols-[28px_1fr] gap-2">
                <span className="num text-[12px] c-lime pt-0.5">{String(i + 1).padStart(2, '0')}</span>
                <span className="text-[13.5px] leading-relaxed">{b}</span>
              </li>
            ))}
          </ol>
        </Panel>
        <NewsPanel className="col-span-12 lg:col-span-7" />
      </div>
    </>
  );
}

/* ---- 7.2 SECTOR WAVES ---- */
function SectorWaves() {
  const { param, tier, go, setTier } = useApp();
  const [sel, setSel] = useState(param && SECTOR_MAP[param] ? param : 'ck');
  const [level, setLevel] = useState('1');
  const allowed = TIERS[tier].tails;
  const [tail, setTail] = useState(allowed[allowed.length - 1]);
  const [anim, setAnim] = useState(null);
  const raf = useRef(0);
  useEffect(() => {
    setTail(allowed[allowed.length - 1]);
  }, [tier]); // eslint-disable-line
  useEffect(() => {
    if (param && SECTOR_MAP[param]) setSel(param);
  }, [param]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const replay = () => {
    if (prefersReduced()) return;
    cancelAnimationFrame(raf.current);
    const start = performance.now();
    const dur = 3600;
    const step = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - p, 2);
      setAnim(12 * (1 - e));
      if (p < 1) raf.current = requestAnimationFrame(step);
      else setAnim(null);
    };
    raf.current = requestAnimationFrame(step);
  };
  const s = SECTOR_MAP[sel];
  const leaders = STOCKS.filter((x) => x.sector === sel).sort((a, b) => b.conv - a.conv).slice(0, 5);
  const ranked = [...SECTORS].sort((a, b) => b.score - a.score);
  const tailOpts = [0, 4, 12].map((t) => ({ v: t, l: t === 0 ? 'Không' : `${t} tuần`, locked: !allowed.includes(t), lockNote: t === 4 ? 'Gói Pro' : 'Gói Max' }));
  return (
    <>
      <PageTitle
        eyebrow="02 / SECTOR ROTATION"
        title="Thấy con sóng trước đám đông."
        desc="Mỗi ngành di chuyển theo chiều kim đồng hồ qua 4 pha: Khởi sóng → Sóng mạnh → Cuối sóng → Ngoài sóng. Ưu tiên ngành vừa sang Khởi sóng hoặc đang ở Sóng mạnh; đứng ngoài ngành đang trượt xuống góc dưới trái."
        right={<Freshness />}
      />
      <div className="grid grid-cols-12 gap-3">
        <Panel
          glow
          className="col-span-12 xl:col-span-8"
          eyebrow="01 / RELATIVE ROTATION GRAPH · TUẦN"
          title="Bản đồ xoay vòng 10 ngành so với VNINDEX"
          right={
            <button className="btn btn-s btn-sm" onClick={replay} disabled={anim != null} aria-label="Phát lại chuyển động 12 tuần">
              {anim != null ? <RefreshCw size={12} className="animate-spin" /> : <Play size={12} />} Phát lại
            </button>
          }
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 mb-4">
            <div className="flex items-center gap-2">
              <span className="f-mono text-[10px] c-subtle tracking-[0.1em]">ICB</span>
              <Segmented size="sm" label="Cấp ngành ICB" value={level} onChange={setLevel} options={[{ v: '1', l: 'Cấp 1' }, { v: '2', l: 'Cấp 2' }, { v: '3', l: 'Cấp 3' }]} />
            </div>
            <div className="flex items-center gap-2">
              <span className="f-mono text-[10px] c-subtle tracking-[0.1em]">ĐUÔI</span>
              <Segmented size="sm" label="Độ dài đuôi" value={tail} onChange={setTail} options={tailOpts} />
            </div>
            {anim != null && <span className="num text-[11px] c-gold" aria-live="polite">Tuần −{Math.ceil(anim)}</span>}
          </div>
          {level !== '1' && <p className="text-[12px] c-muted mb-3 f-mono">ICB cấp {level}: {level === '2' ? '24' : '61'} nhóm — đang hiển thị 10 nhóm có thanh khoản lớn nhất.</p>}
          <RRGChart sectors={SECTORS} tail={tail} selected={sel} onSelect={setSel} anim={anim} />
          <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
            <p className="text-[12px] c-muted">
              {tier === 'free' ? (
                <span className="inline-flex items-center gap-1.5"><Lock size={11} className="c-lime" /> Đuôi 4 tuần cho thấy hướng xoay của từng ngành — có trong gói Pro. <button className="c-lime hover:underline" onClick={() => setTier('pro')}>Nâng cấp</button></span>
              ) : tier === 'pro' ? (
                'Đuôi 12 tuần và RRG theo ngày có ở gói Max.'
              ) : (
                'Đuôi mờ dần theo thời gian; điểm vuông đậm là tuần hiện tại.'
              )}
            </p>
            <Disclaimer />
          </div>
        </Panel>

        <Panel className="col-span-12 xl:col-span-4" eyebrow="02 / CHI TIẾT NGÀNH" title={s.name} right={<PhasePill p={s.phase} />}>
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="f-mono text-[10px] c-subtle">CHỈ SỐ NGÀNH</div>
              <div className="num text-[26px] leading-none mt-1">{fmtIdx(s.idx)}</div>
              <Pct v={s.idxChg} className="text-[12px]" />
            </div>
            <Spark data={s.spark} color={s.idxChg >= 0 ? T.lime : T.coral} w={130} h={44} />
          </div>
          <div className="grid grid-cols-3 gap-px bd mt-4" style={{ background: 'var(--line)' }}>
            {[
              ['Điểm', s.score, scoreColor(s.score)],
              ['Δ tuần', fmtSigned(s.delta), toneColor(s.delta)],
              ['GTGD', s.share + '%', 'var(--foreground)'],
            ].map(([k, v, c]) => (
              <div key={k} className="bg-panel p-2.5">
                <div className="f-mono text-[9.5px] c-subtle uppercase">{k}</div>
                <div className="num text-[16px] mt-0.5" style={{ color: c }}>{v}</div>
              </div>
            ))}
          </div>
          <div className="mt-5">
            <div className="flex items-center justify-between">
              <span className="f-mono text-[10px] c-subtle tracking-[0.1em]">LỊCH SỬ PHA 12 TUẦN</span>
              <span className="f-mono text-[10px] c-subtle">cũ → mới</span>
            </div>
            <div className="grid grid-cols-[repeat(13,minmax(0,1fr))] gap-[2px] mt-2" role="img" aria-label={`Lịch sử pha: ${s.history.map((h) => PHASES[h].label).join(', ')}`}>
              {s.history.map((h, i) => (
                <span key={i} title={`Tuần −${12 - i}: ${PHASES[h].label}`} className="h-7 flex items-center justify-center f-mono text-[9px]" style={{ background: mix(PHASES[h].hex, i === 12 ? 90 : 55), color: T.background }}>
                  {PHASES[h].abbr}
                </span>
              ))}
            </div>
            <div className="flex flex-wrap gap-x-3 mt-2 f-mono text-[9.5px] c-subtle">
              {Object.values(PHASES).map((p) => (
                <span key={p.abbr}>{p.abbr} = {p.label}</span>
              ))}
            </div>
          </div>
          <div className="mt-5">
            <div className="f-mono text-[10px] c-subtle tracking-[0.1em] mb-1">CỔ PHIẾU DẪN DẮT</div>
            <StockTable rows={leaders} compact />
          </div>
          <button className="btn btn-s w-full mt-4" onClick={() => go('desk', sel)}>Lọc ngành này trong Bàn phân tích <ArrowRight size={13} /></button>
        </Panel>

        <Panel className="col-span-12" eyebrow="03 / XẾP HẠNG NGÀNH" title="Điểm sóng ngành tuần này" noPad right={<span className="f-mono text-[10px] c-subtle">Cập nhật 07/11 · 14:30</span>}>
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="r w-10">#</th>
                  <th>Ngành</th>
                  <th>Pha</th>
                  <th>Điểm</th>
                  <th className="r">Δ tuần</th>
                  <th className="r">Tỷ trọng GTGD</th>
                  <th className="r">RS-Ratio</th>
                  <th className="r">RS-Mom</th>
                  <th className="r">Chỉ số ngành</th>
                  <th>12 tuần</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((x, i) => (
                  <tr key={x.id} className="row-h cursor-pointer" onClick={() => setSel(x.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(x.id)} aria-selected={sel === x.id} style={sel === x.id ? { background: 'var(--sidebar-accent)' } : undefined}>
                    <td className="r num c-subtle">{i + 1}</td>
                    <td className={sel === x.id ? 'c-lime' : ''}>{x.name}</td>
                    <td><PhasePill p={x.phase} size="sm" /></td>
                    <td><ScoreBar value={x.score} size="sm" label={`Điểm ${x.name}`} /></td>
                    <td className="r num" style={{ color: toneColor(x.delta) }}>{fmtSigned(x.delta)}</td>
                    <td className="r">
                      <span className="inline-flex items-center gap-2 justify-end">
                        <span className="h-[6px] bg-panel2 w-16 relative hidden sm:inline-block"><span className="absolute inset-y-0 left-0" style={{ width: `${(x.share / 22.4) * 100}%`, background: T.sky, opacity: 0.7 }} /></span>
                        <span className="num">{x.share.toFixed(1)}%</span>
                      </span>
                    </td>
                    <td className="r num">{x.rs.toFixed(1)}</td>
                    <td className="r num">{x.mom.toFixed(1)}</td>
                    <td className="r"><Pct v={x.idxChg} /></td>
                    <td>
                      <span className="inline-flex gap-[1px]" aria-label={`Lịch sử: ${x.history.map((h) => PHASES[h].abbr).join('')}`}>
                        {x.history.map((h, k) => (
                          <span key={k} className="w-[7px] h-[14px]" style={{ background: PHASES[h].hex, opacity: 0.35 + (k / 12) * 0.6 }} />
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  );
}

/* ---- 7.3 ANALYSIS DESK ---- */
const DEFAULT_FILTERS = { q: '', sector: '', stage: '', verdict: '', minEarly: 0, sort: 'conv' };
function AnalysisDesk() {
  const { param, tier } = useApp();
  const [f, setF] = useState({ ...DEFAULT_FILTERS, sector: param && SECTOR_MAP[param] ? param : '' });
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (param && SECTOR_MAP[param]) setF((x) => ({ ...x, sector: param }));
  }, [param]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const rows = useMemo(() => {
    const n = norm(f.q.trim());
    const r = STOCKS.filter((s) => (!n || norm(s.t).includes(n) || norm(s.name).includes(n)) && (!f.sector || s.sector === f.sector) && (!f.stage || s.stage === f.stage) && (!f.verdict || s.verdict === f.verdict) && s.early >= f.minEarly);
    const sorters = { conv: (a, b) => b.conv - a.conv, early: (a, b) => b.early - a.early, chg: (a, b) => b.chg - a.chg, az: (a, b) => a.t.localeCompare(b.t) };
    return r.sort(sorters[f.sort]);
  }, [f]);
  const visible = tier === 'free' ? rows.filter((s) => s.vn30) : rows;
  const lockedN = tier === 'free' ? rows.length - visible.length : 0;
  const chips = [
    f.q && { k: 'q', l: `“${f.q}”` },
    f.sector && { k: 'sector', l: SECTOR_MAP[f.sector].name },
    f.stage && { k: 'stage', l: f.stage },
    f.verdict && { k: 'verdict', l: VERDICTS[f.verdict].label },
    f.minEarly > 0 && { k: 'minEarly', l: `Early ≥ ${f.minEarly}` },
  ].filter(Boolean);
  const totalShown = tier === 'free' ? '30 mã VN30' : `${fmtInt(TOTAL_TICKERS)} mã`;
  return (
    <>
      <PageTitle
        eyebrow="04 / ANALYSIS DESK"
        title="Sáu góc nhìn, một kết luận."
        desc="Mỗi mã được sáu nhà phân tích độc lập chấm điểm 0–100. Trưởng phân tích tổng hợp thành điểm hội tụ và một kết luận duy nhất — để bạn biết nên làm gì, và vì sao."
        right={<><Freshness /><span className="f-mono text-[10.5px] c-subtle">· {totalShown}</span></>}
      />
      <section className="hm-panel mb-3">
        <button className="w-full flex items-center justify-between px-4 md:px-5 h-12 text-left" aria-expanded={open} aria-controls="roles" onClick={() => setOpen((o) => !o)}>
          <span className="flex items-center gap-3">
            <span className="eyebrow">01 / CÁCH CHẤM ĐIỂM</span>
            <span className="text-[13.5px]">Bảy vai trò phân tích</span>
          </span>
          <ChevronDown size={15} className="c-muted transition-transform" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
        </button>
        {open && (
          <div id="roles" className="px-4 md:px-5 pb-5 grid sm:grid-cols-2 xl:grid-cols-4 gap-px view-in" style={{ background: 'transparent' }}>
            {ANALYSTS.map((a, i) => (
              <div key={a.key} className="bd p-3 -ml-px -mt-px">
                <div className="f-mono text-[10px] c-subtle">{String(i + 1).padStart(2, '0')}</div>
                <div className="text-[13.5px] mt-1">{a.role}</div>
                <p className="text-[12px] c-muted mt-1 leading-relaxed">{a.desc}</p>
              </div>
            ))}
            <div className="bd p-3 -ml-px -mt-px" style={{ borderColor: 'rgba(var(--lime-rgb),.3)', background: 'var(--sidebar-accent)' }}>
              <div className="f-mono text-[10px] c-lime">07 · LEAD</div>
              <div className="text-[13.5px] mt-1">Investment Intelligence Lead</div>
              <p className="text-[12px] c-muted mt-1 leading-relaxed">Cân trọng số sáu góc nhìn, chỉ ra bất đồng và đưa ra một kết luận: Mua sớm, Chờ điểm mua, Chờ nhịp chỉnh, Quan sát hoặc Đứng ngoài.</p>
            </div>
          </div>
        )}
      </section>

      <Panel noPad className="mb-0">
        <div className="p-4 md:p-5 bd-b">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-[1.4fr_1fr_1fr_1fr_1.1fr_1fr_auto] gap-2 xl:gap-3 items-end">
            <Field label="Tìm mã / tên">
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 c-subtle" aria-hidden />
                <input className="hm-input !pl-8" placeholder="SSI, hoa sen…" value={f.q} onChange={(e) => set('q', e.target.value)} />
              </div>
            </Field>
            <Field label="Ngành">
              <select className="hm-input" value={f.sector} onChange={(e) => set('sector', e.target.value)}>
                <option value="">Tất cả ngành</option>
                {SECTORS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Giai đoạn">
              <select className="hm-input" value={f.stage} onChange={(e) => set('stage', e.target.value)}>
                <option value="">Tất cả</option>
                {STAGES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Kết luận">
              <select className="hm-input" value={f.verdict} onChange={(e) => set('verdict', e.target.value)}>
                <option value="">Tất cả</option>
                {Object.entries(VERDICTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </Field>
            <Field label={`Early tối thiểu · ${f.minEarly}`}>
              <div className="h-[34px] flex items-center"><input type="range" min="0" max="90" step="5" value={f.minEarly} onChange={(e) => set('minEarly', +e.target.value)} aria-label="Điểm Early tối thiểu" /></div>
            </Field>
            <Field label="Sắp xếp">
              <select className="hm-input" value={f.sort} onChange={(e) => set('sort', e.target.value)}>
                <option value="conv">Hội tụ cao → thấp</option>
                <option value="early">Early cao → thấp</option>
                <option value="chg">Tăng mạnh nhất</option>
                <option value="az">Mã A → Z</option>
              </select>
            </Field>
            <button
              className="btn btn-s col-span-2 md:col-span-1"
              disabled={tier === 'free'}
              title={tier === 'free' ? 'Lưu bộ lọc có trong gói Pro' : undefined}
              onClick={() => {
                setSaved(true);
                setTimeout(() => setSaved(false), 1800);
              }}
            >
              {tier === 'free' ? <Lock size={12} /> : <Save size={13} />} {saved ? 'Đã lưu' : 'Lưu bộ lọc'}
            </button>
          </div>
          {chips.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {chips.map((c) => (
                <span key={c.k} className="inline-flex items-center gap-1.5 bd pl-2 pr-1 h-7 f-mono text-[11px] c-lime" style={{ borderColor: 'rgba(var(--lime-rgb),.35)', background: 'rgba(var(--lime-rgb),.06)' }}>
                  {c.l}
                  <button aria-label={`Bỏ lọc ${c.l}`} onClick={() => set(c.k, DEFAULT_FILTERS[c.k])} className="p-0.5 hv-limebg"><X size={11} /></button>
                </span>
              ))}
              <button className="f-mono text-[11px] c-muted hv-lime ml-1" onClick={() => setF(DEFAULT_FILTERS)}>Xóa tất cả</button>
            </div>
          )}
        </div>
        <StockTable
          rows={visible}
          lockedRest={lockedN}
          maxH={640}
          empty={
            <EmptyState
              title="Không có mã nào khớp bộ lọc"
              desc="Thử nới điểm Early tối thiểu hoặc bỏ bớt điều kiện. Thị trường không phải lúc nào cũng có cơ hội — và đứng ngoài cũng là một quyết định."
              action={<button className="btn btn-s" onClick={() => setF(DEFAULT_FILTERS)}>Xóa bộ lọc</button>}
            />
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 md:px-5 h-12 bd-t">
          <span className="num text-[11.5px] c-muted">1–{Math.min(50, visible.length)} / {fmtInt(!chips.length ? TOTAL_TICKERS : rows.length)} mã</span>
          <div className="flex items-center gap-1">
            <button className="btn btn-g btn-sm" disabled aria-label="Trang trước"><ChevronLeft size={14} /></button>
            {[1, 2, 3].map((p) => (
              <button key={p} className={cx('btn btn-sm !px-2.5', p === 1 ? 'btn-s c-lime' : 'btn-g')} aria-current={p === 1 ? 'page' : undefined}>{p}</button>
            ))}
            <span className="c-subtle px-1">…</span>
            <button className="btn btn-g btn-sm !px-2.5">33</button>
            <button className="btn btn-g btn-sm" aria-label="Trang sau"><ChevronRight size={14} /></button>
          </div>
          <Disclaimer />
        </div>
      </Panel>
    </>
  );
}

/* ---- 7.4 STOCK DETAIL ---- */
function StockDetail() {
  const app = useApp();
  const { param, tier, live, watch, toggleWatch, go } = app;
  const s = STOCK_MAP[param] || STOCK_MAP.SSI;
  const sec = SECTOR_MAP[s.sector];
  const lv = live[s.t];
  const plan = planFor(s);
  const lead = leadFor(s);
  const leadLocked = tier === 'free' && !s.vn30;
  const planLocked = tier === 'free';
  const detailLocked = tier === 'free';
  const [tab, setTab] = useState('fin');
  const [alertOpen, setAlertOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const starred = watch.includes(s.t);
  const peers = STOCKS.filter((x) => x.sector === s.sector).sort((a, b) => b.conv - a.conv).slice(0, 6);
  const news = NEWS.filter((n) => n.tickers.includes(s.t)).concat([
    { time: '06/11', src: 'Ngành', title: `Thanh khoản nhóm ${sec.name} tăng 24% so với tuần trước`, tickers: [s.t], sent: sec.score >= 60 ? 'pos' : 'neg', impact: 'Trung bình' },
    { time: '04/11', src: 'Doanh nghiệp', title: `${s.t} công bố kết quả kinh doanh quý 3, lợi nhuận ${s.analysts[1] >= 60 ? 'vượt' : 'thấp hơn'} kỳ vọng`, tickers: [s.t], sent: s.analysts[1] >= 60 ? 'pos' : 'neg', impact: 'Cao' },
    { time: '31/10', src: 'Thị trường', title: 'Khối ngoại quay lại mua ròng phiên thứ 3 liên tiếp', tickers: [s.t, 'VNINDEX'], sent: 'neu', impact: 'Trung bình' },
  ]);
  const fin = finFor(s);
  const finMax = Math.max(...fin.revenue);
  const finRatios = s.t === 'SSI' ? SSI_FIN.ratios : [
    { k: 'P/E', v: fin.pe.toFixed(1), note: `Ngành ${FIN_SECTOR[s.sector][2]}` },
    { k: 'P/B', v: fin.pb.toFixed(2), note: `ROE ${fin.roe.toFixed(1)}%` },
    { k: 'ROE', v: fin.roe.toFixed(1) + '%', note: '4 quý gần nhất' },
    { k: 'Tăng trưởng LNST', v: fmtPct(fin.epsG, 1), note: '4 quý gần nhất', tone: fin.epsG > 0 ? 1 : 0 },
  ];
  return (
    <>
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 mb-6">
        <div className="min-w-0">
          <button className="f-mono text-[10.5px] c-subtle hv-lime inline-flex items-center gap-1 mb-3" onClick={() => go('desk')}><ChevronLeft size={12} /> Bàn phân tích</button>
          <div className="flex items-end gap-4 flex-wrap">
            <h1 className="f-head text-[56px] md:text-[76px] leading-[0.85] tracking-[-0.07em]">{s.t}</h1>
            <div className="pb-1.5 min-w-0">
              <div className="text-[14px]">{s.name}</div>
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <Pill size="sm">{s.ex}</Pill>
                <Pill size="sm">{sec.name}</Pill>
                <PhasePill p={sec.phase} size="sm" />
                <StagePill s={s.stage} size="sm" />
                {s.vn30 && <Pill size="sm" color="var(--sky)">VN30</Pill>}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-col lg:items-end gap-3">
          <div className="flex items-end gap-4">
            <Flash value={lv.p} className="num text-[44px] md:text-[52px] leading-none tracking-[-0.04em] px-1">{fmtP(lv.p)}</Flash>
            <div className="pb-1">
              <Pct v={lv.c} className="text-[16px] block" />
              <span className="num text-[11px] c-subtle">{fmtSigned(Math.round((lv.p - lv.p / (1 + lv.c / 100)) * 1000), ' ₫')}</span>
            </div>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <Freshness small />
            <span className="num text-[10.5px] c-subtle">KL {s.volX.toFixed(2)}× TB20 · nghìn ₫</span>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button className={cx('btn', starred ? 'btn-s c-lime' : 'btn-s')} onClick={() => toggleWatch(s.t)} aria-pressed={starred}>
              <Star size={13} fill={starred ? T.lime : 'none'} /> {starred ? 'Đang theo dõi' : 'Watchlist'}
            </button>
            <button className="btn btn-s" onClick={() => go('ai', `Phân tích ${s.t}`)}><Sparkles size={13} /> Hỏi AI</button>
            <button className="btn btn-s" onClick={() => go('compare', [s.t, ...peers.filter((p) => p.t !== s.t).slice(0, 2).map((p) => p.t)].join(','))}><GitCompareArrows size={13} /> So sánh</button>
            <button className="btn btn-s" onClick={() => setAlertOpen(true)}><BellRing size={13} /> Đặt cảnh báo</button>
            <button className="btn btn-p" onClick={() => setLogOpen(true)}><Plus size={13} /> Ghi giao dịch</button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-3">
        <Panel glow className="col-span-12 xl:col-span-7" eyebrow="01 / INVESTMENT INTELLIGENCE LEAD" title="Kết luận của trưởng phân tích" right={<Freshness small />}>
          {leadLocked ? (
            <Locked rows={3} cols={3} minH={360} benefit={`Gói Free xem chi tiết Bàn phân tích cho 30 mã VN30. Gói Pro mở kết luận, luận điểm và bất đồng cho ${s.t} cùng toàn bộ ${fmtInt(TOTAL_TICKERS)} mã.`} />
          ) : (
            <div className="grid md:grid-cols-[1fr_260px] gap-6">
              <div className="min-w-0">
                <div className="f-mono text-[10px] c-subtle tracking-[0.12em]">KẾT LUẬN</div>
                <div className="f-head text-[44px] md:text-[54px] leading-none tracking-[-0.065em] mt-1" style={{ color: VERDICTS[s.verdict].color }}>{VERDICTS[s.verdict].label}</div>
                <p className="text-[14px] leading-relaxed mt-4">{lead.summary}</p>
                <div className="f-mono text-[10px] c-subtle tracking-[0.12em] mt-6 mb-2">5 LUẬN ĐIỂM</div>
                <ol className="space-y-2">
                  {lead.thesis.map((t, i) => (
                    <li key={i} className="grid grid-cols-[24px_1fr] text-[13px]">
                      <span className="num text-[11px] c-lime pt-0.5">{String(i + 1).padStart(2, '0')}</span>
                      <span className="c-muted">{t}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div>
                <RadarScore scores={s.analysts} center={s.conv} />
                {lead.disagreements.length > 0 && (
                  <div className="mt-4">
                    <div className="f-mono text-[10px] c-gold tracking-[0.12em] mb-2 inline-flex items-center gap-1.5"><AlertTriangle size={11} /> BẤT ĐỒNG</div>
                    <ul className="space-y-2">
                      {lead.disagreements.map((d, i) => (
                        <li key={i} className="text-[12px] c-muted leading-relaxed bd p-2.5" style={{ borderColor: mix(T.gold, 25) }}>
                          <span className="f-mono text-[10.5px] c-gold block mb-0.5">{d.who}</span>
                          {d.text}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </Panel>

        <Panel className="col-span-12 xl:col-span-5" eyebrow="02 / KẾ HOẠCH GIAO DỊCH" title="Mua ở đâu, sai thì thoát ở đâu" right={!planLocked && <span className="f-mono text-[10px] c-subtle">nghìn ₫</span>}>
          {planLocked ? (
            <Locked rows={2} cols={3} minH={300} benefit="Gói Pro hiện vùng mua, dừng lỗ, 2 mục tiêu và tỷ trọng gợi ý cho từng mã — tính lại mỗi khi giá đổi." />
          ) : (
            <>
              <PlanGrid plan={plan} stock={s} />
              <p className="text-[13px] leading-relaxed mt-4">
                Chia 2 lần giải ngân trong vùng mua; không đuổi giá khi vượt <span className="num c-lime">{fmtP(plan.zoneHi)}</span>. Với vốn 1.000.000.000 ₫, tỷ trọng {plan.size}% tương đương <span className="num">{fmtVND(plan.size * 10000000)}</span>.
              </p>
              <div className="mt-4 bd p-3" style={{ borderColor: mix(T.coral, 35), background: mix(T.coral, 5) }}>
                <div className="f-mono text-[10px] c-coral tracking-[0.12em]">LUẬN ĐIỂM SAI NẾU…</div>
                <p className="text-[13px] mt-1.5 leading-relaxed">{lead.invalid}</p>
              </div>
              <Disclaimer className="mt-3" />
            </>
          )}
        </Panel>

        <Panel className="col-span-12" eyebrow="03 / BIỂU ĐỒ GIÁ" title="Nền giá, điểm pivot và vùng hành động">
          <CandleChart stock={s} plan={plan} showPlan={!planLocked} />
        </Panel>

        <div className="col-span-12">
          <div className="flex items-end justify-between mb-3 mt-2">
            <div>
              <div className="eyebrow">04 / SÁU NHÀ PHÂN TÍCH</div>
              <h2 className="f-head text-[20px] mt-1.5">Mỗi điểm số đều có lý do</h2>
            </div>
            <HeatStrip scores={s.analysts} />
          </div>
          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {ANALYSTS.map((_, i) => (
              <AnalystCard key={i} idx={i} stock={s} locked={detailLocked || leadLocked} />
            ))}
          </div>
        </div>

        <Panel className="col-span-12 xl:col-span-8" eyebrow="05 / DỮ LIỆU DOANH NGHIỆP" title="Tài chính & sở hữu" bodyClass="!pt-2">
          <Tabs label="Dữ liệu doanh nghiệp" value={tab} onChange={setTab} tabs={[{ v: 'fin', l: 'Tài chính' }, { v: 'flow', l: 'Khối ngoại & tự doanh' }, { v: 'holders', l: 'Cổ đông lớn' }, { v: 'actions', l: 'Sự kiện' }]} />
          <div className="pt-4" role="tabpanel">
            {tab === 'fin' && (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-px bd" style={{ background: 'var(--line)' }}>
                  {finRatios.map((r) => (
                    <div key={r.k} className="bg-panel p-3">
                      <div className="f-mono text-[10px] c-subtle uppercase tracking-[0.1em]">{r.k}</div>
                      <div className="num text-[20px] mt-1" style={{ color: r.tone ? 'var(--lime)' : undefined }}>{r.v}</div>
                      <div className="f-mono text-[10px] c-subtle">{r.note}</div>
                    </div>
                  ))}
                </div>
                <div className="flex items-end gap-[6px] h-[110px] mt-5" role="img" aria-label="Doanh thu và lợi nhuận 8 quý">
                  {fin.quarters.map((q, i) => (
                    <div key={q} className="flex-1 flex items-end gap-[2px] h-full">
                      <span className="flex-1" style={{ height: `${(fin.revenue[i] / finMax) * 100}%`, background: T.sky, opacity: 0.45 }} />
                      <span className="flex-1" style={{ height: `${(fin.profit[i] / finMax) * 100}%`, background: T.lime, opacity: 0.85 }} />
                    </div>
                  ))}
                </div>
                <div className="flex gap-4 mt-2 f-mono text-[10px] c-subtle">
                  <span><span className="c-sky">■</span> Doanh thu</span>
                  <span><span className="c-lime">■</span> LNST</span>
                </div>
                <div className="overflow-x-auto scroll-thin mt-4">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Tỷ ₫</th>
                        {fin.quarters.map((q) => <th key={q} className="r">{q}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      <tr><td className="c-muted">Doanh thu</td>{fin.revenue.map((v, i) => <td key={i} className="r num">{fmtInt(v)}</td>)}</tr>
                      <tr><td className="c-muted">LNST</td>{fin.profit.map((v, i) => <td key={i} className="r num">{fmtInt(v)}</td>)}</tr>
                      <tr><td className="c-muted">Biên LN</td>{fin.profit.map((v, i) => <td key={i} className="r num c-muted">{((v / fin.revenue[i]) * 100).toFixed(1)}%</td>)}</tr>
                      <tr><td className="c-muted">LNST YoY</td>{fin.profit.map((v, i) => <td key={i} className="r">{i < 4 ? <span className="num c-subtle">—</span> : <Pct v={(v / fin.profit[i - 4] - 1) * 100} />}</td>)}</tr>
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {tab === 'flow' && (
              <>
                <div className="grid grid-cols-2 gap-6">
                  {['foreign', 'prop'].map((k) => {
                    const sum = SSI_FLOWS.reduce((a, b) => a + b[k], 0);
                    const mx = Math.max(...SSI_FLOWS.map((x) => Math.abs(x[k])));
                    return (
                      <div key={k}>
                        <div className="flex justify-between items-baseline">
                          <span className="f-mono text-[10px] c-subtle tracking-[0.1em]">{k === 'foreign' ? 'KHỐI NGOẠI' : 'TỰ DOANH'} · 20 PHIÊN</span>
                          <span className="num text-[14px]" style={{ color: toneColor(sum) }}>{fmtSigned(sum, ' tỷ')}</span>
                        </div>
                        <div className="flex items-center gap-[2px] h-[96px] mt-3 relative" role="img" aria-label={`${k === 'foreign' ? 'Khối ngoại' : 'Tự doanh'} 20 phiên, tổng ${fmtSigned(sum, ' tỷ')}`}>
                          <span className="absolute left-0 right-0 top-1/2 h-px" style={{ background: `rgba(${T.hl},.18)` }} />
                          {SSI_FLOWS.map((d, i) => (
                            <span key={i} className="flex-1 relative h-full" title={`${d.d}: ${fmtSigned(d[k], ' tỷ')}`}>
                              <span className="absolute left-0 right-0" style={{ background: d[k] >= 0 ? T.lime : T.coral, opacity: 0.8, height: `${(Math.abs(d[k]) / mx) * 48}%`, [d[k] >= 0 ? 'bottom' : 'top']: '50%' }} />
                            </span>
                          ))}
                        </div>
                        <div className="flex justify-between num text-[9.5px] c-subtle mt-1"><span>{SSI_FLOWS[0].d}</span><span>{SSI_FLOWS[19].d}</span></div>
                      </div>
                    );
                  })}
                </div>
                <div className="overflow-x-auto scroll-thin mt-5">
                  <table className="tbl">
                    <thead><tr><th>Phiên</th><th className="r">Khối ngoại</th><th className="r">Tự doanh</th><th className="r">Tổng</th></tr></thead>
                    <tbody>
                      {SSI_FLOWS.slice(-6).reverse().map((d) => (
                        <tr key={d.d}>
                          <td className="num c-muted">{d.d}</td>
                          <td className="r num" style={{ color: toneColor(d.foreign) }}>{fmtSigned(d.foreign)}</td>
                          <td className="r num" style={{ color: toneColor(d.prop) }}>{fmtSigned(d.prop)}</td>
                          <td className="r num" style={{ color: toneColor(d.foreign + d.prop) }}>{fmtSigned(d.foreign + d.prop)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {tab === 'holders' && (
              <div className="overflow-x-auto scroll-thin">
                <table className="tbl">
                  <thead><tr><th>Cổ đông</th><th>Loại</th><th className="r">Sở hữu</th><th className="r">Δ quý</th><th className="w-[30%]"><span className="sr-only">Tỷ lệ</span></th></tr></thead>
                  <tbody>
                    {SSI_HOLDERS.map((h) => (
                      <tr key={h.name}>
                        <td>{h.name}</td>
                        <td className="c-muted text-[12px]">{h.type}</td>
                        <td className="r num">{h.pct.toFixed(1)}%</td>
                        <td className="r num" style={{ color: toneColor(h.chg) }}>{h.chg === 0 ? '±0.0' : (h.chg > 0 ? '+' : MINUS) + Math.abs(h.chg).toFixed(1)}</td>
                        <td><span className="block h-[6px] bg-panel2"><span className="block h-full" style={{ width: `${h.pct}%`, background: T.sky, opacity: 0.7 }} /></span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {tab === 'actions' && (
              <ul>
                {SSI_ACTIONS.map((a) => (
                  <li key={a.date + a.type} className="grid grid-cols-[96px_1fr_auto] gap-3 py-3 bd-b last:border-0 items-center">
                    <span className="num text-[12px] c-muted">{a.date}</span>
                    <span>
                      <span className="text-[13.5px] block">{a.type}</span>
                      <span className="text-[12px] c-muted">{a.detail}</span>
                    </span>
                    <Pill size="sm" color={a.status === 'Sắp tới' ? 'var(--gold)' : a.status === 'Hoàn tất' ? 'var(--muted-foreground)' : 'var(--sky)'}>{a.status}</Pill>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>

        <NewsPanel className="col-span-12 xl:col-span-4" items={news.slice(0, 4)} eyebrow="06 / TIN LIÊN QUAN" title={`Tin về ${s.t}`} />

        <Panel className="col-span-12" eyebrow="07 / SO SÁNH CÙNG NGÀNH" title={`${s.t} đứng ở đâu trong nhóm ${sec.name}`} noPad>
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead>
                <tr><th>Mã</th><th className="r">Giá</th><th className="r">+/−</th><th>Giai đoạn</th><th>Kết luận</th><th>Hội tụ</th><th className="r">Early</th><th className="r">KL/TB20</th><th>6 nhà phân tích</th></tr>
              </thead>
              <tbody>
                {peers.map((p) => (
                  <tr key={p.t} className="row-h cursor-pointer" onClick={() => go('stock', p.t)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && go('stock', p.t)} style={p.t === s.t ? { background: 'var(--sidebar-accent)' } : undefined}>
                    <td><span className={cx('f-mono', p.t === s.t && 'c-lime')}>{p.t}</span> <span className="f-mono text-[9.5px] c-subtle">{p.ex}</span></td>
                    <td className="r num">{fmtP(live[p.t].p)}</td>
                    <td className="r"><Pct v={live[p.t].c} /></td>
                    <td><StagePill s={p.stage} size="sm" /></td>
                    <td><VerdictPill v={p.verdict} size="sm" /></td>
                    <td><ScoreBar value={p.conv} size="sm" /></td>
                    <td className="r num" style={{ color: scoreColor(p.early) }}>{p.early}</td>
                    <td className="r num c-muted">{p.volX.toFixed(2)}×</td>
                    <td><HeatStrip scores={p.analysts} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <AlertDialog open={alertOpen} onClose={() => setAlertOpen(false)} stock={s} />
      <TradeLogDialog open={logOpen} onClose={() => setLogOpen(false)} stock={s} />
    </>
  );
}

function AlertDialog({ open, onClose, stock }) {
  const { tier, setTier } = useApp();
  const [cond, setCond] = useState('above');
  const [val, setVal] = useState(fmtP(stock.pivot));
  const [ch, setCh] = useState(['Email']);
  const [done, setDone] = useState(false);
  const allowed = TIERS[tier].channels;
  useEffect(() => {
    if (open) {
      setDone(false);
      setVal(fmtP(stock.pivot));
    }
  }, [open, stock]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={`CẢNH BÁO · ${stock.t}`}
      title={done ? 'Đã đặt cảnh báo' : 'Báo cho tôi khi…'}
      footer={done ? <button className="btn btn-p" onClick={onClose}>Xong</button> : <><button className="btn btn-g" onClick={onClose}>Hủy</button><button className="btn btn-p" onClick={() => setDone(true)}>Lưu cảnh báo</button></>}
    >
      {done ? (
        <p className="text-[13.5px] c-muted">Horsemoon sẽ gửi qua <span className="c-fg">{ch.join(', ')}</span> khi {stock.t} {cond === 'above' ? 'vượt' : cond === 'below' ? 'thủng' : 'có khối lượng >'} <span className="num c-fg">{val}</span>. Bạn đang dùng 1 / {TIERS[tier].alerts} cảnh báo.</p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-[1.4fr_1fr] gap-2">
            <Field label="Điều kiện">
              <select className="hm-input" value={cond} onChange={(e) => setCond(e.target.value)}>
                <option value="above">Giá vượt lên</option>
                <option value="below">Giá thủng xuống</option>
                <option value="vol">Khối lượng gấp (×TB20)</option>
              </select>
            </Field>
            <Field label="Ngưỡng"><input className="hm-input num text-right" value={val} onChange={(e) => setVal(e.target.value)} inputMode="decimal" /></Field>
          </div>
          <fieldset>
            <legend className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle mb-2">Kênh nhận</legend>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {ALL_CHANNELS.map((c) => {
                const ok = allowed.includes(c);
                const on = ch.includes(c);
                return (
                  <label key={c} className={cx('bd h-9 px-2.5 flex items-center gap-2 text-[12.5px]', ok ? 'cursor-pointer' : 'opacity-50')} title={ok ? undefined : c === 'Zalo' || c === 'Webhook' ? 'Gói Max' : 'Gói Pro'} style={on ? { borderColor: 'rgba(var(--lime-rgb),.4)' } : undefined}>
                    <input type="checkbox" disabled={!ok} checked={on} onChange={() => setCh((x) => (on ? x.filter((y) => y !== c) : [...x, c]))} />
                    {c}
                    {!ok && <Lock size={10} className="ml-auto" aria-label="Bị khóa" />}
                  </label>
                );
              })}
            </div>
            {tier !== 'max' && (
              <p className="text-[12px] c-muted mt-2">
                {tier === 'free' ? 'Gói Free: 3 cảnh báo, chỉ Email. ' : 'Gói Pro: 30 cảnh báo. '}
                <button className="c-lime hover:underline" onClick={() => setTier(tier === 'free' ? 'pro' : 'max')}>{tier === 'free' ? 'Pro thêm Telegram & Push' : 'Max thêm Zalo & Webhook'}</button>
              </p>
            )}
          </fieldset>
        </div>
      )}
    </Dialog>
  );
}

function TradeLogDialog({ open, onClose, stock }) {
  const { live } = useApp();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (open) setDone(false);
  }, [open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={`NHẬT KÝ · ${stock.t}`}
      title={done ? 'Đã ghi vào danh mục' : 'Ghi lại giao dịch đã thực hiện'}
      footer={done ? <button className="btn btn-p" onClick={onClose}>Xong</button> : <><button className="btn btn-g" onClick={onClose}>Hủy</button><button className="btn btn-p" onClick={() => setDone(true)}>Ghi nhật ký</button></>}
    >
      {done ? (
        <p className="text-[13.5px] c-muted">Giao dịch đã được thêm vào Danh mục và Nhật ký luận điểm. Horsemoon sẽ nhắc bạn khi giá chạm dừng lỗ hoặc mục tiêu.</p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <Field label="Loại"><select className="hm-input"><option>Mua</option><option>Bán</option></select></Field>
            <Field label="Giá"><input className="hm-input num text-right" defaultValue={fmtP(live[stock.t].p)} /></Field>
            <Field label="Khối lượng"><input className="hm-input num text-right" defaultValue="2.000" /></Field>
          </div>
          <Field label="Luận điểm (vì sao mua?)"><textarea className="hm-input !h-20 py-2 resize-none" placeholder="Ví dụ: breakout nền 6 tuần, ngành Sóng mạnh…" /></Field>
          <p className="f-mono text-[10.5px] c-subtle">Horsemoon chỉ ghi nhật ký — không đặt lệnh, không kết nối tài khoản chứng khoán.</p>
        </div>
      )}
    </Dialog>
  );
}

/* ---- 7.5 WATCHLIST (demo empty state) ---- */
function Watchlist() {
  const { watch, go } = useApp();
  const rows = watch.map((t) => STOCK_MAP[t]).filter(Boolean);
  return (
    <>
      <PageTitle eyebrow="09 / WATCHLIST" title="Ít mã, theo sát." desc="Danh sách theo dõi đồng bộ với cảnh báo. Bấm ngôi sao ở bất kỳ bảng nào để thêm hoặc bỏ mã." right={<Freshness />} />
      <Panel eyebrow="01 / ĐANG THEO DÕI" title={`${rows.length} mã`} noPad>
        <StockTable
          rows={rows}
          empty={
            <EmptyState
              title="Watchlist đang trống"
              desc="Bắt đầu từ ngành đang Sóng mạnh, chọn 3–5 mã dẫn dắt để theo dõi hằng ngày."
              action={<button className="btn btn-p" onClick={() => go('sectors')}>Mở Sóng ngành <ArrowRight size={13} /></button>}
            />
          }
        />
      </Panel>
    </>
  );
}

/* ==========================================================================
   7.5 AI WORKSPACE — Hỏi AI · Agents · So sánh mã
   Prototype: dữ liệu tài chính sinh tất định theo mã; engine trả lời theo kịch bản
   (nhận diện mã + ý định câu hỏi) và streaming giả lập. Chưa gọi mô hình thật —
   khi nối backend, thay aiRespond() bằng API trả về cùng cấu trúc {steps, parts, sources}.
   ========================================================================== */

/* ---- 7.5.1 Financial mock (tỷ ₫ / quý) ---- */
/* Series colours for compared tickers — validated (dataviz validator) for CVD + contrast on both
   panel surfaces; deliberately not lime/coral so identity never reads as up/down. */
const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)'];
const FIN_SECTOR = { ck: [1600, 0.3, 15.2], tech: [9000, 0.12, 21], steel: [22000, 0.06, 13.5], kcn: [700, 0.36, 14], chem: [3200, 0.15, 12.5], retail: [30000, 0.04, 17], bank: [12000, 0.34, 8.5], port: [1800, 0.22, 12], oil: [9000, 0.07, 13], re: [6000, 0.18, 16] };
const FIN_TICKER = { HPG: [36500, 0.093], HSG: [9800, 0.031], NKG: [5600, 0.026], FPT: [17100, 0.135], CMG: [2200, 0.065], MWG: [34200, 0.045], VCI: [1150, 0.29], HCM: [980, 0.27], VND: [1320, 0.25], SHS: [620, 0.34], DGC: [2600, 0.27], DCM: [3500, 0.12], DPM: [3700, 0.07], PNJ: [9100, 0.055], STB: [9800, 0.33], KBC: [900, 0.3], SZC: [260, 0.33] };
const FIN_CACHE = {};
const sumR = (a, i, j) => a.slice(i, j).reduce((x, y) => x + y, 0);
function finFor(s) {
  if (FIN_CACHE[s.t]) return FIN_CACHE[s.t];
  const r = rng(hash(s.t) + 911);
  const [sBase, sM, sPE] = FIN_SECTOR[s.sector] || FIN_SECTOR.retail;
  const [base, m] = FIN_TICKER[s.t] || [Math.round(sBase * (0.4 + r())), sM * (0.8 + r() * 0.4)];
  const g = (s.analysts[1] - 52) / 700;
  const quarters = SSI_FIN.quarters;
  let revenue;
  let profit;
  if (s.t === 'SSI') {
    revenue = SSI_FIN.revenue;
    profit = SSI_FIN.profit;
  } else {
    revenue = quarters.map((_, i) => Math.round(base * Math.pow(1 + g, i - 7) * (i === 7 ? 1 : 1 + (r() - 0.5) * 0.07)));
    profit = revenue.map((v, i) => Math.round(v * m * (1 + g * 2.2 * (i - 7)) * (i === 7 ? 1 : 1 + (r() - 0.5) * 0.12)));
  }
  const revTTM = sumR(revenue, 4, 8);
  const profTTM = sumR(profit, 4, 8);
  const fin = s.sector === 'ck' || s.sector === 'bank';
  const pe = s.t === 'SSI' ? 17.8 : +(sPE * (0.72 + r() * 0.56)).toFixed(1);
  const netM = (profit[7] / revenue[7]) * 100;
  // Non-financials: ROE tracks net margin (asset-heavy, thin-margin names stay low); financials: analyst-driven.
  const roe = s.t === 'SSI' ? 12.4 : +clamp(fin ? 9 + (s.analysts[1] - 45) / 3.2 + r() * 4 : 4 + netM * 1.05 + (s.analysts[1] - 50) / 8 + r() * 3, 3.5, 29).toFixed(1);
  const pb = s.t === 'SSI' ? 2.1 : +((pe * roe) / 100).toFixed(2);
  const de = s.sector === 'bank' ? +(8.5 + r() * 3).toFixed(2) : s.sector === 'ck' ? +(1.1 + r() * 0.9).toFixed(2) : +(0.15 + r() * 0.9).toFixed(2);
  const roa = +((roe / (1 + de)) * (fin ? 1 : 1.25)).toFixed(1);
  const grossM = fin ? null : +(netM * 1.5 + 6 + r() * 8).toFixed(1);
  const mcap = Math.round(profTTM * pe);
  const shares = (mcap * 1e9) / (s.price * 1000);
  const equity = Math.round(profTTM / (roe / 100));
  const debt = Math.round(equity * de);
  const assets = Math.round(equity + debt + equity * (fin ? 0.4 : 0.35 + r() * 0.3));
  const cfo = Math.round(profTTM * (0.55 + r() * 0.8));
  const capex = -Math.round(revTTM * ({ steel: 0.08, tech: 0.06, chem: 0.05, oil: 0.07, port: 0.09, kcn: 0.1, retail: 0.02, re: 0.03 }[s.sector] || 0.004));
  const out = {
    quarters, revenue, profit, revTTM, profTTM, fin, pe, pb, roe, roa, de, netM, grossM, mcap, equity, debt, assets, cfo, capex,
    revG: (revTTM / sumR(revenue, 0, 4) - 1) * 100,
    epsG: (profTTM / sumR(profit, 0, 4) - 1) * 100,
    revYoY: (revenue[7] / revenue[3] - 1) * 100,
    profYoY: (profit[7] / profit[3] - 1) * 100,
    netMPrev: (profit[3] / revenue[3]) * 100,
    div: +(0.8 + r() * 4.2).toFixed(1),
    eps: Math.round((profTTM * 1e9) / shares),
    cash: Math.round(assets * (0.05 + r() * 0.1)),
    fcf: cfo + capex,
  };
  FIN_CACHE[s.t] = out;
  return out;
}

const CMP_METRICS = [
  { k: 'revG', l: 'Tăng trưởng doanh thu', hint: '4 quý so với 4 quý trước', fmt: (v) => fmtPct(v, 1), better: 1 },
  { k: 'epsG', l: 'Tăng trưởng LNST', hint: '4 quý so với 4 quý trước', fmt: (v) => fmtPct(v, 1), better: 1 },
  { k: 'grossM', l: 'Biên LN gộp', hint: 'Q3/26', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'netM', l: 'Biên LN ròng', hint: 'Q3/26', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'roe', l: 'ROE', hint: '4 quý gần nhất', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'roa', l: 'ROA', hint: '4 quý gần nhất', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'pe', l: 'P/E', hint: 'thấp hơn = rẻ hơn', fmt: (v) => v.toFixed(1), better: -1 },
  { k: 'pb', l: 'P/B', hint: 'thấp hơn = rẻ hơn', fmt: (v) => v.toFixed(2), better: -1 },
  { k: 'de', l: 'Nợ vay / VCSH', hint: 'thấp hơn = an toàn hơn', fmt: (v) => v.toFixed(2) + '×', better: -1 },
  { k: 'div', l: 'Tỷ suất cổ tức', hint: '12 tháng', fmt: (v) => v.toFixed(1) + '%', better: 1 },
  { k: 'mcap', l: 'Vốn hoá', hint: 'tỷ ₫', fmt: (v) => fmtInt(v), better: 0 },
];
function bestOf(m, fins) {
  if (!m.better || fins.length < 2) return -1;
  let bi = -1;
  fins.forEach((f, i) => {
    const v = f[m.k];
    if (v == null) return;
    if (bi < 0 || (m.better > 0 ? v > fins[bi][m.k] : v < fins[bi][m.k])) bi = i;
  });
  return bi;
}
function compareInsights(list) {
  const fins = list.map(finFor);
  const lead = (k, dir) => fins.reduce((bi, f, i) => (f[k] != null && (fins[bi][k] == null || (dir > 0 ? f[k] > fins[bi][k] : f[k] < fins[bi][k])) ? i : bi), 0);
  const g = lead('epsG', 1);
  const m = lead('netM', 1);
  const v = lead('pe', -1);
  const q = lead('roe', 1);
  const c = list.reduce((bi, s, i) => (s.conv > list[bi].conv ? i : bi), 0);
  const ranked = CMP_METRICS.filter((x) => x.better);
  const wins = list.map((_, i) => ranked.filter((mt) => bestOf(mt, fins) === i).length);
  const top = wins.indexOf(Math.max(...wins));
  const mixed = new Set(list.map((s) => s.sector)).size > 1;
  return {
    fins, wins, top, mixed, total: ranked.length,
    lines: [
      `**Tăng trưởng:** ${list[g].t} dẫn đầu, LNST 4 quý ${fmtPct(fins[g].epsG, 1)} so với 4 quý trước.`,
      `**Chất lượng lợi nhuận:** ${list[q].t} có ROE cao nhất (${fins[q].roe.toFixed(1)}%); ${list[m].t} có biên LN ròng tốt nhất (${fins[m].netM.toFixed(1)}%).`,
      `**Định giá:** ${list[v].t} rẻ nhất theo P/E (${fins[v].pe.toFixed(1)} lần lợi nhuận).`,
      `**Kỹ thuật & dòng tiền:** ${list[c].t} có điểm hội tụ cao nhất (${list[c].conv}/100 · ${VERDICTS[list[c].verdict].label.toLowerCase()}).`,
    ],
    verdict: `${list[top].t} thắng ${wins[top]}/${ranked.length} tiêu chí tài chính. Quyết định hành động vẫn theo Bàn phân tích: ${list.map((s) => `${s.t} ${VERDICTS[s.verdict].label.toLowerCase()}`).join(' · ')}.`,
  };
}

/** Financial-statement line items for the latest quarter (KQKD) / balance sheet (CĐKT) / 4Q cash flow (LCTT). */
function statementRows(f, kind) {
  if (kind === 'is') {
    const rev = f.revenue[7];
    const np = f.profit[7];
    const pbt = np / 0.8;
    const gross = f.grossM == null ? null : (rev * f.grossM) / 100;
    return [
      { l: 'Doanh thu thuần', v: rev, yoy: f.revYoY, strong: true },
      { l: 'Lợi nhuận gộp', v: gross },
      { l: 'Chi phí hoạt động', v: -((gross ?? rev) - pbt) },
      { l: 'Lợi nhuận trước thuế', v: pbt },
      { l: 'Thuế TNDN', v: -(pbt - np) },
      { l: 'Lợi nhuận sau thuế', v: np, yoy: f.profYoY, strong: true },
      { l: 'EPS 4 quý (₫)', v: f.eps, unit: 'vnd' },
    ];
  }
  if (kind === 'bs') {
    return [
      { l: 'Tổng tài sản', v: f.assets, strong: true },
      { l: 'Tiền & tương đương tiền', v: f.cash },
      { l: 'Nợ vay', v: f.debt },
      { l: 'Vốn chủ sở hữu', v: f.equity, strong: true },
      { l: 'Nợ vay / VCSH', v: f.de, unit: 'x' },
      { l: 'VCSH / Tổng tài sản', v: (f.equity / f.assets) * 100, unit: 'pct' },
    ];
  }
  return [
    { l: 'LNST 4 quý', v: f.profTTM },
    { l: 'Dòng tiền HĐKD', v: f.cfo, strong: true },
    { l: 'Chi đầu tư TSCĐ (capex)', v: f.capex },
    { l: 'Dòng tiền tự do', v: f.fcf, strong: true },
    { l: 'Dòng tiền HĐKD / LNST', v: f.cfo / f.profTTM, unit: 'x' },
  ];
}
const fmtCell = (row) => (row.v == null ? '—' : row.unit === 'x' ? row.v.toFixed(2) + '×' : row.unit === 'pct' ? row.v.toFixed(1) + '%' : fmtInt(row.v));

/* ---- 7.5.2 AI response engine (scripted) ---- */
const AI_SUGGEST = [
  { k: 'PHÂN TÍCH MÃ', q: 'Phân tích SSI sau phiên breakout' },
  { k: 'SO SÁNH', q: 'So sánh HPG, HSG và NKG' },
  { k: 'BÁO CÁO TÀI CHÍNH', q: 'Tóm tắt BCTC quý 3 của FPT' },
  { k: 'THỊ TRƯỜNG', q: 'Ngành nào đang dẫn sóng tuần này?' },
  { k: 'RỦI RO', q: 'Rủi ro lớn nhất của DCM là gì?' },
  { k: 'SO SÁNH', q: 'SSI hay VCI đáng mua hơn?' },
];
const AI_THREADS_INIT = [
  { id: 'th1', title: 'Phân tích SSI sau phiên breakout', when: 'Hôm nay', msgs: [{ role: 'user', text: 'Phân tích SSI sau phiên breakout' }, { role: 'ai', q: 'Phân tích SSI sau phiên breakout', mode: 'fast', done: true }] },
  { id: 'th2', title: 'So sánh HPG, HSG và NKG', when: 'Hôm qua', msgs: [{ role: 'user', text: 'So sánh HPG, HSG và NKG' }, { role: 'ai', q: 'So sánh HPG, HSG và NKG', mode: 'fast', done: true }] },
  { id: 'th3', title: 'Ngành nào đang dẫn sóng tuần này?', when: '05/11', msgs: [{ role: 'user', text: 'Ngành nào đang dẫn sóng tuần này?' }, { role: 'ai', q: 'Ngành nào đang dẫn sóng tuần này?', mode: 'fast', done: true }] },
];
const AI_FREE_LIMIT = 10;

function aiTickers(text) {
  const up = text.toUpperCase();
  return [...new Set((up.match(/\b[A-Z]{3}\b/g) || []).filter((x) => STOCK_MAP[x]))];
}
const topPeers = (s, n = 2) => STOCKS.filter((x) => x.sector === s.sector && x.t !== s.t).sort((a, b) => b.conv - a.conv).slice(0, n);

function aiRespond(q, tier, mode) {
  const n = norm(q);
  const ts = aiTickers(q);
  const deep = mode === 'deep';
  const S = (t) => STOCK_MAP[t];
  let intent = 'help';
  if (ts.length >= 2 || (ts.length && /so sanh|doi chieu| vs |hay hon|nen chon/.test(' ' + n + ' '))) intent = 'compare';
  else if (ts.length && /bctc|bao cao|tai chinh|doanh thu|loi nhuan|ket qua kinh doanh|quy \d|quy\d|bien loi/.test(n)) intent = 'fin';
  else if (ts.length && /rui ro|nguy co|dung lo|beta/.test(n)) intent = 'risk';
  else if (ts.length) intent = 'stock';
  else if (/thi truong|vnindex|nganh|song|dong tien|vi mo|khoi ngoai/.test(n)) intent = 'market';

  if (intent === 'compare') {
    const base = ts.length >= 2 ? ts.slice(0, 4) : [ts[0], ...topPeers(S(ts[0])).map((x) => x.t)];
    const list = base.map(S);
    const ins = compareInsights(list);
    return {
      intent, tickers: base, agents: ['fund', 'tech', 'flow'],
      steps: [`Nhận diện ${list.length} mã: ${base.join(', ')}`, 'Tải BCTC hợp nhất 8 quý cho từng mã', 'Chuẩn hoá chỉ tiêu, tính 4 quý & cùng kỳ', 'Lấy điểm 6 nhà phân tích cho từng mã', `Xếp hạng theo ${ins.total} tiêu chí`, ...(deep ? ['Đối chiếu kế hoạch kinh doanh 2026 & tiến độ', 'Kiểm tra khoản bất thường trong thuyết minh'] : [])],
      parts: [
        { type: 'p', text: `Mình đặt **${base.join(' · ')}** cạnh nhau theo tăng trưởng, chất lượng lợi nhuận, định giá và tín hiệu dòng tiền. Số liệu quý gần nhất là Q3/2026. [1]` },
        { type: 'cmp', ts: base },
        { type: 'list', items: ins.lines },
        ...(ins.mixed ? [{ type: 'note', text: 'Các mã khác ngành — so sánh định giá và đòn bẩy chỉ mang tính tham khảo.' }] : []),
        ...(deep ? [{ type: 'p', text: `**Chuyên sâu:** ${list[ins.top].t} đã hoàn thành ${68 + (hash(list[ins.top].t) % 25)}% kế hoạch LNST 2026 sau 3 quý; chưa thấy khoản lợi nhuận bất thường đáng kể trong thuyết minh. [2]` }] : []),
        { type: 'p', text: `**Tổng hợp:** ${ins.verdict}` },
        { type: 'cta', label: 'Mở bảng so sánh đầy đủ', page: 'compare', param: base.join(',') },
      ],
      sources: [{ l: 'BCTC hợp nhất Q3/2026', sub: base.join(', ') + ' · công bố 20/10–04/11' }, { l: 'Kế hoạch ĐHCĐ 2026', sub: 'Nghị quyết đã công bố' }, { l: 'Bàn phân tích Horsemoon', sub: 'Điểm 6 nhà phân tích · 14:05' }],
      follow: [`Tóm tắt BCTC quý 3 của ${list[ins.top].t}`, `Phân tích ${list[ins.top].t}`, `Rủi ro lớn nhất của ${list[ins.top].t} là gì?`],
    };
  }

  if (intent === 'fin') {
    const s = S(ts[0]);
    const f = finFor(s);
    const sec = SECTOR_MAP[s.sector];
    const cq = f.cfo / f.profTTM;
    const peers = topPeers(s);
    return {
      intent, tickers: [s.t], agents: ['fund'],
      steps: [`Tải BCTC hợp nhất 8 quý · ${s.t}`, 'Chuẩn hoá chỉ tiêu theo chuẩn mực VAS', 'Tính tăng trưởng cùng kỳ & 4 quý', `So với trung vị ngành ${sec.name}`, 'Kiểm tra chất lượng dòng tiền', ...(deep ? ['Đọc thuyết minh: phải thu, tồn kho, dự phòng'] : [])],
      parts: [
        { type: 'p', text: `Quý 3/2026, **${s.t}** đạt doanh thu **${fmtInt(f.revenue[7])} tỷ ₫** (${fmtPct(f.revYoY, 1)} so với cùng kỳ) và LNST **${fmtInt(f.profit[7])} tỷ ₫** (${fmtPct(f.profYoY, 1)}). [1]` },
        { type: 'fin', t: s.t },
        { type: 'h', text: 'Điểm chính' },
        {
          type: 'list',
          items: [
            `Biên LN ròng ${f.netM.toFixed(1)}% — ${f.netM >= f.netMPrev ? 'mở rộng' : 'thu hẹp'} so với ${f.netMPrev.toFixed(1)}% cùng kỳ.`,
            `LNST 4 quý gần nhất ${fmtInt(f.profTTM)} tỷ ₫, ${fmtPct(f.epsG, 1)} so với 4 quý trước.`,
            `ROE ${f.roe.toFixed(1)}% · P/E ${f.pe.toFixed(1)} (ngành ${FIN_SECTOR[s.sector][2]}) · P/B ${f.pb.toFixed(2)}. [2]`,
            `Dòng tiền HĐKD 4 quý ${fmtInt(f.cfo)} tỷ = ${cq.toFixed(2)}× LNST — ${cq >= 1 ? 'lợi nhuận được hậu thuẫn bằng tiền thật.' : cq >= 0.7 ? 'chấp nhận được, cần theo dõi khoản phải thu.' : 'thấp: một phần lợi nhuận chưa thu về tiền.'}`,
            f.fin ? `Đòn bẩy (nợ vay / VCSH) ${f.de.toFixed(2)}× — đặc thù của doanh nghiệp tài chính.` : `Nợ vay / VCSH ${f.de.toFixed(2)}× — ${f.de < 0.6 ? 'an toàn' : 'cần theo dõi chi phí lãi vay'}.`,
          ],
        },
        ...(deep ? [{ type: 'p', text: `**Chuyên sâu:** khoản phải thu tăng ${(4 + (hash(s.t) % 9)).toFixed(0)}% so với đầu năm, chậm hơn tốc độ tăng doanh thu — chưa có dấu hiệu nới tín dụng để đẩy doanh số. [3]` }] : []),
        { type: 'p', text: `**Nhận định:** ${f.epsG >= 15 ? 'Tăng trưởng lợi nhuận mạnh và khá đều' : f.epsG >= 0 ? 'Tăng trưởng lợi nhuận ở mức vừa phải' : 'Lợi nhuận đang đi lùi'}; ${f.pe < FIN_SECTOR[s.sector][2] ? 'định giá thấp hơn trung vị ngành.' : 'định giá đã cao hơn trung vị ngành, biên an toàn mỏng.'}` },
        { type: 'cta', label: `So sánh ${s.t} với ${peers.map((p) => p.t).join(', ')}`, page: 'compare', param: [s.t, ...peers.map((p) => p.t)].join(',') },
      ],
      sources: [{ l: `BCTC hợp nhất Q3/2026 · ${s.t}`, sub: 'Công bố 04/11/2026' }, { l: `Trung vị ngành ${sec.name}`, sub: `${STOCKS.filter((x) => x.sector === s.sector).length} doanh nghiệp` }, { l: 'Thuyết minh BCTC', sub: 'Mục 5–9' }],
      follow: [`Phân tích ${s.t}`, `So sánh ${s.t} với ${peers[0]?.t || 'SSI'}`, `Rủi ro lớn nhất của ${s.t} là gì?`],
    };
  }

  if (intent === 'risk') {
    const s = S(ts[0]);
    const rk = analystTextFor(s, 5);
    const lead = leadFor(s);
    const plan = planFor(s);
    return {
      intent, tickers: [s.t], agents: ['risk', 'news'],
      steps: [`Nhận diện mã ${s.t}`, 'Nhà phân tích Rủi ro: beta, biến động, sự kiện', 'Nhà phân tích Tin tức: sự kiện doanh nghiệp 30 ngày', 'Đối chiếu điều kiện sai của luận điểm'],
      parts: [
        { type: 'p', text: `Điểm rủi ro của **${s.t}** là **${s.analysts[5]}/100** (càng cao càng an toàn). ${rk.summary} [1]` },
        { type: 'list', items: rk.points },
        { type: 'p', text: `**Luận điểm sai khi:** ${lead.invalid}` },
        tier === 'free' ? { type: 'lock', text: `Mức dừng lỗ và tỷ trọng gợi ý cho ${s.t} thuộc gói Pro.` } : { type: 'p', text: `**Kỷ luật:** dừng lỗ ${fmtP(plan.stop)} (${fmtPct(plan.stopPct, 1)}), tỷ trọng tối đa ${plan.size}% danh mục. [2]` },
        { type: 'cta', label: `Mở ${s.t} để đặt cảnh báo`, page: 'stock', param: s.t },
      ],
      sources: [{ l: `Nhà phân tích Rủi ro · ${s.t}`, sub: 'Beta 250 phiên, biến động 20 phiên' }, { l: `Kế hoạch giao dịch · ${s.t}`, sub: 'Mô hình pivot & ATR' }],
      follow: [`Phân tích ${s.t}`, `Tóm tắt BCTC quý 3 của ${s.t}`],
    };
  }

  if (intent === 'stock') {
    const s = S(ts[0]);
    const sec = SECTOR_MAP[s.sector];
    const lead = leadFor(s);
    const plan = planFor(s);
    const f = finFor(s);
    const peer = topPeers(s, 1)[0];
    return {
      intent, tickers: [s.t], agents: [...ANALYSTS.map((a) => a.key), 'lead'],
      steps: [`Nhận diện mã ${s.t} · ${s.name}`, 'Tải 1.250 phiên giá & khối lượng', ...ANALYSTS.map((a) => `${a.role} chấm điểm`), 'Trưởng phân tích tổng hợp, đối chiếu bất đồng', ...(deep ? ['Đọc BCTC 5 năm & thuyết minh', 'Đối chiếu nghị quyết ĐHCĐ 2026'] : [])],
      parts: [
        { type: 'p', text: `**${s.t}** đang ở giai đoạn **${s.stage}**; ngành ${sec.name} ở pha **${PHASES[sec.phase].label}** (điểm ${sec.score}). Kết luận hiện tại: **${VERDICTS[s.verdict].label}**, điểm hội tụ ${s.conv}/100. [1]` },
        { type: 'scores', t: s.t },
        { type: 'p', text: lead.summary },
        { type: 'h', text: 'Luận điểm chính' },
        { type: 'list', items: lead.thesis },
        ...(lead.disagreements.length ? [{ type: 'h', text: 'Điểm còn bất đồng' }, { type: 'list', items: lead.disagreements.map((d) => `**${d.who}** — ${d.text}`) }] : []),
        { type: 'p', text: `**Luận điểm sai khi:** ${lead.invalid}` },
        tier === 'free' ? { type: 'lock', text: `Vùng mua, dừng lỗ và mục tiêu giá cho ${s.t} thuộc gói Pro.` } : { type: 'p', text: `**Kế hoạch tham khảo:** vùng mua ${fmtP(plan.zoneLo)}–${fmtP(plan.zoneHi)}, dừng lỗ ${fmtP(plan.stop)} (${fmtPct(plan.stopPct, 1)}), mục tiêu ${fmtP(plan.t1)} / ${fmtP(plan.t2)}, R:R ${plan.rr}. [2]` },
        ...(deep ? [{ type: 'p', text: `**Chuyên sâu — cơ bản:** LNST 4 quý ${fmtPct(f.epsG, 1)}, ROE ${f.roe.toFixed(1)}%, P/E ${f.pe.toFixed(1)} so với trung vị ngành ${FIN_SECTOR[s.sector][2]}. [3]` }] : []),
        { type: 'stock', t: s.t },
      ],
      sources: [{ l: `Bàn phân tích Horsemoon · ${s.t}`, sub: '6 nhà phân tích · cập nhật 14:05' }, { l: `Kế hoạch giao dịch · ${s.t}`, sub: 'Mô hình pivot & ATR' }, { l: `BCTC hợp nhất Q3/2026 · ${s.t}`, sub: 'Công bố 04/11' }],
      follow: [`So sánh ${s.t} với ${peer?.t || 'SSI'}`, `Tóm tắt BCTC quý 3 của ${s.t}`, `Rủi ro lớn nhất của ${s.t} là gì?`],
    };
  }

  if (intent === 'market') {
    const ranked = [...SECTORS].sort((a, b) => b.score - a.score);
    const leaders = (sec) => STOCKS.filter((x) => x.sector === sec.id).sort((a, b) => b.conv - a.conv).slice(0, 3).map((x) => x.t);
    return {
      intent, tickers: [], agents: ['macro', 'flow'],
      steps: ['Đọc chế độ thị trường & độ rộng', 'Xoay vòng ngành trên RRG · 10 ngành', 'Dòng tiền khối ngoại & tự doanh theo ngành', 'Lọc mã dẫn dắt trong ngành mạnh'],
      parts: [
        { type: 'p', text: `Thị trường ở chế độ **${REGIME.state}** (${REGIME.since}), tỷ trọng cổ phiếu gợi ý tối đa **${REGIME.exposure}%**. ${BREADTH.aboveMA50}% cổ phiếu nằm trên MA50 — dòng tiền đang lan toả. [1]` },
        { type: 'sectors' },
        { type: 'h', text: 'Ngành dẫn sóng' },
        { type: 'list', items: ranked.slice(0, 3).map((x) => `**${x.name}** — điểm ${x.score} (${fmtSigned(x.delta)} tuần), pha ${PHASES[x.phase].label}, khối ngoại ${fmtSigned(x.foreign, ' tỷ')}. Mã dẫn dắt: ${leaders(x).join(', ') || '—'}.`) },
        { type: 'p', text: `**Nên tránh:** ${ranked.slice(-2).map((x) => `${x.name} (điểm ${x.score}, ${PHASES[x.phase].label.toLowerCase()})`).join(' và ')} — chưa có nền giá, khối ngoại vẫn bán ròng. [2]` },
        { type: 'cta', label: 'Mở Sóng ngành', page: 'sectors' },
      ],
      sources: [{ l: 'Chế độ thị trường Horsemoon', sub: REGIME.since }, { l: 'RRG ngành · tuần 45', sub: 'RS-Ratio & RS-Momentum' }, { l: 'Dòng tiền khối ngoại & tự doanh', sub: 'Phiên 07/11' }],
      follow: ['Phân tích SSI', 'So sánh HPG, HSG và NKG', 'Tóm tắt BCTC quý 3 của DGC'],
    };
  }

  return {
    intent, tickers: [], agents: [],
    steps: ['Phân tích câu hỏi'],
    parts: [
      { type: 'p', text: 'Mình chưa nhận ra mã cổ phiếu trong câu hỏi. Gõ mã (ví dụ **SSI**, **HPG**) hoặc dùng **@** để chọn mã. Một vài việc mình làm tốt:' },
      { type: 'list', items: ['Phân tích một mã bằng 6 nhà phân tích và kết luận của trưởng phân tích.', 'So sánh 2–4 mã theo tăng trưởng, biên lợi nhuận, định giá, dòng tiền.', 'Tóm tắt BCTC quý: kết quả, chất lượng lợi nhuận, dòng tiền.', 'Đọc thị trường: chế độ, ngành dẫn sóng, ngành nên tránh.'] },
    ],
    sources: [],
    follow: AI_SUGGEST.slice(0, 3).map((x) => x.q),
  };
}

const partCost = (p) => (p.type === 'p' || p.type === 'h' || p.type === 'note' || p.type === 'lock' ? p.text.length : p.type === 'list' ? p.items.join('').length : 80);
const respCost = (resp) => resp.parts.reduce((a, p) => a + partCost(p), 0);

/** Inline renderer: **bold** and [n] citations. Tolerates half-typed markup while streaming. */
function RichText({ text }) {
  return text.split(/(\*\*[^*]+\*\*|\[\d\])/g).map((seg, i) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) return <strong key={i} className="font-medium c-fg">{seg.slice(2, -2)}</strong>;
    if (/^\[\d\]$/.test(seg)) return <sup key={i} className="num text-[9px] c-lime px-[3px] ml-[1px] bd" style={{ borderColor: mix('var(--lime)', 40) }}>{seg.slice(1, -1)}</sup>;
    return <React.Fragment key={i}>{seg.replace(/\*\*/g, '')}</React.Fragment>;
  });
}

/* ---- 7.5.3 Charts & blocks ---- */
function niceStep(span, n) {
  const raw = span / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}

/** Multi-series line chart: one shared y-axis, 2px lines, end markers with surface ring,
    de-collided direct labels, crosshair tooltip on hover/focus (← → keys). */
function MultiLineChart({ labels, series, height = 280, fmt = (v) => v.toFixed(0), baseline, unit = '' }) {
  const [ref, w] = useMeasure();
  const [hi, setHi] = useState(null);
  const pad = { l: 46, r: 64, t: 16, b: 28 };
  const all = series.flatMap((s) => s.values);
  let lo = Math.min(...all, baseline ?? Infinity);
  let top = Math.max(...all, baseline ?? -Infinity);
  const span0 = top - lo || 1;
  lo -= span0 * 0.08;
  top += span0 * 0.08;
  const step = niceStep(top - lo, 4);
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= top; v += step) ticks.push(+v.toFixed(6));
  const iw = Math.max(10, w - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const n = labels.length;
  const X = (i) => pad.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
  const Y = (v) => pad.t + ih - ((v - lo) / (top - lo)) * ih;
  const ends = series.map((s) => ({ key: s.key, y: Y(s.values[n - 1]), label: s.label })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    setHi(clamp(Math.round(((mx - pad.l) / iw) * (n - 1)), 0, n - 1));
  };
  const rows = hi == null ? [] : series.map((s) => ({ ...s, v: s.values[hi] })).sort((a, b) => b.v - a.v);
  return (
    <div ref={ref} className="relative select-none">
      {w > 0 && (
        <svg
          width={w}
          height={height}
          role="img"
          tabIndex={0}
          aria-label={`Biểu đồ ${series.length} đường, ${labels[0]} đến ${labels[n - 1]}. Dùng phím mũi tên để xem từng kỳ.`}
          onMouseMove={onMove}
          onMouseLeave={() => setHi(null)}
          onBlur={() => setHi(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') setHi((h) => (h == null ? 0 : Math.min(n - 1, h + 1)));
            if (e.key === 'ArrowLeft') setHi((h) => (h == null ? n - 1 : Math.max(0, h - 1)));
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + iw} y1={Y(t)} y2={Y(t)} stroke={`rgba(${T.hl},${t === baseline ? 0.28 : 0.07})`} strokeDasharray={t === baseline ? '3 3' : undefined} />
              <text x={pad.l - 8} y={Y(t) + 3} textAnchor="end" className="tick">{fmt(t)}</text>
            </g>
          ))}
          {labels.map((l, i) => {
            const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 58))));
            if (i % every && i !== n - 1) return null;
            if (i !== n - 1 && n - 1 - i < every * 0.6) return null;
            return <text key={l + i} x={X(i)} y={height - 8} textAnchor="middle" className="tick">{l}</text>;
          })}
          {hi != null && <line x1={X(hi)} x2={X(hi)} y1={pad.t} y2={pad.t + ih} stroke={`rgba(${T.hl},.28)`} />}
          {series.map((s) => (
            <path key={s.key} d={s.values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('')} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {series.map((s) => (
            <circle key={s.key} cx={X(hi ?? n - 1)} cy={Y(s.values[hi ?? n - 1])} r={4} fill={s.color} stroke="var(--panel)" strokeWidth={2} />
          ))}
          {ends.map((e) => (
            <text key={e.key} x={pad.l + iw + 10} y={e.y + 3.5} className="f-mono" style={{ fontSize: 10.5, fill: 'var(--foreground)' }}>{e.label}</text>
          ))}
        </svg>
      )}
      {hi != null && (
        <div className="absolute pointer-events-none bg-pop bd px-3 py-2 z-10 min-w-[150px]" style={{ top: 8, left: clamp(X(hi) + 12, 0, Math.max(0, w - 170)) }}>
          <div className="f-mono text-[10px] c-subtle mb-1">{labels[hi]}</div>
          {rows.map((r) => (
            <div key={r.key} className="flex items-center gap-2 text-[12px] leading-[1.6]">
              <span aria-hidden className="w-3 h-[2px]" style={{ background: r.color }} />
              <span className="f-mono">{r.label}</span>
              <span className="num ml-auto pl-3">{fmt(r.v)}{unit}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SeriesKey({ items }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Chú giải">
      {items.map((it) => (
        <span key={it.key} className="inline-flex items-center gap-1.5 f-mono text-[11px]">
          <span aria-hidden className="w-3.5 h-[3px]" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

function MetricTable({ list, colors, compact }) {
  const fins = list.map(finFor);
  const metrics = compact ? CMP_METRICS.filter((m) => ['epsG', 'netM', 'roe', 'pe', 'pb', 'de'].includes(m.k)) : CMP_METRICS;
  return (
    <div className="overflow-x-auto scroll-thin">
      <table className="tbl">
        <thead>
          <tr>
            <th>Chỉ tiêu</th>
            {list.map((s, i) => (
              <th key={s.t} className="r">
                <span className="inline-flex items-center gap-1.5 justify-end">
                  <span aria-hidden className="w-2.5 h-2.5" style={{ background: colors[i] }} />
                  <span className="c-fg">{s.t}</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => {
            const b = bestOf(m, fins);
            return (
              <tr key={m.k} className="row-h">
                <td>
                  <div className="text-[12.5px]">{m.l}</div>
                  {!compact && <div className="f-mono text-[9.5px] c-subtle">{m.hint}</div>}
                </td>
                {fins.map((f, i) => {
                  const v = f[m.k];
                  return (
                    <td key={i} className="r">
                      <span className={cx('num', b === i ? 'c-fg font-medium' : 'c-muted')} style={m.k.endsWith('G') && v != null ? { color: toneColor(v) } : undefined}>{v == null ? '—' : m.fmt(v)}</span>
                      {b === i && <span className="block f-mono text-[9px] c-lime tracking-[0.08em]">▲ TỐT NHẤT</span>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---- 7.5.4 Message blocks ---- */
function AIBlock({ p }) {
  const { go, live } = useApp();
  if (p.type === 'p') return <p className="text-[14px] leading-[1.7] c-muted"><RichText text={p.text} /></p>;
  if (p.type === 'h') return <div className="eyebrow pt-2">{p.text}</div>;
  if (p.type === 'note') return <p className="f-mono text-[11px] c-gold flex items-start gap-1.5"><AlertTriangle size={12} className="mt-[2px] shrink-0" /> {p.text}</p>;
  if (p.type === 'list')
    return (
      <ul className="space-y-2">
        {p.items.map((it, i) => (
          <li key={i} className="grid grid-cols-[16px_1fr] gap-1 text-[13.5px] leading-[1.65] c-muted">
            <span className="c-lime num text-[11px] pt-[3px]">—</span>
            <span><RichText text={it} /></span>
          </li>
        ))}
      </ul>
    );
  if (p.type === 'lock') return <Locked variant="block" rows={1} cols={3} benefit={p.text} minH={130} />;
  if (p.type === 'cta')
    return (
      <div>
        <button className="btn btn-s btn-sm" onClick={() => go(p.page, p.param || null)}>{p.label} <ArrowRight size={12} /></button>
      </div>
    );
  if (p.type === 'scores') {
    const s = STOCK_MAP[p.t];
    return (
      <div className="bd grid grid-cols-3 sm:grid-cols-6 gap-px" style={{ background: 'var(--line)' }}>
        {ANALYSTS.map((a, i) => (
          <div key={a.key} className="bg-panel2 px-2.5 py-2">
            <div className="f-mono text-[9.5px] c-subtle truncate">{a.name}</div>
            <div className="num text-[18px] mt-0.5" style={{ color: scoreColor(s.analysts[i]) }}>{s.analysts[i]}</div>
          </div>
        ))}
      </div>
    );
  }
  if (p.type === 'stock') {
    const s = STOCK_MAP[p.t];
    const lv = live[s.t];
    return (
      <button className="w-full bd bg-panel2 hv-border text-left px-4 py-3 flex items-center gap-4 flex-wrap transition-colors" onClick={() => go('stock', s.t)}>
        <span className="f-head text-[26px] leading-none">{s.t}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] truncate">{s.name}</span>
          <span className="flex gap-1.5 mt-1"><VerdictPill v={s.verdict} size="sm" /><StagePill s={s.stage} size="sm" /></span>
        </span>
        <span className="text-right">
          <span className="num text-[18px] block">{fmtP(lv.p)}</span>
          <Pct v={lv.c} className="text-[11px]" />
        </span>
        <span className="f-mono text-[10.5px] c-lime inline-flex items-center gap-1">Mở phân tích <ArrowUpRight size={12} /></span>
      </button>
    );
  }
  if (p.type === 'cmp') {
    const list = p.ts.map((t) => STOCK_MAP[t]);
    return (
      <div className="bd">
        <MetricTable list={list} colors={SERIES} compact />
      </div>
    );
  }
  if (p.type === 'fin') {
    const f = finFor(STOCK_MAP[p.t]);
    const idx = [3, 4, 5, 6, 7];
    return (
      <div className="bd overflow-x-auto scroll-thin">
        <table className="tbl">
          <thead>
            <tr><th>Tỷ ₫</th>{idx.map((i) => <th key={i} className="r">{f.quarters[i]}</th>)}<th className="r">YoY</th></tr>
          </thead>
          <tbody>
            <tr><td className="c-muted">Doanh thu</td>{idx.map((i) => <td key={i} className="r num">{fmtInt(f.revenue[i])}</td>)}<td className="r"><Pct v={f.revYoY} /></td></tr>
            <tr><td className="c-muted">LNST</td>{idx.map((i) => <td key={i} className="r num">{fmtInt(f.profit[i])}</td>)}<td className="r"><Pct v={f.profYoY} /></td></tr>
            <tr><td className="c-muted">Biên LN ròng</td>{idx.map((i) => <td key={i} className="r num c-muted">{((f.profit[i] / f.revenue[i]) * 100).toFixed(1)}%</td>)}<td className="r num c-subtle">{(f.netM >= f.netMPrev ? '+' : MINUS) + Math.abs(f.netM - f.netMPrev).toFixed(1)} điểm</td></tr>
          </tbody>
        </table>
      </div>
    );
  }
  if (p.type === 'sectors') {
    const ranked = [...SECTORS].sort((a, b) => b.score - a.score).slice(0, 5);
    return (
      <div className="bd">
        {ranked.map((x) => (
          <button key={x.id} onClick={() => go('sectors')} className="w-full flex items-center gap-3 px-3 py-2 bd-b last:border-b-0 row-h text-left">
            <span className="text-[13px] flex-1 truncate">{x.name}</span>
            <PhasePill p={x.phase} size="sm" />
            <ScoreBar value={x.score} size="sm" label={`Điểm ${x.name}`} />
          </button>
        ))}
      </div>
    );
  }
  return null;
}

/** One assistant turn: agent trace → streamed body → sources & actions. */
function AIMessage({ msg, onDone, onAsk, stopSignal }) {
  const { tier } = useApp();
  const resp = useMemo(() => aiRespond(msg.q, tier, msg.mode), [msg.q, msg.mode, tier]);
  const total = respCost(resp);
  const instant = msg.done || prefersReduced();
  const [stepN, setStepN] = useState(instant ? resp.steps.length : 0);
  const [budget, setBudget] = useState(instant ? (msg.cut ?? total) : 0);
  const [traceOpen, setTraceOpen] = useState(!instant);
  const [vote, setVote] = useState(null);
  const [copied, setCopied] = useState(false);
  const budgetRef = useRef(budget);
  budgetRef.current = budget;
  const streaming = !msg.done && !instant;

  useEffect(() => {
    if (!streaming) return;
    if (stepN < resp.steps.length) {
      const t = setTimeout(() => setStepN((x) => x + 1), msg.mode === 'deep' ? 420 : 260);
      return () => clearTimeout(t);
    }
    if (budget < total) {
      const t = setTimeout(() => setBudget((b) => Math.min(total, b + 7)), 16);
      return () => clearTimeout(t);
    }
    setTraceOpen(false);
    onDone?.();
  }, [streaming, stepN, budget, total, resp.steps.length, msg.mode, onDone]);

  useEffect(() => {
    if (instant && !msg.done) onDone?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const firstStop = useRef(stopSignal);
  useEffect(() => {
    if (stopSignal !== firstStop.current && streaming) onDone?.(budgetRef.current);
  }, [stopSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  let rem = budget;
  const shown = [];
  for (const p of resp.parts) {
    if (rem <= 0) break;
    const c = partCost(p);
    if (p.type === 'p' || p.type === 'h' || p.type === 'note') shown.push({ ...p, text: p.text.slice(0, rem) });
    else if (p.type === 'list') {
      let r2 = rem;
      const items = [];
      for (const it of p.items) {
        if (r2 <= 0) break;
        items.push(it.slice(0, r2));
        r2 -= it.length;
      }
      shown.push({ ...p, items });
    } else shown.push(p);
    rem -= c;
  }
  const finished = msg.done || (!streaming && budget >= total);
  const thinking = streaming && stepN < resp.steps.length;
  const usedAgents = resp.agents.map((k) => (k === 'lead' ? 'Trưởng phân tích' : ANALYSTS.find((a) => a.key === k)?.name)).filter(Boolean);

  return (
    <article className="grid grid-cols-[28px_1fr] gap-3" aria-busy={streaming}>
      <span className="w-7 h-7 inline-flex items-center justify-center bg-limefill c-ink mt-0.5" aria-hidden><Sparkles size={14} /></span>
      <div className="min-w-0 space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="f-mono text-[10.5px] tracking-[0.14em] c-lime">HORSEMOON AI</span>
          {msg.mode === 'deep' && <Pill size="sm" color="var(--sky)">Chuyên sâu</Pill>}
          {streaming && <span className="f-mono text-[10px] c-subtle inline-flex items-center gap-1.5"><span className="hm-dot glow-dot w-[6px] h-[6px] inline-block" /> {thinking ? 'Đang suy luận' : 'Đang viết'}</span>}
        </div>
        <div className="bd bg-panel2">
          <button className="w-full flex items-center gap-2 px-3 h-8 f-mono text-[10.5px] c-muted hv-fg" onClick={() => setTraceOpen((o) => !o)} aria-expanded={traceOpen}>
            <Bot size={12} aria-hidden />
            {thinking ? `Bước ${stepN + 1}/${resp.steps.length}: ${resp.steps[stepN]}` : `${resp.steps.length} bước${usedAgents.length ? ` · ${usedAgents.length} agent: ${usedAgents.slice(0, 3).join(', ')}${usedAgents.length > 3 ? '…' : ''}` : ''}`}
            <ChevronDown size={12} className="ml-auto transition-transform" style={{ transform: traceOpen ? 'rotate(180deg)' : 'none' }} />
          </button>
          {traceOpen && (
            <ol className="px-3 pb-2.5 space-y-1">
              {resp.steps.map((st, i) => (
                <li key={i} className={cx('flex items-center gap-2 text-[12px]', i < stepN ? 'c-muted' : i === stepN && streaming ? 'c-fg' : 'c-subtle opacity-60')}>
                  {i < stepN ? <Check size={12} className="c-lime shrink-0" /> : i === stepN && streaming ? <RefreshCw size={11} className="c-gold shrink-0 animate-spin" /> : <Minus size={12} className="shrink-0" />}
                  {st}
                </li>
              ))}
            </ol>
          )}
        </div>
        {!thinking && (
          <div className="space-y-3">
            {shown.map((p, i) => <AIBlock key={i} p={p} />)}
            {streaming && <span aria-hidden className="inline-block w-[7px] h-[14px] bg-lime align-middle animate-pulse" />}
          </div>
        )}
        {msg.cut != null && <p className="f-mono text-[10.5px] c-subtle">Đã dừng theo yêu cầu.</p>}
        {finished && (
          <>
            {resp.sources.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {resp.sources.map((s, i) => (
                  <span key={i} className="bd px-2 py-1 inline-flex items-center gap-1.5 text-[11px] c-muted" title={s.sub}>
                    <span className="num text-[9.5px] c-lime">{i + 1}</span>
                    <FileText size={11} aria-hidden /> {s.l}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-1 flex-wrap">
              <button className="btn btn-g btn-sm" onClick={() => { setCopied(true); setTimeout(() => setCopied(false), 1400); }} aria-label="Sao chép câu trả lời">{copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Đã chép' : 'Chép'}</button>
              <button className={cx('btn btn-g btn-sm', vote === 1 && 'c-lime')} aria-pressed={vote === 1} onClick={() => setVote(vote === 1 ? null : 1)} aria-label="Hữu ích"><ThumbsUp size={12} /></button>
              <button className={cx('btn btn-g btn-sm', vote === -1 && 'c-coral')} aria-pressed={vote === -1} onClick={() => setVote(vote === -1 ? null : -1)} aria-label="Chưa hữu ích"><ThumbsDown size={12} /></button>
              <Disclaimer className="ml-auto" />
            </div>
            {resp.follow.length > 0 && onAsk && (
              <div className="flex flex-wrap gap-1.5">
                {resp.follow.map((f) => (
                  <button key={f} className="bd px-2.5 h-7 text-[12px] c-muted hv-lime hv-border inline-flex items-center gap-1.5 transition-colors" onClick={() => onAsk(f)}>
                    <CornerDownLeft size={11} aria-hidden /> {f}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
}

/* ---- 7.5.5 AI CHAT PAGE ---- */
function AIChat() {
  const app = useApp();
  const { param, tier, go, live, aiThreads: threads, setAiThreads: setThreads, aiUsed, setAiUsed } = app;
  const [activeId, setActiveId] = useState(null);
  const [text, setText] = useState('');
  const [mode, setMode] = useState('fast');
  const [stopSignal, setStopSignal] = useState(0);
  const [attach, setAttach] = useState(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const scrollRef = useRef(null);
  const taRef = useRef(null);
  const sentParam = useRef(false);
  const stick = useRef(true);
  const active = threads.find((t) => t.id === activeId) || null;
  const busy = !!active?.msgs.some((m) => m.role === 'ai' && !m.done);
  const limit = tier === 'free' ? AI_FREE_LIMIT : Infinity;
  const outOfQuota = aiUsed >= limit;

  const send = useCallback(
    (raw) => {
      const q = (raw ?? '').trim();
      if (!q || outOfQuota) return;
      const m = tier === 'free' ? 'fast' : mode;
      const userMsg = { role: 'user', text: q, attach };
      const aiMsg = { role: 'ai', q, mode: m, done: false, key: Date.now() };
      if (active) setThreads((ts) => ts.map((t) => (t.id === active.id ? { ...t, msgs: [...t.msgs, userMsg, aiMsg] } : t)));
      else {
        const id = 'th' + Date.now();
        setActiveId(id);
        setThreads((ts) => [{ id, title: q.length > 44 ? q.slice(0, 42) + '…' : q, when: 'Vừa xong', msgs: [userMsg, aiMsg] }, ...ts]);
      }
      stick.current = true;
      setAiUsed((u) => u + 1);
      setText('');
      setAttach(null);
    },
    [active, attach, mode, outOfQuota, setAiUsed, setThreads, tier],
  );

  useEffect(() => {
    if (param && !sentParam.current) {
      sentParam.current = true;
      send(param);
    }
  }, [param, send]);

  const markDone = useCallback(
    (tid, idx) => (cut) => setThreads((ts) => ts.map((t) => (t.id !== tid ? t : { ...t, msgs: t.msgs.map((m, i) => (i === idx ? { ...m, done: true, cut: typeof cut === 'number' ? cut : undefined } : m)) }))),
    [setThreads],
  );

  // Follow the stream only while the reader is at the bottom; a new question or thread always jumps down.
  useEffect(() => {
    stick.current = true;
  }, [activeId]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stick.current || el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
    stick.current = false;
  });

  // @mention autocomplete on the token under the caret
  const mention = (() => {
    const m = text.match(/@([A-Za-z]{0,3})$/);
    if (!m) return null;
    const nq = norm(m[1]);
    return STOCKS.filter((s) => norm(s.t).startsWith(nq)).slice(0, 6);
  })();
  const pickMention = (t) => {
    setText((x) => x.replace(/@([A-Za-z]{0,3})$/, t + ' '));
    setMentionIdx(0);
    taRef.current?.focus();
  };

  const convTickers = active ? [...new Set(active.msgs.flatMap((m) => (m.role === 'ai' ? aiRespond(m.q, tier, m.mode).tickers : aiTickers(m.text))))] : [];
  const lastAi = active ? [...active.msgs].reverse().find((m) => m.role === 'ai') : null;
  const lastResp = lastAi ? aiRespond(lastAi.q, tier, lastAi.mode) : null;
  const draftTickers = aiTickers(text);

  return (
    <>
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 mb-5">
        <div>
          <div className="eyebrow">14 / HỎI AI</div>
          <h1 className="f-head mt-2 text-[30px] md:text-[38px] leading-none tracking-[-0.06em]">Hỏi về mã, ngành, báo cáo.</h1>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="f-mono text-[10.5px] c-subtle">{tier === 'free' ? `Còn ${Math.max(0, limit - aiUsed)}/${limit} câu hôm nay` : `Gói ${TIERS[tier].name} · không giới hạn`}</span>
          <button className="btn btn-s btn-sm" onClick={() => setActiveId(null)} disabled={!active}><Plus size={12} /> Cuộc mới</button>
        </div>
      </div>

      <div className="grid gap-3 xl:grid-cols-[220px_minmax(0,1fr)_280px]">
        {/* Threads */}
        <nav aria-label="Lịch sử hỏi đáp" className="hidden xl:block hm-panel self-start">
          <div className="px-3 pt-3 pb-2 eyebrow">LỊCH SỬ</div>
          <ul className="pb-2">
            {threads.map((t) => (
              <li key={t.id}>
                <button onClick={() => setActiveId(t.id)} aria-current={t.id === activeId ? 'true' : undefined} className={cx('w-full text-left px-3 py-2 transition-colors', t.id === activeId ? 'c-lime' : 'c-muted hv-fg hv-wash')} style={t.id === activeId ? { background: 'var(--sidebar-accent)', boxShadow: 'inset 2px 0 0 var(--lime)' } : undefined}>
                  <span className="block text-[12.5px] leading-snug line-clamp-2">{t.title}</span>
                  <span className="block f-mono text-[9.5px] c-subtle mt-0.5">{t.when} · {t.msgs.filter((m) => m.role === 'user').length} câu</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* Conversation */}
        <section className="hm-panel flex flex-col min-w-0 h-[calc(100vh-210px)] min-h-[560px]" aria-label="Cuộc trò chuyện">
          <div ref={scrollRef} className="flex-1 overflow-y-auto scroll-thin px-4 md:px-6 py-5" aria-live="polite">
            {!active ? (
              <div className="max-w-[720px] mx-auto pt-4 md:pt-10">
                <span className="w-10 h-10 inline-flex items-center justify-center bg-limefill c-ink" aria-hidden><Sparkles size={18} /></span>
                <h2 className="f-head text-[26px] md:text-[32px] mt-4 leading-tight tracking-[-0.05em]">Hôm nay bạn muốn soi gì?</h2>
                <p className="c-muted text-[13.5px] mt-2 max-w-[56ch]">Mỗi câu trả lời được tổng hợp bởi 6 nhà phân tích và trưởng phân tích, kèm nguồn dữ liệu. Gõ <span className="num c-fg">@</span> để chọn mã.</p>
                <div className="grid sm:grid-cols-2 gap-2 mt-6">
                  {AI_SUGGEST.map((s) => (
                    <button key={s.q} onClick={() => send(s.q)} disabled={outOfQuota} className="bd p-3 text-left hv-border hv-limebg transition-colors group">
                      <div className="f-mono text-[9.5px] tracking-[0.14em] c-subtle">{s.k}</div>
                      <div className="text-[13.5px] mt-1 ghv-lime">{s.q}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="max-w-[760px] mx-auto space-y-7">
                {active.msgs.map((m, i) =>
                  m.role === 'user' ? (
                    <div key={i} className="flex justify-end">
                      <div className="max-w-[85%] bd px-4 py-2.5" style={{ background: 'var(--accent)' }}>
                        <div className="f-mono text-[9.5px] tracking-[0.14em] c-subtle mb-1 text-right">BẠN</div>
                        <p className="text-[14px] leading-relaxed whitespace-pre-wrap">{m.text}</p>
                        {m.attach && <div className="mt-2 f-mono text-[10.5px] c-muted inline-flex items-center gap-1.5"><Paperclip size={11} /> {m.attach}</div>}
                      </div>
                    </div>
                  ) : (
                    <AIMessage key={active.id + i + (m.key || '')} msg={m} onDone={markDone(active.id, i)} onAsk={busy ? null : send} stopSignal={stopSignal} />
                  ),
                )}
              </div>
            )}
          </div>

          {/* Composer */}
          <form
            className="bd-t p-3 md:p-4 relative"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) send(text);
            }}
          >
            {mention && mention.length > 0 && (
              <ul role="listbox" aria-label="Chọn mã" className="absolute bottom-full left-3 mb-1 bg-pop bd w-[300px] z-20">
                {mention.map((s, i) => (
                  <li key={s.t}>
                    <button type="button" role="option" aria-selected={i === mentionIdx} onMouseDown={(e) => { e.preventDefault(); pickMention(s.t); }} className={cx('w-full flex items-center gap-3 px-3 py-2 text-left', i === mentionIdx ? 'hv-limebg' : '')} style={i === mentionIdx ? { background: 'rgba(var(--lime-rgb),.08)' } : undefined}>
                      <span className="num text-[13px] w-10 c-fg">{s.t}</span>
                      <span className="text-[12px] c-muted truncate">{s.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {(draftTickers.length > 0 || attach) && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {draftTickers.map((t) => <Pill key={t} size="sm" color="var(--lime)"><AtSign size={9} /> {t}</Pill>)}
                {attach && (
                  <span className="bd px-2 h-[22px] inline-flex items-center gap-1.5 f-mono text-[10.5px] c-muted">
                    <Paperclip size={10} /> {attach}
                    <button type="button" aria-label="Bỏ tệp đính kèm" onClick={() => setAttach(null)} className="hv-coral"><X size={10} /></button>
                  </span>
                )}
              </div>
            )}
            <label className="sr-only" htmlFor="ai-input">Câu hỏi cho Horsemoon AI</label>
            <textarea
              id="ai-input"
              ref={taRef}
              value={text}
              disabled={outOfQuota}
              onChange={(e) => { setText(e.target.value); setMentionIdx(0); }}
              onKeyDown={(e) => {
                if (mention && mention.length) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIdx((x) => Math.min(mention.length - 1, x + 1)); return; }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIdx((x) => Math.max(0, x - 1)); return; }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(mention[mentionIdx].t); return; }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (!busy) send(text);
                }
              }}
              rows={2}
              placeholder={outOfQuota ? 'Đã hết lượt hỏi hôm nay của gói Free.' : 'Ví dụ: So sánh @HPG với @HSG về biên lợi nhuận…'}
              className="hm-input !h-auto py-2.5 resize-none leading-relaxed text-[14px]"
            />
            <div className="flex items-center gap-2 mt-2 flex-wrap">
              <button type="button" className="btn btn-g btn-sm" onClick={() => { setText((x) => (x && !x.endsWith(' ') ? x + ' @' : x + '@')); taRef.current?.focus(); }} aria-label="Chèn mã cổ phiếu"><AtSign size={12} /> Mã</button>
              <button
                type="button"
                className="btn btn-g btn-sm"
                title={tier === 'free' ? 'Đọc BCTC từ tệp PDF — gói Pro' : 'Đính kèm BCTC (mô phỏng)'}
                onClick={() => (tier === 'free' ? app.setTier('pro') : setAttach(`BCTC_Q3_2026_${draftTickers[0] || 'SSI'}.pdf`))}
              >
                {tier === 'free' ? <Lock size={11} /> : <Paperclip size={12} />} BCTC PDF
              </button>
              <Segmented size="sm" label="Chế độ trả lời" value={tier === 'free' ? 'fast' : mode} onChange={setMode} options={[{ v: 'fast', l: 'Nhanh' }, { v: 'deep', l: 'Chuyên sâu', locked: tier === 'free', lockNote: 'Gói Pro' }]} />
              <span className="ml-auto" />
              {busy ? (
                <button type="button" className="btn btn-s btn-sm" onClick={() => setStopSignal((x) => x + 1)}><CircleStop size={13} /> Dừng</button>
              ) : (
                <button type="submit" className="btn btn-p btn-sm" disabled={!text.trim() || outOfQuota} aria-label="Gửi câu hỏi"><ArrowUp size={13} /> Gửi</button>
              )}
            </div>
            {outOfQuota && (
              <p className="text-[12px] c-muted mt-2">Gói Free có {AI_FREE_LIMIT} câu hỏi mỗi ngày. <button type="button" className="c-lime hover:underline" onClick={() => app.setTier('pro')}>Nâng cấp Pro</button> để hỏi không giới hạn và dùng chế độ Chuyên sâu.</p>
            )}
          </form>
        </section>

        {/* Context rail */}
        <aside className="space-y-3 min-w-0" aria-label="Ngữ cảnh">
          <Panel eyebrow="NGỮ CẢNH" title={convTickers.length ? `${convTickers.length} mã đang bàn` : 'Chưa có mã'} bodyClass="!pt-3">
            {convTickers.length ? (
              <>
                <ul className="-mx-1">
                  {convTickers.map((t) => {
                    const s = STOCK_MAP[t];
                    const lv = live[t];
                    return (
                      <li key={t}>
                        <button className="w-full flex items-center gap-2 px-1 py-1.5 row-h text-left" onClick={() => go('stock', t)}>
                          <span className="num text-[13px] w-10">{t}</span>
                          <VerdictPill v={s.verdict} size="sm" />
                          <span className="ml-auto text-right"><span className="num text-[12px] block">{fmtP(lv.p)}</span><Pct v={lv.c} className="text-[10px]" /></span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {convTickers.length >= 2 && (
                  <button className="btn btn-s btn-sm w-full mt-3" onClick={() => go('compare', convTickers.slice(0, 4).join(','))}><GitCompareArrows size={12} /> So sánh các mã này</button>
                )}
              </>
            ) : (
              <p className="text-[12.5px] c-muted">Mã bạn nhắc tới sẽ hiện ở đây, kèm giá và kết luận mới nhất.</p>
            )}
          </Panel>
          {lastResp && lastResp.sources.length > 0 && (
            <Panel eyebrow="NGUỒN" title="Dữ liệu đã dùng" bodyClass="!pt-3">
              <ol className="space-y-2.5">
                {lastResp.sources.map((s, i) => (
                  <li key={i} className="grid grid-cols-[18px_1fr] gap-1">
                    <span className="num text-[10px] c-lime pt-[2px]">{i + 1}</span>
                    <span><span className="block text-[12.5px]">{s.l}</span><span className="block f-mono text-[10px] c-subtle">{s.sub}</span></span>
                  </li>
                ))}
              </ol>
            </Panel>
          )}
          <Panel eyebrow="AGENTS" title="Đội trả lời" bodyClass="!pt-3" right={<button className="f-mono text-[10px] c-lime hover:underline" onClick={() => go('agents')}>Quản lý</button>}>
            <ul className="space-y-1.5">
              {[{ key: 'lead', name: 'Trưởng phân tích' }, ...ANALYSTS].map((a) => {
                const on = lastResp ? lastResp.agents.includes(a.key) : false;
                return (
                  <li key={a.key} className={cx('flex items-center gap-2 text-[12.5px]', on ? 'c-fg' : 'c-subtle')}>
                    <span aria-hidden className={cx('hm-dot w-[6px] h-[6px] inline-block', on && 'glow-dot')} style={on ? undefined : { background: `rgba(${T.hl},.2)` }} />
                    {a.name}
                    {on && <span className="ml-auto f-mono text-[9.5px] c-lime">đã tham gia</span>}
                  </li>
                );
              })}
            </ul>
          </Panel>
        </aside>
      </div>
    </>
  );
}

/* ---- 7.5.6 AGENTS PAGE ---- */
const AGENT_TPL = [
  { id: 'fin', name: 'Đọc BCTC', icon: FileText, desc: 'Khi doanh nghiệp công bố BCTC: tóm tắt kết quả, so cùng kỳ và kế hoạch, đánh dấu khoản bất thường.', trigger: 'event', when: 'Khi công bố BCTC', tools: ['BCTC', 'Giá'] },
  { id: 'peer', name: 'So sánh ngang hàng', icon: GitCompareArrows, desc: 'Mỗi tuần xếp hạng các mã cùng ngành theo tăng trưởng, biên lợi nhuận và định giá.', trigger: 'schedule', when: 'Thứ Hai 08:00', tools: ['BCTC', 'Giá'] },
  { id: 'news', name: 'Theo dõi tin', icon: Captions, desc: 'Lọc tin tác động cao tới mã của bạn, chấm cảm xúc và mức ảnh hưởng tới luận điểm.', trigger: 'event', when: 'Khi có tin tác động cao', tools: ['Tin tức'] },
  { id: 'thesis', name: 'Gác cổng luận điểm', icon: ShieldCheck, desc: 'Cuối mỗi phiên kiểm tra điều kiện sai trong Nhật ký luận điểm; báo ngay khi bị vi phạm.', trigger: 'schedule', when: 'Mỗi phiên 15:05', tools: ['Giá', 'Nhật ký'] },
  { id: 'flow', name: 'Dòng tiền tổ chức', icon: Activity, desc: 'Phát hiện chuỗi mua/bán ròng bất thường của khối ngoại và tự doanh.', trigger: 'schedule', when: 'Mỗi phiên 15:10', tools: ['Dòng tiền'] },
  { id: 'brief', name: 'Báo cáo sáng', icon: Sun, desc: 'Trước giờ mở cửa: tóm tắt thị trường, ngành dẫn sóng và watchlist, nêu một việc cần làm.', trigger: 'schedule', when: 'T2–T6 08:15', tools: ['Giá', 'Tin tức', 'Dòng tiền'] },
];
const AGENT_TPL_MAP = Object.fromEntries(AGENT_TPL.map((t) => [t.id, t]));
const AGENT_LIMIT = { free: 1, pro: 5, max: 20 };
const AGENTS_INIT = [
  { id: 'a1', tpl: 'brief', name: 'Báo cáo sáng watchlist', goal: 'Tóm tắt VNINDEX, ngành dẫn sóng và các mã trong watchlist; nêu một việc cần làm trong ngày.', tickers: ['SSI', 'HPG', 'DCM', 'FPT'], when: 'T2–T6 08:15', channels: ['Telegram', 'Email'], on: true, runs: 42, last: '08:15 hôm nay', out: 'VNINDEX giữ Uptrend xác nhận; SSI vượt pivot 33.20 với khối lượng 1.81×. Việc trong ngày: chỉ mua SSI trong vùng 33.20–34.85.' },
  { id: 'a2', tpl: 'fin', name: 'Soi BCTC mùa Q3', goal: 'Khi có BCTC: so LNST với cùng kỳ và kế hoạch năm; cảnh báo nếu dòng tiền HĐKD âm 2 quý liên tiếp.', tickers: ['SSI', 'HPG', 'FPT', 'MWG'], when: 'Khi công bố BCTC', channels: ['Push'], on: true, runs: 9, last: '04/11 17:42', out: 'FPT: LNST Q3 +18% so với cùng kỳ, khớp kế hoạch; biên LN gộp mảng Công nghệ giảm 0.6 điểm %.' },
  { id: 'a3', tpl: 'thesis', name: 'Gác cổng luận điểm', goal: 'Kiểm tra điều kiện sai của các luận điểm đang mở trong Nhật ký sau mỗi phiên.', tickers: ['SSI', 'DCM'], when: 'Mỗi phiên 15:05', channels: ['Telegram'], on: true, runs: 31, last: '15:05 06/11', out: 'Cả 2 luận điểm còn hiệu lực. DCM cách điều kiện sai 4.1%.' },
  { id: 'a4', tpl: 'peer', name: 'Xếp hạng nhóm Thép', goal: 'Xếp hạng HPG, HSG, NKG theo tăng trưởng, biên lợi nhuận và định giá mỗi tuần.', tickers: ['HPG', 'HSG', 'NKG'], when: 'Thứ Hai 08:00', channels: ['Email'], on: false, runs: 6, last: '03/11 08:00', out: 'HPG dẫn đầu về biên LN và ROE; NKG rẻ nhất theo P/B nhưng tăng trưởng LNST thấp nhất nhóm.' },
];
const RUNS_INIT = [
  { id: 'r1', time: '14:05', agent: 'a3', trig: 'Sự kiện giá', ms: 3.1, status: 'warn', out: 'SSI vượt pivot 33.20 — luận điểm "breakout có khối lượng" chuyển sang trạng thái kích hoạt. Kiểm tra lại vùng mua trước khi giải ngân.' },
  { id: 'r2', time: '08:15', agent: 'a1', trig: 'Lịch', ms: 6.4, status: 'ok', out: AGENTS_INIT[0].out },
  { id: 'r3', time: '04/11 17:42', agent: 'a2', trig: 'BCTC FPT', ms: 11.8, status: 'ok', out: AGENTS_INIT[1].out },
  { id: 'r4', time: '04/11 17:40', agent: 'a2', trig: 'BCTC MWG', ms: 12.6, status: 'fail', out: 'Không đọc được bảng thuyết minh (tệp PDF dạng ảnh). Đã thử lại 2 lần — cần OCR thủ công.' },
  { id: 'r5', time: '03/11 08:00', agent: 'a4', trig: 'Lịch', ms: 8.2, status: 'ok', out: AGENTS_INIT[3].out },
];
const RUN_STATUS = { ok: { l: 'Hoàn tất', c: 'var(--lime)', icon: CircleCheck }, warn: { l: 'Có cảnh báo', c: 'var(--gold)', icon: AlertTriangle }, fail: { l: 'Lỗi', c: 'var(--coral)', icon: X }, run: { l: 'Đang chạy', c: 'var(--sky)', icon: RefreshCw } };

function agentOutput(a) {
  const list = a.tickers.map((t) => STOCK_MAP[t]).filter(Boolean);
  if (!list.length) return 'Không có mã để xử lý.';
  if (a.tpl === 'peer' && list.length > 1) return compareInsights(list).verdict;
  if (a.tpl === 'fin') {
    const s = list[0];
    const f = finFor(s);
    return `${s.t}: LNST Q3/26 ${fmtInt(f.profit[7])} tỷ (${fmtPct(f.profYoY, 1)} so với cùng kỳ), biên LN ròng ${f.netM.toFixed(1)}%, dòng tiền HĐKD ${(f.cfo / f.profTTM).toFixed(2)}× LNST.`;
  }
  if (a.tpl === 'flow') return `${list.map((s) => `${s.t} ${s.analysts[2] >= 60 ? 'được mua ròng' : 'bị bán ròng'}`).join(' · ')} — chưa có chuỗi bất thường mới.`;
  if (a.tpl === 'thesis') return `${list.length}/${list.length} luận điểm còn hiệu lực. ${list[0].t} cách điều kiện sai ${(((list[0].price - planFor(list[0]).stop) / list[0].price) * 100).toFixed(1)}%.`;
  if (a.tpl === 'news') return `${NEWS.filter((n) => n.tickers.some((t) => a.tickers.includes(t))).length} tin tác động cao trong 24 giờ; không có tin làm đổi luận điểm.`;
  return `${REGIME.state}, tỷ trọng tối đa ${REGIME.exposure}%. ${list.map((s) => `${s.t} ${VERDICTS[s.verdict].label.toLowerCase()}`).join(' · ')}.`;
}

function Switch({ on, onChange, label, disabled }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="w-[34px] h-[18px] bd relative transition-colors shrink-0" style={{ background: on ? 'var(--lime-fill)' : 'transparent', borderColor: on ? 'var(--lime-fill)' : 'var(--input)' }}>
      <span aria-hidden className="absolute top-[2px] w-3 h-3 transition-all" style={{ left: on ? 18 : 2, background: on ? 'var(--ink)' : 'var(--muted-foreground)' }} />
    </button>
  );
}

function AgentDialog({ open, onClose, onSave, tplId }) {
  const { tier } = useApp();
  const [f, setF] = useState(null);
  useEffect(() => {
    if (!open) return;
    const t = AGENT_TPL_MAP[tplId] || AGENT_TPL[0];
    setF({ tpl: t.id, name: t.name, goal: t.desc, tickers: 'SSI, HPG', when: t.when, channels: ['Email'] });
  }, [open, tplId]);
  if (!open || !f) return null;
  const tpl = AGENT_TPL_MAP[f.tpl];
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const tickers = f.tickers.toUpperCase().split(/[\s,]+/).filter(Boolean);
  const bad = tickers.filter((t) => !STOCK_MAP[t]);
  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="AGENT MỚI"
      title="Giao việc cho một agent"
      width={560}
      footer={
        <>
          <button className="btn btn-g" onClick={onClose}>Huỷ</button>
          <button className="btn btn-p" disabled={!f.name.trim() || !tickers.length || bad.length > 0} onClick={() => onSave({ ...f, tickers })}><Check size={13} /> Lưu & bật</button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Mẫu">
          <select className="hm-input" value={f.tpl} onChange={(e) => { const t = AGENT_TPL_MAP[e.target.value]; setF((x) => ({ ...x, tpl: t.id, name: t.name, goal: t.desc, when: t.when })); }}>
            {AGENT_TPL.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Tên agent"><input className="hm-input" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Nhiệm vụ" hint="Viết như giao việc cho một chuyên viên: cần đọc gì, so với gì, khi nào báo.">
          <textarea className="hm-input !h-auto py-2 resize-none leading-relaxed" rows={3} value={f.goal} onChange={(e) => set('goal', e.target.value)} />
        </Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Mã theo dõi" hint={bad.length ? `Không tìm thấy: ${bad.join(', ')}` : `${tickers.length} mã`}>
            <input className="hm-input num" value={f.tickers} onChange={(e) => set('tickers', e.target.value)} aria-invalid={bad.length > 0} />
          </Field>
          <Field label={tpl.trigger === 'event' ? 'Kích hoạt khi' : 'Lịch chạy'}>
            <select className="hm-input" value={f.when} onChange={(e) => set('when', e.target.value)}>
              {[tpl.when, 'T2–T6 08:15', 'Mỗi phiên 15:05', 'Thứ Hai 08:00', 'Khi công bố BCTC', 'Khi có tin tác động cao'].filter((v, i, a) => a.indexOf(v) === i).map((v) => <option key={v}>{v}</option>)}
            </select>
          </Field>
        </div>
        <fieldset>
          <legend className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle">Kênh nhận kết quả</legend>
          <div className="flex flex-wrap gap-3 mt-2">
            {ALL_CHANNELS.map((c) => {
              const allowed = TIERS[tier].channels.includes(c);
              return (
                <label key={c} className={cx('inline-flex items-center gap-2 text-[13px]', !allowed && 'opacity-50')} title={allowed ? undefined : 'Cần nâng cấp gói'}>
                  <input type="checkbox" disabled={!allowed} checked={f.channels.includes(c)} onChange={(e) => set('channels', e.target.checked ? [...f.channels, c] : f.channels.filter((x) => x !== c))} />
                  {c} {!allowed && <Lock size={10} />}
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="bd bg-panel2 px-3 py-2.5 flex items-center gap-2 flex-wrap">
          <span className="f-mono text-[10px] c-subtle">CÔNG CỤ</span>
          {tpl.tools.map((t) => <Pill key={t} size="sm"><Database size={9} /> {t}</Pill>)}
          <span className="text-[11.5px] c-muted ml-auto">Chỉ đọc dữ liệu — agent không đặt lệnh.</span>
        </div>
      </div>
    </Dialog>
  );
}

function AgentsPage() {
  const { tier, setTier, go, agents, setAgents, agentRuns: runs, setAgentRuns: setRuns, clock } = useApp();
  const [dlg, setDlg] = useState(null);
  const [view, setView] = useState(null);
  const limit = AGENT_LIMIT[tier];
  const activeN = agents.filter((a) => a.on).length;
  const watched = new Set(agents.flatMap((a) => a.tickers)).size;
  const now = clock.slice(0, 5);

  const toggle = (a, on) => {
    if (on && activeN >= limit) return;
    setAgents((xs) => xs.map((x) => (x.id === a.id ? { ...x, on } : x)));
  };
  const runNow = (a) => {
    setAgents((xs) => xs.map((x) => (x.id === a.id ? { ...x, running: true } : x)));
    setTimeout(() => {
      const out = agentOutput(a);
      setAgents((xs) => xs.map((x) => (x.id === a.id ? { ...x, running: false, runs: x.runs + 1, last: now + ' hôm nay', out } : x)));
      setRuns((rs) => [{ id: 'r' + Date.now(), time: now, agent: a.id, trig: 'Chạy thủ công', ms: +(2 + Math.random() * 6).toFixed(1), status: 'ok', out }, ...rs]);
    }, prefersReduced() ? 0 : 1600);
  };
  const save = (f) => {
    const id = 'a' + Date.now();
    const a = { id, tpl: f.tpl, name: f.name, goal: f.goal, tickers: f.tickers, when: f.when, channels: f.channels, on: activeN < limit, runs: 0, last: 'Chưa chạy', out: '' };
    setAgents((xs) => [a, ...xs]);
    setDlg(null);
  };
  const agentName = (id) => agents.find((a) => a.id === id)?.name || '—';
  const viewRun = runs.find((r) => r.id === view);

  return (
    <>
      <PageTitle
        eyebrow="15 / AGENTS"
        title="Giao việc, để agent canh."
        desc="Agent đọc giá, BCTC, tin tức và dòng tiền theo lịch hoặc theo sự kiện, rồi gửi kết luận ngắn qua kênh bạn chọn. Agent chỉ đọc dữ liệu — không bao giờ đặt lệnh."
        right={<button className="btn btn-p" onClick={() => setDlg('fin')}><Plus size={13} /> Tạo agent</button>}
      />
      <div className="grid grid-cols-12 gap-3">
        {[
          ['AGENT HOẠT ĐỘNG', `${activeN}`, `/ ${limit} của gói ${TIERS[tier].name}`],
          ['LƯỢT CHẠY HÔM NAY', `${runs.filter((r) => !r.time.includes('/')).length}`, 'lịch + sự kiện + thủ công'],
          ['MÃ ĐANG ĐƯỢC CANH', `${watched}`, 'trên mọi agent'],
          ['CẦN XEM LẠI', `${runs.filter((r) => r.status !== 'ok').length}`, 'cảnh báo hoặc lỗi'],
        ].map(([k, v, sub]) => (
          <div key={k} className="hm-panel col-span-6 lg:col-span-3 p-4">
            <div className="eyebrow">{k}</div>
            <div className="num text-[30px] mt-2 leading-none">{v}</div>
            <div className="f-mono text-[10px] c-subtle mt-1.5">{sub}</div>
          </div>
        ))}

        {activeN >= limit && tier !== 'max' && (
          <div className="col-span-12 bd px-4 py-2.5 flex items-center gap-3 flex-wrap text-[12.5px]" style={{ background: mix(T.gold, 7) }}>
            <Lock size={13} className="c-gold" />
            <span>Gói {TIERS[tier].name} chạy tối đa {limit} agent cùng lúc. Các agent khác được giữ nguyên cấu hình và tạm dừng.</span>
            <button className="btn btn-s btn-sm ml-auto" onClick={() => setTier(tier === 'free' ? 'pro' : 'max')}>Nâng cấp {tier === 'free' ? 'Pro' : 'Max'}</button>
          </div>
        )}

        <div className="col-span-12 grid md:grid-cols-2 gap-3">
          {agents.map((a) => {
            const tpl = AGENT_TPL_MAP[a.tpl];
            const Icon = tpl.icon;
            const st = a.running ? 'run' : a.on ? 'on' : 'off';
            return (
              <article key={a.id} className={cx('hm-panel p-4 md:p-5 flex flex-col gap-3', a.running && 'hm-glow')} aria-label={a.name}>
                <header className="flex items-start gap-3">
                  <span className="w-9 h-9 bd inline-flex items-center justify-center shrink-0" style={{ color: a.on ? 'var(--lime)' : 'var(--subtle)' }}><Icon size={16} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="f-head text-[18px] tracking-[-0.04em] leading-tight">{a.name}</h3>
                      <Pill size="sm" color={st === 'run' ? 'var(--sky)' : st === 'on' ? 'var(--lime)' : 'var(--subtle)'}>{st === 'run' ? 'Đang chạy…' : st === 'on' ? 'Hoạt động' : 'Tạm dừng'}</Pill>
                    </div>
                    <div className="f-mono text-[10px] c-subtle mt-1">{tpl.name} · {a.runs} lượt · lần cuối {a.last}</div>
                  </div>
                  <Switch on={a.on} onChange={(v) => toggle(a, v)} label={`Bật/tắt ${a.name}`} disabled={!a.on && activeN >= limit} />
                </header>
                <p className="text-[13px] c-muted leading-relaxed">{a.goal}</p>
                <dl className="grid grid-cols-[88px_1fr] gap-y-1.5 text-[12px]">
                  <dt className="f-mono text-[10px] c-subtle pt-[2px]">KÍCH HOẠT</dt>
                  <dd className="inline-flex items-center gap-1.5"><CalendarClock size={12} className="c-subtle" /> {a.when}</dd>
                  <dt className="f-mono text-[10px] c-subtle pt-[3px]">MÃ</dt>
                  <dd className="flex flex-wrap gap-1">{a.tickers.map((t) => <button key={t} onClick={() => go('stock', t)} className="num text-[11px] bd px-1.5 py-[1px] hv-lime hv-border">{t}</button>)}</dd>
                  <dt className="f-mono text-[10px] c-subtle pt-[2px]">KÊNH</dt>
                  <dd className="c-muted">{a.channels.join(' · ') || '—'}</dd>
                </dl>
                <div className="bd bg-panel2 px-3 py-2.5 mt-auto">
                  <div className="f-mono text-[9.5px] tracking-[0.14em] c-subtle">KẾT QUẢ GẦN NHẤT</div>
                  {a.running ? <div className="mt-2 space-y-1.5"><Skeleton h={10} /><Skeleton h={10} w="70%" /></div> : <p className="text-[12.5px] mt-1 leading-relaxed">{a.out || 'Chưa có — bấm Chạy ngay để thử.'}</p>}
                </div>
                <div className="flex gap-2 flex-wrap">
                  <button className="btn btn-s btn-sm" disabled={a.running} onClick={() => runNow(a)}><Play size={11} /> Chạy ngay</button>
                  <button className="btn btn-g btn-sm" onClick={() => go('ai', a.tickers.length > 1 ? `So sánh ${a.tickers.slice(0, 4).join(', ')}` : `Phân tích ${a.tickers[0]}`)}><Sparkles size={11} /> Hỏi tiếp trong AI</button>
                </div>
              </article>
            );
          })}
        </div>

        <Panel className="col-span-12" eyebrow="MẪU AGENT" title="Bắt đầu từ một việc quen thuộc">
          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-px bd" style={{ background: 'var(--line)' }}>
            {AGENT_TPL.map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.id} onClick={() => setDlg(t.id)} className="bg-panel p-4 text-left hv-limebg transition-colors group flex gap-3">
                  <Icon size={16} className="c-lime shrink-0 mt-0.5" />
                  <span className="min-w-0">
                    <span className="block text-[14px] ghv-lime">{t.name}</span>
                    <span className="block text-[12px] c-muted mt-1 leading-relaxed">{t.desc}</span>
                    <span className="block f-mono text-[10px] c-subtle mt-2">{t.when} · {t.tools.join(', ')}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel className="col-span-12 xl:col-span-8" eyebrow="NHẬT KÝ CHẠY" title="Agent đã làm gì" noPad>
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead><tr><th>Thời gian</th><th>Agent</th><th>Kích hoạt</th><th>Kết quả</th><th className="r">Thời lượng</th><th>Trạng thái</th></tr></thead>
              <tbody>
                {runs.map((r) => {
                  const st = RUN_STATUS[r.status];
                  const I = st.icon;
                  return (
                    <tr key={r.id} className="row-h cursor-pointer" onClick={() => setView(r.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setView(r.id)}>
                      <td className="num c-muted">{r.time}</td>
                      <td>{agentName(r.agent)}</td>
                      <td className="c-muted">{r.trig}</td>
                      <td className="c-muted max-w-[340px] truncate" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.out}</td>
                      <td className="r num c-muted">{r.ms.toFixed(1)}s</td>
                      <td><span className="inline-flex items-center gap-1.5 f-mono text-[11px]" style={{ color: st.c }}><I size={11} /> {st.l}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="col-span-12 xl:col-span-4" eyebrow="ĐỘI PHÂN TÍCH NỀN" title="Luôn trực, không cần cấu hình">
          <p className="text-[12.5px] c-muted mb-3">Bảy agent nền chấm điểm toàn bộ {fmtInt(TOTAL_TICKERS)} mã, dùng chung cho Bàn phân tích, Hỏi AI và mọi agent của bạn.</p>
          <ul className="space-y-2.5">
            {[{ key: 'lead', name: 'Trưởng phân tích', desc: 'Tổng hợp 6 góc nhìn, nêu bất đồng và điều kiện sai.' }, ...ANALYSTS].map((a) => (
              <li key={a.key} className="grid grid-cols-[10px_1fr] gap-2">
                <span aria-hidden className="hm-dot glow-dot w-[6px] h-[6px] inline-block mt-[7px]" />
                <span><span className="text-[13px]">{a.name}</span><span className="block text-[11.5px] c-subtle leading-snug">{a.desc}</span></span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <AgentDialog open={!!dlg} tplId={dlg} onClose={() => setDlg(null)} onSave={save} />
      <Dialog open={!!viewRun} onClose={() => setView(null)} eyebrow={viewRun ? `${viewRun.time} · ${viewRun.trig}` : ''} title={viewRun ? agentName(viewRun.agent) : ''} width={520}
        footer={viewRun && (
          <>
            <button className="btn btn-g" onClick={() => setView(null)}>Đóng</button>
            <button className="btn btn-p" onClick={() => { const a = agents.find((x) => x.id === viewRun.agent); setView(null); go('ai', a ? `Phân tích ${a.tickers[0]}` : 'Ngành nào đang dẫn sóng tuần này?'); }}><Sparkles size={12} /> Hỏi tiếp trong AI</button>
          </>
        )}
      >
        {viewRun && (
          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 f-mono text-[11px]" style={{ color: RUN_STATUS[viewRun.status].c }}>{React.createElement(RUN_STATUS[viewRun.status].icon, { size: 12 })} {RUN_STATUS[viewRun.status].l} · {viewRun.ms.toFixed(1)}s</span>
            <p className="text-[14px] leading-relaxed">{viewRun.out}</p>
            <Disclaimer />
          </div>
        )}
      </Dialog>
    </>
  );
}

/* ---- 7.5.7 COMPARE PAGE ---- */
const CMP_PRESETS = [
  { l: 'Thép', ts: ['HPG', 'HSG', 'NKG'] },
  { l: 'Chứng khoán', ts: ['SSI', 'VCI', 'HCM', 'VND'] },
  { l: 'Hóa chất', ts: ['DGC', 'DCM', 'DPM'] },
  { l: 'Công nghệ', ts: ['FPT', 'CMG'] },
];
function ComparePage() {
  const { param, tier, setTier, go, live } = useApp();
  const maxN = tier === 'free' ? 2 : 4;
  const [picks, setPicks] = useState(() => {
    const init = (param ? param.split(',') : ['HPG', 'HSG', 'NKG']).filter((t) => STOCK_MAP[t]).slice(0, 4);
    return init.map((t, i) => ({ t, slot: i }));
  });
  const [q, setQ] = useState('');
  const [sugIdx, setSugIdx] = useState(0);
  const [metric, setMetric] = useState('profit');
  const [scale, setScale] = useState('idx');
  const [view, setView] = useState('chart');
  const [stmt, setStmt] = useState('is');
  const [saved, setSaved] = useState(false);

  const shownPicks = picks.slice(0, maxN);
  const list = shownPicks.map((p) => STOCK_MAP[p.t]);
  const colors = shownPicks.map((p) => SERIES[p.slot]);
  const hidden = picks.length - shownPicks.length;
  const fins = list.map(finFor);
  const ins = list.length >= 2 ? compareInsights(list) : null;

  const add = (t) => {
    setPicks((ps) => {
      if (ps.length >= 4 || ps.some((p) => p.t === t)) return ps;
      const used = ps.map((p) => p.slot);
      return [...ps, { t, slot: [0, 1, 2, 3].find((i) => !used.includes(i)) }];
    });
    setQ('');
    setSugIdx(0);
    setSaved(false);
  };
  const remove = (t) => { setPicks((ps) => ps.filter((p) => p.t !== t)); setSaved(false); };
  const sug = q.trim() ? STOCKS.filter((s) => !picks.some((p) => p.t === s.t) && (norm(s.t).startsWith(norm(q)) || norm(s.name).includes(norm(q)))).slice(0, 6) : [];

  const raw = (f) => (metric === 'rev' ? f.revenue : metric === 'profit' ? f.profit : f.profit.map((v, i) => (v / f.revenue[i]) * 100));
  const isMargin = metric === 'margin';
  const useIdx = !isMargin && scale === 'idx';
  const series = list.map((s, i) => {
    const vals = raw(fins[i]);
    return { key: s.t, label: s.t, color: colors[i], values: useIdx ? vals.map((v) => (v / vals[0]) * 100) : vals };
  });
  const fmtAxis = isMargin ? (v) => v.toFixed(0) + '%' : useIdx ? (v) => v.toFixed(0) : (v) => (Math.abs(v) >= 1000 ? fmtInt(v / 1000) + 'k' : fmtInt(v));
  const fmtTip = isMargin ? (v) => v.toFixed(1) + '%' : useIdx ? (v) => v.toFixed(1) : (v) => fmtInt(v) + ' tỷ';
  const metricLabel = { rev: 'Doanh thu', profit: 'LNST', margin: 'Biên LN ròng' }[metric];

  return (
    <>
      <PageTitle
        eyebrow="16 / SO SÁNH MÃ"
        title="Đặt cạnh nhau, thấy khác biệt."
        desc="So sánh tối đa 4 mã theo kết quả kinh doanh, chỉ số tài chính, báo cáo tài chính và điểm của 6 nhà phân tích — AI tóm tắt ai mạnh ở đâu."
        right={
          <>
            <button className="btn btn-s" disabled={list.length < 2} onClick={() => setSaved(true)}>{saved ? <Check size={13} /> : <Save size={13} />} {saved ? 'Đã lưu' : 'Lưu bộ so sánh'}</button>
            <button className="btn btn-p" disabled={list.length < 2} onClick={() => go('ai', `So sánh ${list.map((s) => s.t).join(', ')}`)}><Sparkles size={13} /> Hỏi AI về bộ này</button>
          </>
        }
      />

      <Panel className="mb-3" bodyClass="!py-3">
        <div className="flex items-center gap-2 flex-wrap">
          {picks.map((p, i) => {
            const locked = i >= maxN;
            return (
              <span key={p.t} className={cx('bd inline-flex items-center gap-2 h-9 pl-2 pr-1', locked && 'opacity-50')} title={locked ? 'Mã thứ 3–4 cần gói Pro' : undefined}>
                <span aria-hidden className="w-1 h-5" style={{ background: SERIES[p.slot] }} />
                <span className="num text-[14px]">{p.t}</span>
                {locked && <Lock size={10} className="c-subtle" />}
                <button className="btn btn-g btn-sm !h-7 !px-1.5" onClick={() => remove(p.t)} aria-label={`Bỏ ${p.t}`}><X size={12} /></button>
              </span>
            );
          })}
          {picks.length < 4 && (
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 c-subtle" aria-hidden />
              <input
                value={q}
                onChange={(e) => { setQ(e.target.value); setSugIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setSugIdx((x) => Math.min(sug.length - 1, x + 1)); }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setSugIdx((x) => Math.max(0, x - 1)); }
                  if (e.key === 'Enter' && sug[sugIdx]) add(sug[sugIdx].t);
                }}
                placeholder="Thêm mã…"
                aria-label="Thêm mã để so sánh"
                className="hm-input !h-9 !w-[170px] pl-8 num"
              />
              {sug.length > 0 && (
                <ul role="listbox" className="absolute top-full left-0 mt-1 bg-pop bd w-[290px] z-20">
                  {sug.map((s, i) => (
                    <li key={s.t}>
                      <button role="option" aria-selected={i === sugIdx} onMouseDown={(e) => { e.preventDefault(); add(s.t); }} className="w-full flex items-center gap-3 px-3 py-2 text-left hv-limebg" style={i === sugIdx ? { background: 'rgba(var(--lime-rgb),.08)' } : undefined}>
                        <span className="num text-[13px] w-10">{s.t}</span>
                        <span className="text-[12px] c-muted truncate flex-1">{s.name}</span>
                        <span className="f-mono text-[9.5px] c-subtle">{SECTOR_MAP[s.sector].short}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <span className="hidden lg:block w-px h-6 bd-l mx-1" aria-hidden />
          <span className="f-mono text-[10px] c-subtle">NHANH:</span>
          {CMP_PRESETS.map((pr) => (
            <button key={pr.l} className="btn btn-g btn-sm" onClick={() => { setPicks(pr.ts.map((t, i) => ({ t, slot: i }))); setSaved(false); }}>{pr.l}</button>
          ))}
        </div>
        {hidden > 0 && (
          <p className="text-[12px] c-muted mt-2.5 flex items-center gap-2 flex-wrap">
            <Lock size={11} className="c-gold" /> Gói Free so sánh 2 mã cùng lúc — {hidden} mã đang ẩn.
            <button className="c-lime hover:underline" onClick={() => setTier('pro')}>Nâng cấp Pro để so sánh 4 mã</button>
          </p>
        )}
      </Panel>

      {list.length < 2 ? (
        <Panel>
          <EmptyState title="Chọn ít nhất 2 mã" desc="Thêm mã ở ô phía trên, hoặc chọn nhanh một nhóm ngành." action={<button className="btn btn-p" onClick={() => setPicks(CMP_PRESETS[0].ts.map((t, i) => ({ t, slot: i })))}>So sánh nhóm Thép <ArrowRight size={13} /></button>} />
        </Panel>
      ) : (
        <div className="grid grid-cols-12 gap-3">
          {/* Snapshot */}
          <div className="col-span-12 grid gap-3 grid-cols-1 sm:grid-cols-2 xl:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]" style={{ '--n': list.length }}>
            {list.map((s, i) => {
              const lv = live[s.t];
              const sec = SECTOR_MAP[s.sector];
              return (
                <div key={s.t} className="hm-panel relative">
                  <span aria-hidden className="absolute top-0 inset-x-0 h-[3px]" style={{ background: colors[i] }} />
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="f-head text-[30px] leading-none tracking-[-0.06em]">{s.t}</div>
                        <div className="text-[11.5px] c-muted truncate mt-1">{s.name}</div>
                      </div>
                      <div className="text-right">
                        <Flash value={lv.p} className="num text-[18px] block">{fmtP(lv.p)}</Flash>
                        <Pct v={lv.c} className="text-[11px]" />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-3"><VerdictPill v={s.verdict} size="sm" /><PhasePill p={sec.phase} size="sm" /></div>
                    <div className="flex items-center justify-between mt-3">
                      <span className="f-mono text-[10px] c-subtle">HỘI TỤ</span>
                      <ScoreBar value={s.conv} size="sm" label={`Điểm hội tụ ${s.t}`} />
                    </div>
                    <div className="grid grid-cols-3 gap-px bd mt-3" style={{ background: 'var(--line)' }}>
                      {[['P/E', fins[i].pe.toFixed(1)], ['ROE', fins[i].roe.toFixed(1) + '%'], ['LNST 4Q', fmtPct(fins[i].epsG, 0)]].map(([k, v]) => (
                        <div key={k} className="bg-panel px-2 py-1.5"><div className="f-mono text-[9px] c-subtle">{k}</div><div className="num text-[12.5px]">{v}</div></div>
                      ))}
                    </div>
                    <button className="f-mono text-[10.5px] c-lime inline-flex items-center gap-1 mt-3 hover:underline" onClick={() => go('stock', s.t)}>Mở phân tích <ArrowUpRight size={11} /></button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Trend chart */}
          <Panel
            className="col-span-12 xl:col-span-8"
            eyebrow="01 / KẾT QUẢ KINH DOANH 8 QUÝ"
            title={useIdx ? `${metricLabel} chỉ số hoá (Q4/24 = 100)` : isMargin ? 'Biên lợi nhuận ròng theo quý' : `${metricLabel} theo quý · tỷ ₫`}
            right={
              <>
                <Segmented size="sm" label="Chỉ tiêu" value={metric} onChange={setMetric} options={[{ v: 'rev', l: 'Doanh thu' }, { v: 'profit', l: 'LNST' }, { v: 'margin', l: 'Biên LN' }]} />
                {!isMargin && <Segmented size="sm" label="Thang đo" value={scale} onChange={setScale} options={[{ v: 'idx', l: 'Chỉ số hoá' }, { v: 'abs', l: 'Tỷ ₫' }]} />}
                <Segmented size="sm" label="Kiểu xem" value={view} onChange={setView} options={[{ v: 'chart', l: 'Biểu đồ' }, { v: 'table', l: 'Bảng' }]} />
              </>
            }
          >
            <SeriesKey items={series} />
            <div className="mt-3">
              {view === 'chart' ? (
                <MultiLineChart labels={SSI_FIN.quarters} series={series} height={300} fmt={fmtAxis} baseline={useIdx ? 100 : undefined} />
              ) : (
                <div className="overflow-x-auto scroll-thin">
                  <table className="tbl">
                    <thead><tr><th>{useIdx ? 'Chỉ số' : isMargin ? '%' : 'Tỷ ₫'}</th>{SSI_FIN.quarters.map((q2) => <th key={q2} className="r">{q2}</th>)}</tr></thead>
                    <tbody>{series.map((s) => <tr key={s.key}><td><span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-2.5 h-2.5" style={{ background: s.color }} /><span className="num">{s.key}</span></span></td>{s.values.map((v, i) => <td key={i} className="r num c-muted">{fmtTip(v)}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
            <p className="text-[12px] c-subtle mt-3">{useIdx ? 'Chỉ số hoá đưa các mã có quy mô khác nhau về cùng mốc 100 để so tốc độ tăng trưởng.' : 'Giá trị tuyệt đối — mã quy mô lớn sẽ áp đảo; chuyển sang Chỉ số hoá để so tốc độ.'}</p>
          </Panel>

          {/* AI verdict */}
          <Panel glow className="col-span-12 xl:col-span-4" eyebrow="02 / AI NHẬN ĐỊNH" title={`${list[ins.top].t} nổi bật nhất`} right={<Freshness small />}>
            <div className="flex items-end gap-2 mb-4">
              {list.map((s, i) => (
                <div key={s.t} className="flex-1 min-w-0">
                  <div className="num text-[22px] leading-none">{ins.wins[i]}</div>
                  <div className="h-1.5 mt-2" style={{ background: colors[i], opacity: i === ins.top ? 1 : 0.55, width: `${Math.max(8, (ins.wins[i] / ins.total) * 100)}%` }} />
                  <div className="f-mono text-[10px] c-muted mt-1">{s.t}</div>
                </div>
              ))}
            </div>
            <div className="f-mono text-[10px] c-subtle mb-3">Số tiêu chí dẫn đầu / {ins.total}</div>
            <ul className="space-y-2.5">
              {ins.lines.map((l, i) => (
                <li key={i} className="text-[13px] leading-relaxed c-muted"><RichText text={l} /></li>
              ))}
            </ul>
            {ins.mixed && <p className="f-mono text-[10.5px] c-gold mt-3 flex gap-1.5"><AlertTriangle size={12} className="shrink-0 mt-[1px]" /> Khác ngành — so định giá & đòn bẩy chỉ để tham khảo.</p>}
            <div className="flex gap-2 mt-4 flex-wrap">
              <button className="btn btn-s btn-sm" onClick={() => go('ai', `So sánh ${list.map((s) => s.t).join(', ')}`)}><Sparkles size={12} /> Hỏi sâu hơn</button>
            </div>
            <Disclaimer className="mt-3" />
          </Panel>

          {/* Ratios */}
          <Panel className="col-span-12 xl:col-span-7" eyebrow="03 / CHỈ SỐ TÀI CHÍNH" title="Ai hiệu quả hơn, ai rẻ hơn" noPad>
            <MetricTable list={list} colors={colors} />
          </Panel>

          {/* Analyst scores */}
          <Panel className="col-span-12 xl:col-span-5" eyebrow="04 / 6 NHÀ PHÂN TÍCH" title="Điểm theo từng góc nhìn" noPad>
            <div className="overflow-x-auto scroll-thin">
              <table className="tbl">
                <thead>
                  <tr><th>Góc nhìn</th>{list.map((s, i) => <th key={s.t} className="r"><span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-2.5 h-2.5" style={{ background: colors[i] }} /><span className="c-fg">{s.t}</span></span></th>)}</tr>
                </thead>
                <tbody>
                  {ANALYSTS.map((a, ai) => {
                    const vals = list.map((s) => s.analysts[ai]);
                    const mx = Math.max(...vals);
                    return (
                      <tr key={a.key}>
                        <td className="text-[12.5px]">{a.name}</td>
                        {vals.map((v, i) => (
                          <td key={i} className="r">
                            <span className="num text-[12px] inline-flex items-center justify-center w-[34px] h-[22px]" style={{ background: mix(scoreColor(v), v >= 70 ? 85 : 70), color: 'var(--on-fill)', outline: v === mx && vals.filter((x) => x === mx).length === 1 ? '1px solid var(--foreground)' : undefined, outlineOffset: 1 }}>{v}</span>
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                  <tr>
                    <td className="text-[12.5px] c-fg">Hội tụ</td>
                    {list.map((s) => <td key={s.t} className="r"><span className="num text-[14px]" style={{ color: scoreColor(s.conv) }}>{s.conv}</span></td>)}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="f-mono text-[10px] c-subtle px-4 pb-3 pt-1">Ô có viền = điểm cao nhất của hàng. ≥ 70 mạnh · 45–69 trung tính · &lt; 45 yếu.</p>
          </Panel>

          {/* Financial statements */}
          <Panel
            className="col-span-12"
            eyebrow="05 / BÁO CÁO TÀI CHÍNH"
            title={{ is: 'Kết quả kinh doanh · Q3/2026', bs: 'Cân đối kế toán · 30/09/2026', cf: 'Lưu chuyển tiền tệ · 4 quý gần nhất' }[stmt]}
            right={<Segmented size="sm" label="Báo cáo" value={stmt} onChange={setStmt} options={[{ v: 'is', l: 'KQKD' }, { v: 'bs', l: 'CĐKT', locked: tier === 'free', lockNote: 'Gói Pro' }, { v: 'cf', l: 'LCTT', locked: tier === 'free', lockNote: 'Gói Pro' }]} />}
            noPad
          >
            {tier === 'free' && stmt !== 'is' ? (
              <div className="p-4"><Locked rows={2} cols={4} minH={220} benefit="Cân đối kế toán và lưu chuyển tiền tệ đặt cạnh nhau cho tối đa 4 mã thuộc gói Pro." /></div>
            ) : (
              <div className="overflow-x-auto scroll-thin">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Tỷ ₫</th>
                      {list.map((s, i) => <th key={s.t} className="r"><span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-2.5 h-2.5" style={{ background: colors[i] }} /><span className="c-fg">{s.t}</span></span></th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {statementRows(fins[0], stmt).map((row, ri) => (
                      <tr key={row.l} className="row-h">
                        <td className={row.strong ? 'c-fg' : 'c-muted'}>{row.l}</td>
                        {fins.map((f, i) => {
                          const r2 = statementRows(f, stmt)[ri];
                          return (
                            <td key={i} className="r">
                              <span className={cx('num', row.strong ? 'c-fg' : 'c-muted')}>{fmtCell(r2)}</span>
                              {r2.yoy != null && <Pct v={r2.yoy} className="text-[10.5px] ml-2" />}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="f-mono text-[10px] c-subtle px-4 py-3 bd-t">Nguồn: BCTC hợp nhất đã công bố (dữ liệu mẫu của bản prototype). Doanh nghiệp tài chính không có chỉ tiêu lợi nhuận gộp.</p>
          </Panel>
        </div>
      )}
    </>
  );
}

/* ==========================================================================
   7.8 MARKET & OPPORTUNITY SCREENS — Chiến lược chỉ số · Vĩ mô · Radar mua sớm
   ========================================================================== */
const pivotDist = (s) => (s.price / s.pivot - 1) * 100;
const rsOf = (s) => clamp(Math.round(s.conv * 0.6 + s.early * 0.3 + s.chg * 3 + 5), 1, 99);
const parseNum = (v) => +String(v).replace(/\./g, '').replace(',', '.') || 0;

/* ---- 7.8.1 Index strategy ---- */
const REGIME_LADDER = [
  { k: 'Uptrend xác nhận', lo: 80, hi: 100, pos: '6–8', risk: 1, rule: 'Giải ngân theo điểm mua, ưu tiên ngành Sóng mạnh và Khởi sóng.' },
  { k: 'Uptrend chịu áp lực', lo: 50, hi: 70, pos: '4–5', risk: 0.75, rule: 'Không mở vị thế mới khi ngày phân phối ≥ 4; chốt bớt mã đã chạy xa.' },
  { k: 'Điều chỉnh', lo: 20, hi: 40, pos: '2–3', risk: 0.5, rule: 'Chỉ giữ mã còn trên MA50, chờ ngày follow-through để quay lại.' },
  { k: 'Downtrend', lo: 0, hi: 20, pos: '0–1', risk: 0.25, rule: 'Ưu tiên tiền mặt; theo dõi các mã giữ RS cao để chuẩn bị cho sóng sau.' },
];
const REGIME_SEGS = [
  [0, 52, 'Uptrend xác nhận'],
  [52, 70, 'Uptrend chịu áp lực'],
  [70, 88, 'Điều chỉnh'],
  [88, FTD_IDX, 'Downtrend'],
  [FTD_IDX, 125, 'Uptrend xác nhận'],
];
const DIST_DAYS = [6, 17]; // index (0 = oldest) within the last 25 sessions
const DIST_DATES = tradingDates(25);

/** Recommended sector allocation (% of capital) for the current regime. Shared by Strategy & Portfolio. */
function allocPlan() {
  const exposure = REGIME.exposure;
  const strong = SECTORS.filter((s) => s.phase === 'leading' || s.phase === 'improving').sort((a, b) => b.score - a.score);
  const sum = strong.reduce((a, s) => a + s.score, 0);
  const alloc = strong.map((s) => {
    const w = Math.min(30, (s.score / sum) * exposure);
    const picks = STOCKS.filter((x) => x.sector === s.id && (x.verdict === 'early' || x.verdict === 'entry')).sort((a, b) => b.conv - a.conv).slice(0, 3);
    return { s, w, picks };
  });
  return { alloc, cash: 100 - alloc.reduce((a, x) => a + x.w, 0), exposure };
}

function StrategyPage() {
  const { tier, go } = useApp();
  const [capital, setCapital] = useState('500.000.000');
  const [riskT, setRiskT] = useState('SSI');
  const cap = parseNum(capital);
  const rung = REGIME_LADDER.find((r) => r.k === REGIME.state);
  const { alloc, cash, exposure } = allocPlan();
  const freeRows = 2;
  const rs = STOCK_MAP[riskT] || STOCKS[0];
  const pl = planFor(rs);
  const entry = rs.price;
  const riskAmt = cap * (rung.risk / 100);
  const shares = Math.floor(riskAmt / Math.max(0.01, (entry - pl.stop) * 1000) / 100) * 100;
  const posVal = shares * entry * 1000;
  const posPct = cap ? (posVal / cap) * 100 : 0;
  return (
    <>
      <PageTitle
        eyebrow="03 / INDEX STRATEGY"
        title="Kỷ luật bắt đầu từ tỷ trọng."
        desc="Chế độ thị trường quyết định bạn được phép cầm bao nhiêu cổ phiếu. Từ đó Horsemoon chia vốn theo ngành đang dẫn sóng và tính khối lượng cho từng lệnh theo mức rủi ro cố định."
        right={<Freshness />}
      />
      <div className="grid grid-cols-12 gap-3">
        <Panel glow className="col-span-12 lg:col-span-5" eyebrow="01 / CHẾ ĐỘ HIỆN TẠI" title={REGIME.state} right={<span className="f-mono text-[10.5px] c-subtle">{REGIME.since}</span>}>
          <div className="flex items-end gap-4">
            <div>
              <div className="f-mono text-[10px] c-subtle">TỶ TRỌNG CỔ PHIẾU KHUYẾN NGHỊ</div>
              <div className="num text-[56px] leading-none mt-2 c-lime">{exposure}%</div>
            </div>
            <div className="pb-1.5 text-[12.5px] c-muted">Khung {rung.lo}–{rung.hi}% · {rung.pos} vị thế · rủi ro {rung.risk}% vốn mỗi lệnh</div>
          </div>
          <div className="mt-5 relative h-3 bd" role="img" aria-label={`Tỷ trọng ${exposure}% trên thang 0 đến 100`}>
            {REGIME_LADDER.slice().reverse().map((r) => (
              <span key={r.k} className="absolute inset-y-0" style={{ left: `${r.lo}%`, width: `${r.hi - r.lo}%`, background: mix(REGIMES[r.k], 30) }} />
            ))}
            <span className="absolute -top-1.5 -bottom-1.5 w-[2px]" style={{ left: `${exposure}%`, background: 'var(--foreground)' }} />
          </div>
          <div className="flex justify-between f-mono text-[10px] c-subtle mt-1.5"><span>0%</span><span>50%</span><span>100%</span></div>
          <ul className="mt-5 space-y-3">
            {REGIME.reasons.map((r) => (
              <li key={r.k} className="grid grid-cols-[92px_1fr] gap-3 text-[12.5px]">
                <span className="f-mono c-subtle">{r.k} <span className="c-fg num block text-[15px] mt-0.5">{r.v}</span></span>
                <span className="c-muted leading-relaxed">{r.text}</span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel className="col-span-12 lg:col-span-7" eyebrow="02 / BẬC THANG TỶ TRỌNG" title="Mỗi chế độ, một giới hạn" noPad>
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead>
                <tr><th>Chế độ</th><th className="r">Cổ phiếu</th><th className="r">Vị thế</th><th className="r">Rủi ro/lệnh</th><th>Quy tắc</th></tr>
              </thead>
              <tbody>
                {REGIME_LADDER.map((r) => {
                  const cur = r.k === REGIME.state;
                  return (
                    <tr key={r.k} style={cur ? { background: 'var(--sidebar-accent)' } : undefined} aria-current={cur ? 'true' : undefined}>
                      <td>
                        <span className="inline-flex items-center gap-2">
                          <span aria-hidden className="w-2 h-2" style={{ background: REGIMES[r.k] }} />
                          <span className={cur ? 'c-fg' : 'c-muted'}>{r.k}</span>
                          {cur && <Pill size="sm" color="var(--lime)">HIỆN TẠI</Pill>}
                        </span>
                      </td>
                      <td className="r num">{r.lo}–{r.hi}%</td>
                      <td className="r num">{r.pos}</td>
                      <td className="r num">{r.risk}%</td>
                      <td className="!whitespace-normal text-[12.5px] c-muted min-w-[200px]">{r.rule}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 md:px-5 py-4 bd-t">
            <div className="flex items-center justify-between mb-2">
              <span className="f-mono text-[10px] c-subtle uppercase tracking-[0.12em]">Ngày phân phối · 25 phiên gần nhất</span>
              <span className="num text-[12px]"><span className="c-coral">{DIST_DAYS.length}</span><span className="c-subtle"> / ngưỡng 4</span></span>
            </div>
            <div className="grid gap-[2px]" style={{ gridTemplateColumns: 'repeat(25,minmax(0,1fr))' }} role="img" aria-label={`${DIST_DAYS.length} ngày phân phối trong 25 phiên: ${DIST_DAYS.map((i) => DIST_DATES[i].d).join(', ')}`}>
              {DIST_DATES.map((d, i) => (
                <span key={d.d} title={`${d.d}${DIST_DAYS.includes(i) ? ' · phân phối' : ''}`} className="h-6" style={{ background: DIST_DAYS.includes(i) ? 'var(--coral)' : `rgba(${T.hl},.08)` }} />
              ))}
            </div>
            <div className="flex justify-between f-mono text-[10px] c-subtle mt-1.5"><span>{DIST_DATES[0].d}</span><span>{DIST_DATES[24].d}</span></div>
          </div>
        </Panel>

        <Panel className="col-span-12" eyebrow="03 / LỊCH SỬ CHẾ ĐỘ · 6 THÁNG" title="Tỷ trọng đổi theo thị trường, không theo cảm xúc">
          <IndexChart data={VNI} marker={FTD_IDX} height={220} />
          <div className="mt-3 flex h-7" style={{ marginLeft: 8, marginRight: 48 }} role="img" aria-label={REGIME_SEGS.map(([a, b, k]) => `${VNI_DATES[a].d}–${VNI_DATES[b].d}: ${k}`).join('; ')}>
            {REGIME_SEGS.map(([a, b, k], i) => (
              <span key={i} title={`${VNI_DATES[a].d} → ${VNI_DATES[b].d} · ${k}`} className="flex items-center px-2 overflow-hidden f-mono text-[10px] whitespace-nowrap" style={{ width: `${((b - a) / 125) * 100}%`, background: mix(REGIMES[k], 22), borderRight: i < REGIME_SEGS.length - 1 ? '2px solid var(--panel)' : 0 }}>
                {(b - a) > 14 ? k : ''}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 f-mono text-[10px] c-subtle">
            {Object.entries(REGIMES).map(([k, c]) => <span key={k} className="inline-flex items-center gap-1.5"><span aria-hidden className="w-2 h-2" style={{ background: c }} />{k}</span>)}
          </div>
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow="04 / PHÂN BỔ VỐN THEO NGÀNH"
          title="Tiền nên nằm ở đâu"
          right={
            <div className="w-[180px]">
              <label className="sr-only" htmlFor="cap">Tổng vốn</label>
              <div className="relative">
                <input id="cap" className="hm-input num text-right !pr-7" value={capital} inputMode="numeric" onChange={(e) => setCapital(fmtInt(parseNum(e.target.value)))} />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 c-subtle text-[12px]">₫</span>
              </div>
            </div>
          }
          noPad
        >
          <div className="px-4 md:px-5 pb-4">
            <div className="flex h-4 bd" role="img" aria-label={alloc.map((a) => `${a.s.short} ${a.w.toFixed(0)}%`).join(', ') + `, tiền mặt ${cash.toFixed(0)}%`}>
              {alloc.map((a, i) => (
                <span key={a.s.id} title={`${a.s.short} · ${a.w.toFixed(1)}%`} style={{ width: `${a.w}%`, background: PHASES[a.s.phase].color, opacity: 0.85 - i * 0.08, borderRight: '2px solid var(--panel)' }} />
              ))}
              <span title={`Tiền mặt · ${cash.toFixed(1)}%`} style={{ width: `${cash}%`, background: `rgba(${T.hl},.1)` }} />
            </div>
          </div>
          <div className="overflow-x-auto scroll-thin bd-t">
            <table className="tbl">
              <thead>
                <tr><th>Ngành</th><th>Pha</th><th className="r">Điểm</th><th className="r">Tỷ trọng</th><th className="r">Số tiền</th><th>Mã ưu tiên</th></tr>
              </thead>
              <tbody>
                {alloc.map((a, i) =>
                  tier === 'free' && i >= freeRows ? null : (
                    <tr key={a.s.id} className="row-h">
                      <td>{a.s.name}</td>
                      <td><PhasePill p={a.s.phase} size="sm" /></td>
                      <td className="r num" style={{ color: scoreColor(a.s.score) }}>{a.s.score}</td>
                      <td className="r num">{a.w.toFixed(1)}%</td>
                      <td className="r num">{fmtInt((cap * a.w) / 100)}</td>
                      <td>
                        <span className="flex gap-1.5">
                          {a.picks.map((p) => (
                            <button key={p.t} className="f-mono text-[11px] px-1.5 py-0.5 bd hv-lime hv-border" onClick={() => go('stock', p.t)}>{p.t}</button>
                          ))}
                          {!a.picks.length && <span className="c-subtle text-[12px]">Chưa có mã đạt</span>}
                        </span>
                      </td>
                    </tr>
                  ),
                )}
                {tier === 'free' && alloc.length > freeRows && (
                  <tr><td colSpan={6} className="!p-3"><Locked rows={1} cols={4} benefit={`Còn ${alloc.length - freeRows} ngành trong kế hoạch phân bổ. Gói Pro mở toàn bộ tỷ trọng và mã ưu tiên theo từng ngành.`} /></td></tr>
                )}
                <tr>
                  <td className="c-muted">Tiền mặt</td><td /><td />
                  <td className="r num">{cash.toFixed(1)}%</td>
                  <td className="r num">{fmtInt((cap * cash) / 100)}</td>
                  <td className="text-[12px] c-subtle">Dự phòng cho điểm mua mới</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="px-4 md:px-5 py-3 bd-t text-[12px] c-muted">Mỗi ngành tối đa 30% vốn. Chỉ ngành ở pha Sóng mạnh hoặc Khởi sóng được phân bổ; trọng số theo điểm ngành.</p>
        </Panel>

        <Panel className="col-span-12 xl:col-span-4" eyebrow="05 / KHỐI LƯỢNG MỖI LỆNH" title="Rủi ro cố định, khối lượng thay đổi">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Mã">
              <select className="hm-input" value={riskT} onChange={(e) => setRiskT(e.target.value)}>
                {STOCKS.filter((s) => s.verdict === 'early' || s.verdict === 'entry').map((s) => <option key={s.t}>{s.t}</option>)}
              </select>
            </Field>
            <Field label="Rủi ro / lệnh"><div className="hm-input num flex items-center justify-end">{rung.risk}% vốn</div></Field>
            <Field label="Giá vào"><div className="hm-input num flex items-center justify-end">{fmtP(entry)}</div></Field>
            <Field label="Dừng lỗ"><div className="hm-input num flex items-center justify-end c-coral">{fmtP(pl.stop)}</div></Field>
          </div>
          <dl className="mt-4 bd divide-y" style={{ borderColor: 'var(--line)' }}>
            {[
              ['Số tiền chấp nhận mất', fmtVND(riskAmt)],
              ['Khối lượng (lô 100)', fmtInt(shares) + ' cp'],
              ['Giá trị vị thế', fmtVND(posVal)],
              ['% tổng vốn', posPct.toFixed(1) + '%'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between px-3 py-2.5 text-[12.5px]">
                <dt className="c-muted">{k}</dt>
                <dd className="num">{v}</dd>
              </div>
            ))}
          </dl>
          {posPct > 25 && (
            <p className="mt-3 text-[12px] flex gap-2"><AlertTriangle size={13} className="c-gold shrink-0 mt-0.5" /><span className="c-muted">Vị thế vượt 25% vốn vì dừng lỗ rất gần. Cân nhắc giảm xuống mức tỷ trọng gợi ý {pl.size}%.</span></p>
          )}
          <Disclaimer className="mt-3" />
        </Panel>
      </div>
    </>
  );
}

/* ---- 7.8.2 Macro ---- */
const MACRO_DATES = tradingDates(60);
const MACRO_KPI = [
  { k: 'Lãi suất điều hành', v: '4.50%', d: 'Giữ nguyên 17 tháng', eff: 0, spark: pathSeries([[0, 4.5], [39, 4.5]], 40, 1, 0) },
  { k: 'LS liên NH qua đêm', v: '3.82%', d: `${MINUS}0.41 điểm % / tuần`, eff: 1, spark: pathSeries([[0, 4.6], [20, 4.9], [39, 3.82]], 40, 2, 0.03) },
  { k: 'USD/VND (NHTM)', v: '25.385', d: `${MINUS}0.12% / tuần`, eff: 1, spark: pathSeries([[0, 25480], [24, 25520], [39, 25385]], 40, 3, 0.001) },
  { k: 'DXY', v: '103.4', d: '+0.3% / tuần', eff: -1, spark: pathSeries([[0, 104.8], [22, 102.6], [39, 103.4]], 40, 4, 0.002) },
  { k: 'CPI (YoY, T10)', v: '3.12%', d: 'Dưới mục tiêu 4.5%', eff: 1, spark: pathSeries([[0, 3.6], [39, 3.12]], 40, 5, 0.01) },
  { k: 'Tín dụng YTD', v: '11.4%', d: 'Mục tiêu năm 16%', eff: 1, spark: pathSeries([[0, 6.2], [39, 11.4]], 40, 6, 0.004) },
  { k: 'Dầu Brent', v: '78.4 $', d: `${MINUS}1.8% / tuần`, eff: 0, spark: pathSeries([[0, 82], [18, 85], [39, 78.4]], 40, 7, 0.01) },
  { k: 'PMI sản xuất', v: '51.6', d: 'Tháng thứ 3 trên 50', eff: 1, spark: pathSeries([[0, 49.2], [20, 50.4], [39, 51.6]], 40, 8, 0.004) },
];
const MACRO_EFF = { 1: ['Hỗ trợ', 'var(--lime)', TrendingUp], 0: ['Trung tính', 'var(--sky)', Minus], [-1]: ['Áp lực', 'var(--coral)', TrendingDown] };
const MACRO_SERIES = {
  rate: pathSeries([[0, 4.2], [18, 4.6], [34, 4.95], [46, 4.4], [59, 3.82]], 60, 31, 0.025),
  fx: pathSeries([[0, 25210], [22, 25470], [38, 25530], [59, 25385]], 60, 32, 0.0012),
};
const MACRO_EVENTS = [
  { d: '10/11', t: '09:00', ev: 'Tổng cục Thống kê công bố số liệu xuất nhập khẩu tháng 10', scope: 'vn', imp: 'Trung bình', sec: ['port', 'retail'] },
  { d: '13/11', t: '20:30', ev: 'CPI Mỹ tháng 10', scope: 'intl', imp: 'Cao', sec: ['bank', 'ck'] },
  { d: '20/11', t: '14:45', ev: 'Đáo hạn hợp đồng tương lai VN30F2611', scope: 'vn', imp: 'Trung bình', sec: ['bank', 'steel'] },
  { d: '01/12', t: '07:30', ev: 'PMI sản xuất Việt Nam (S&P Global) tháng 11', scope: 'vn', imp: 'Trung bình', sec: ['steel', 'kcn'] },
  { d: '05/12', t: '—', ev: 'Các quỹ ETF ngoại công bố danh mục cơ cấu quý', scope: 'intl', imp: 'Cao', sec: ['ck', 'tech', 're'] },
  { d: '06/12', t: '09:30', ev: 'Số liệu kinh tế tháng 11: CPI, IIP, bán lẻ', scope: 'vn', imp: 'Cao', sec: ['retail', 'bank'] },
  { d: '11/12', t: '02:00', ev: 'Fed công bố quyết định lãi suất (FOMC)', scope: 'intl', imp: 'Cao', sec: ['bank', 'ck', 're'] },
];
const MACRO_FACTORS = [
  { k: 'Lãi suất giảm', v: { ck: 2, tech: 0, steel: 1, kcn: 1, chem: 0, retail: 1, bank: 1, port: 0, oil: 0, re: 2 } },
  { k: 'VND mất giá', v: { ck: -1, tech: 1, steel: -1, kcn: 0, chem: 1, retail: -1, bank: -1, port: 1, oil: 0, re: -1 } },
  { k: 'Giá dầu tăng', v: { ck: 0, tech: 0, steel: -1, kcn: 0, chem: 1, retail: -1, bank: 0, port: -1, oil: 2, re: 0 } },
  { k: 'Giá thép TQ tăng', v: { ck: 0, tech: 0, steel: 2, kcn: 0, chem: 0, retail: 0, bank: 0, port: 0, oil: 0, re: -1 } },
  { k: 'Tín dụng nới room', v: { ck: 1, tech: 0, steel: 1, kcn: 1, chem: 0, retail: 1, bank: 2, port: 0, oil: 0, re: 2 } },
  { k: 'Khối ngoại mua ròng', v: { ck: 2, tech: 1, steel: 1, kcn: 0, chem: 0, retail: 1, bank: 1, port: 0, oil: 0, re: 0 } },
];
const SECTOR_ABBR = { ck: 'CK', tech: 'CN', steel: 'Thép', kcn: 'KCN', chem: 'Hóa chất', retail: 'Bán lẻ', bank: 'NH', port: 'Cảng', oil: 'Dầu khí', re: 'BĐS' };
const MACRO_BRIEF = [
  'Thanh khoản hệ thống dồi dào trở lại: lãi suất qua đêm giảm từ 4.95% xuống 3.82% sau khi NHNN bơm ròng qua OMO ba tuần liên tiếp.',
  'Áp lực tỷ giá hạ nhiệt khi DXY đi ngang quanh 103 và cán cân thương mại thặng dư; tạo điều kiện giữ nguyên lãi suất điều hành đến hết năm.',
  'Tín dụng tăng 11.4% từ đầu năm, nhanh hơn cùng kỳ — có lợi cho Ngân hàng và Chứng khoán (margin), nhưng cần để ý chất lượng nợ BĐS.',
];

function MacroPage() {
  const { go } = useApp();
  const labels = MACRO_DATES.map((d) => d.d);
  return (
    <>
      <PageTitle
        eyebrow="05 / MACRO"
        title="Bức tranh lớn, trong một trang."
        desc="Lãi suất, tỷ giá, thanh khoản hệ thống và lịch sự kiện — kèm mức tác động lên từng ngành, để bạn biết tin vĩ mô nào thực sự đáng để ý."
        right={<span className="f-mono text-[11px] c-subtle">Cập nhật 07/11 · 08:00</span>}
      />
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-12 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {MACRO_KPI.map((m) => {
          const [l, c, Icon] = MACRO_EFF[m.eff];
          return (
            <div key={m.k} className="hm-panel min-w-0 p-4 flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <div className="eyebrow">{m.k}</div>
                <span className="f-mono text-[10px] inline-flex items-center gap-1" style={{ color: c }} title="Tác động tới thị trường cổ phiếu"><Icon size={11} aria-hidden />{l}</span>
              </div>
              <div className="num text-[26px] mt-2 leading-none">{m.v}</div>
              <div className="f-mono text-[10.5px] c-subtle mt-1.5">{m.d}</div>
              <div className="mt-3 -mb-1"><Spark data={m.spark} color={c} w={200} h={28} fill={false} /></div>
            </div>
          );
        })}
        </div>

        <Panel className="col-span-12 lg:col-span-7" eyebrow="01 / THEO PHIÊN" title="Lãi suất liên ngân hàng qua đêm" right={<span className="f-mono text-[10px] c-subtle">% / năm · 60 phiên</span>}>
          <MultiLineChart labels={labels} series={[{ key: 'r', label: 'Qua đêm', color: 'var(--s2)', values: MACRO_SERIES.rate }]} height={230} fmt={(v) => v.toFixed(2)} unit="%" />
          <p className="f-mono text-[10px] c-subtle mt-2">Nguồn: Ngân hàng Nhà nước</p>
        </Panel>
        <Panel className="col-span-12 lg:col-span-5" eyebrow="02 / THEO PHIÊN" title="USD/VND tại ngân hàng thương mại" right={<span className="f-mono text-[10px] c-subtle">₫ · 60 phiên</span>}>
          <MultiLineChart labels={labels} series={[{ key: 'fx', label: 'USD/VND', color: 'var(--s3)', values: MACRO_SERIES.fx }]} height={230} fmt={(v) => fmtInt(v)} />
          <p className="f-mono text-[10px] c-subtle mt-2">Nguồn: Vietcombank</p>
        </Panel>

        <Panel className="col-span-12 lg:col-span-7" eyebrow="ĐỘ NHẠY THEO NGÀNH" title="Tin vĩ mô chạm tới ngành nào" noPad>
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Nếu…</th>
                  {SECTORS.map((s) => <th key={s.id} className="!text-center !px-1" title={s.name}>{SECTOR_ABBR[s.id]}</th>)}
                </tr>
              </thead>
              <tbody>
                {MACRO_FACTORS.map((f) => (
                  <tr key={f.k}>
                    <td className="text-[12.5px]">{f.k}</td>
                    {SECTORS.map((s) => {
                      const v = f.v[s.id];
                      const c = v > 0 ? 'var(--lime)' : v < 0 ? 'var(--coral)' : null;
                      return (
                        <td key={s.id} className="!p-[2px] min-w-[44px]">
                          <span title={`${f.k} → ${s.name}: ${v > 0 ? 'có lợi' : v < 0 ? 'bất lợi' : 'ít ảnh hưởng'}`} className="num text-[12px] h-8 flex items-center justify-center" style={{ background: c ? mix(c, Math.abs(v) * 14) : 'transparent', color: c || 'var(--subtle)' }}>
                            {v === 2 ? '++' : v === 1 ? '+' : v === -1 ? MINUS : v === -2 ? MINUS + MINUS : '·'}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-4 md:px-5 py-3 bd-t f-mono text-[10.5px] c-subtle">++ có lợi rõ · + có lợi · · ít ảnh hưởng · {MINUS} bất lợi · {MINUS}{MINUS} bất lợi rõ — theo mô hình của Nhà phân tích Vĩ mô & Ngành.</p>
        </Panel>

        <div className="col-span-12 lg:col-span-5 flex flex-col gap-3">
          <Panel eyebrow="NHẬN ĐỊNH VĨ MÔ" title="Điều đang thay đổi" glow>
            <ol className="space-y-4">
              {MACRO_BRIEF.map((b, i) => (
                <li key={i} className="grid grid-cols-[28px_1fr] gap-2">
                  <span className="num text-[12px] c-lime pt-0.5">{String(i + 1).padStart(2, '0')}</span>
                  <span className="text-[13.5px] leading-relaxed">{b}</span>
                </li>
              ))}
            </ol>
            <button className="btn btn-s mt-5" onClick={() => go('ai', 'Lãi suất và tỷ giá đang tác động thế nào tới thị trường?')}><Sparkles size={13} /> Hỏi AI về vĩ mô</button>
          </Panel>
          <Panel eyebrow="LỊCH SỰ KIỆN" title="Bốn tuần tới">
            <ul className="divide-y" style={{ borderColor: 'var(--line)' }}>
              {MACRO_EVENTS.map((e) => (
                <li key={e.d + e.ev} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="num text-[12px] shrink-0 w-[84px]">{e.d} <span className="c-muted">{e.t}</span></span>
                  <span className="flex-1 min-w-0 text-[12.5px]">{e.ev}</span>
                  <Pill size="sm" color={e.imp === 'Cao' ? 'var(--gold)' : 'var(--sky)'}>{e.imp}</Pill>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}

/* ---- 7.8.3 Early-entry radar ---- */
const RADAR_NEW = ['VCI', 'HSG', 'SZC'];
function RadarScatter({ rows, onPick }) {
  const [ref, w] = useMeasure();
  const [hi, setHi] = useState(null);
  const h = 340;
  const pad = { l: 44, r: 18, t: 18, b: 36 };
  const [x0, x1, y0, y1] = [-8, 6, 0.6, 2.2];
  const iw = Math.max(10, w - pad.l - pad.r);
  const ih = h - pad.t - pad.b;
  const X = (v) => pad.l + ((clamp(v, x0, x1) - x0) / (x1 - x0)) * iw;
  const Y = (v) => pad.t + ih - ((clamp(v, y0, y1) - y0) / (y1 - y0)) * ih;
  const hr = rows.find((r) => r.s.t === hi);
  const ordered = hr ? [...rows.filter((r) => r !== hr), hr] : rows;
  return (
    <div ref={ref} className="relative select-none">
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label={`Biểu đồ phân tán ${rows.length} mã: trục ngang khoảng cách tới pivot, trục dọc khối lượng so với trung bình 20 phiên.`}>
          <rect x={X(-3)} y={pad.t} width={X(0) - X(-3)} height={ih} fill={mix(T.lime, 6)} />
          <rect x={X(0)} y={Y(y1)} width={X(5) - X(0)} height={Y(1.4) - Y(y1)} fill={mix(T.lime, 11)} />
          <text x={X(-3) + 6} y={pad.t + 13} className="tick" style={{ fill: 'var(--lime-soft)' }}>SÁT PIVOT</text>
          <text x={X(0) + 6} y={pad.t + 13} className="tick" style={{ fill: 'var(--lime-soft)' }}>VỪA VƯỢT · KL CAO</text>
          {[-8, -6, -4, -2, 0, 2, 4, 6].map((v) => (
            <g key={v}>
              <line x1={X(v)} x2={X(v)} y1={pad.t} y2={pad.t + ih} stroke={`rgba(${T.hl},${v === 0 ? 0.3 : 0.06})`} strokeDasharray={v === 0 ? '3 3' : undefined} />
              <text x={X(v)} y={h - 18} textAnchor="middle" className="tick">{v > 0 ? '+' : v < 0 ? MINUS : ''}{Math.abs(v)}%</text>
            </g>
          ))}
          {[0.6, 1, 1.4, 1.8, 2.2].map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={pad.l + iw} y1={Y(v)} y2={Y(v)} stroke={`rgba(${T.hl},${v === 1 ? 0.22 : 0.06})`} strokeDasharray={v === 1 ? '3 3' : undefined} />
              <text x={pad.l - 8} y={Y(v) + 3} textAnchor="end" className="tick">{v.toFixed(1)}×</text>
            </g>
          ))}
          <text x={pad.l + iw} y={h - 4} textAnchor="end" className="tick">Khoảng cách tới pivot →</text>
          {ordered.map((r) => {
            const cxp = X(r.dist);
            const cyp = Y(r.s.volX);
            const rad = clamp(4 + (r.s.early - 40) / 10, 4, 9);
            const active = hi === r.s.t;
            return (
              <g
                key={r.s.t}
                tabIndex={0}
                role="button"
                aria-label={`${r.s.t}: cách pivot ${fmtPct(r.dist, 1)}, khối lượng ${r.s.volX.toFixed(2)} lần, điểm Early ${r.s.early}`}
                className="cursor-pointer rrg-node"
                onMouseEnter={() => setHi(r.s.t)}
                onMouseLeave={() => setHi(null)}
                onFocus={() => setHi(r.s.t)}
                onBlur={() => setHi(null)}
                onClick={() => onPick(r.s.t)}
                onKeyDown={(e) => e.key === 'Enter' && onPick(r.s.t)}
              >
                <circle cx={cxp} cy={cyp} r={14} fill="transparent" />
                <circle cx={cxp} cy={cyp} r={active ? rad + 2 : rad} fill={PHASES[SECTOR_MAP[r.s.sector].phase].color} fillOpacity={active ? 1 : 0.82} stroke="var(--panel)" strokeWidth={2} />
                {(r.s.early >= 84 || active) && (
                  <text x={cxp + rad + 5} y={cyp + 3.5} className="f-mono" style={{ fontSize: 10.5, fill: 'var(--foreground)' }}>{r.s.t}</text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hr && (
        <div className="absolute pointer-events-none bg-pop bd px-3 py-2 z-10 min-w-[180px]" style={{ top: clamp(Y(hr.s.volX) - 70, 0, h - 110), left: clamp(X(hr.dist) + 16, 0, Math.max(0, w - 196)) }}>
          <div className="flex items-baseline gap-2"><span className="f-mono text-[13px]">{hr.s.t}</span><span className="text-[11px] c-subtle">{SECTOR_MAP[hr.s.sector].short}</span></div>
          {[
            ['Cách pivot', fmtPct(hr.dist, 1)],
            ['KL / TB20', hr.s.volX.toFixed(2) + '×'],
            ['RS', rsOf(hr.s)],
            ['Early', hr.s.early],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 text-[12px] leading-[1.6]"><span className="c-muted">{k}</span><span className="num">{v}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

function RadarPage() {
  const { tier, go, clock, watch, toggleWatch } = useApp();
  const [zone, setZone] = useState('all');
  const [minVol, setMinVol] = useState(0);
  const [phases, setPhases] = useState(Object.keys(PHASES));
  const [alertFor, setAlertFor] = useState(null);
  const all = useMemo(
    () =>
      STOCKS.map((s) => ({ s, dist: pivotDist(s) }))
        .filter((r) => r.dist >= -8 && r.dist <= 6)
        .sort((a, b) => b.s.early - a.s.early),
    [],
  );
  const rows = all.filter((r) => (zone === 'all' || (zone === 'near' ? r.dist >= -3 && r.dist <= 0 : r.dist > 0 && r.dist <= 5)) && r.s.volX >= minVol && phases.includes(SECTOR_MAP[r.s.sector].phase));
  const cap = tier === 'free' ? 10 : rows.length;
  const shown = rows.slice(0, cap);
  const scanAt = tier === 'free' ? '15:00 · 06/11' : tier === 'pro' ? '14:00' : clock.slice(0, 5);
  return (
    <>
      <PageTitle
        eyebrow="06 / EARLY-ENTRY RADAR"
        title="Gần pivot, chưa ai để ý."
        desc={`Quét ${fmtInt(TOTAL_TICKERS)} mã theo khoảng cách tới điểm pivot, khối lượng tương đối, sức mạnh giá (RS) và pha của ngành. Mã nằm trong vùng sáng là nơi rủi ro thấp nhất để vào lệnh.`}
        right={
          <span className="f-mono text-[11px] c-subtle inline-flex items-center gap-2">
            <Radar size={13} className="c-lime" /> Lần quét gần nhất <span className="num c-fg">{scanAt}</span> · {TIERS[tier].radar}
          </span>
        }
      />
      <div className="grid grid-cols-12 gap-3">
        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow="01 / BẢN ĐỒ RADAR"
          title={shown.length < rows.length ? `Top ${shown.length} / ${rows.length} mã trong tầm ngắm` : `${rows.length} mã trong tầm ngắm`}
          right={<Segmented size="sm" label="Vùng" value={zone} onChange={setZone} options={[{ v: 'all', l: 'Tất cả' }, { v: 'near', l: 'Sát pivot' }, { v: 'brk', l: 'Vừa vượt' }]} />}
        >
          <RadarScatter rows={shown} onPick={(t) => go('stock', t)} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3">
            {Object.entries(PHASES).map(([k, p]) => {
              const on = phases.includes(k);
              return (
                <label key={k} className={cx('inline-flex items-center gap-1.5 f-mono text-[11px] cursor-pointer', !on && 'opacity-50')}>
                  <input type="checkbox" checked={on} onChange={() => setPhases((x) => (on ? x.filter((y) => y !== k) : [...x, k]))} />
                  <span aria-hidden className="hm-dot w-2.5 h-2.5" style={{ background: p.color }} />
                  Ngành {p.label}
                </label>
              );
            })}
            <span className="f-mono text-[10px] c-subtle ml-auto">Kích thước chấm = điểm Early</span>
          </div>
        </Panel>

        <div className="col-span-12 xl:col-span-4 grid gap-3 content-start">
          <Panel eyebrow="02 / BỘ LỌC NHANH" title="Khối lượng xác nhận">
            <Field label={`KL tối thiểu so với TB20 · ${minVol ? minVol.toFixed(1) + '×' : 'không giới hạn'}`}>
              <input type="range" min={0} max={2} step={0.1} value={minVol} onChange={(e) => setMinVol(+e.target.value)} aria-label="Khối lượng tối thiểu" />
            </Field>
            <p className="text-[12px] c-muted mt-3">Breakout đáng tin thường có khối lượng ≥ 1.4× trung bình 20 phiên. Dưới 1× là tín hiệu thiếu lực mua.</p>
          </Panel>
          <Panel eyebrow="03 / MỚI VÀO RADAR HÔM NAY" title={`${RADAR_NEW.length} mã`}>
            <ul className="space-y-3">
              {RADAR_NEW.map((t) => {
                const s = STOCK_MAP[t];
                return (
                  <li key={t}>
                    <button className="w-full text-left grid grid-cols-[52px_1fr_auto] gap-2 items-baseline group" onClick={() => go('stock', t)}>
                      <span className="f-mono text-[13px] ghv-lime">{t}</span>
                      <span className="text-[12px] c-muted leading-snug">{s.stage} · cách pivot {fmtPct(pivotDist(s), 1)} · KL {s.volX.toFixed(2)}×</span>
                      <Pct v={s.chg} className="text-[12px]" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>

        <Panel className="col-span-12" eyebrow="04 / XẾP HẠNG" title="Theo điểm Early" noPad>
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead>
                <tr><th className="r">#</th><th>Mã</th><th>Ngành</th><th className="r">Giá</th><th className="r">Pivot</th><th className="r">Cách pivot</th><th className="r">KL/TB20</th><th className="r">RS</th><th>Early</th><th>Kết luận</th><th className="r">Thao tác</th></tr>
              </thead>
              <tbody>
                {shown.map((r, i) => {
                  const starred = watch.includes(r.s.t);
                  return (
                    <tr key={r.s.t} className="row-h cursor-pointer" tabIndex={0} onClick={() => go('stock', r.s.t)} onKeyDown={(e) => e.key === 'Enter' && go('stock', r.s.t)}>
                      <td className="r num c-subtle">{i + 1}</td>
                      <td>
                        <span className="f-mono text-[13px]">{r.s.t}</span>
                        {RADAR_NEW.includes(r.s.t) && <Pill size="sm" color="var(--lime)" className="ml-2">MỚI</Pill>}
                      </td>
                      <td><span className="inline-flex items-center gap-1.5 text-[12px] c-muted"><span aria-hidden className="w-1.5 h-1.5" style={{ background: PHASES[SECTOR_MAP[r.s.sector].phase].color }} />{SECTOR_MAP[r.s.sector].short}</span></td>
                      <td className="r num">{fmtP(r.s.price)}</td>
                      <td className="r num c-muted">{fmtP(r.s.pivot)}</td>
                      <td className="r num" style={{ color: r.dist >= -3 && r.dist <= 5 ? 'var(--lime)' : 'var(--muted-foreground)' }}>{fmtPct(r.dist, 1)}</td>
                      <td className="r num" style={{ color: r.s.volX >= 1.4 ? 'var(--foreground)' : 'var(--subtle)' }}>{r.s.volX.toFixed(2)}×</td>
                      <td className="r num">{rsOf(r.s)}</td>
                      <td><ScoreBar value={r.s.early} size="sm" label="Điểm Early" /></td>
                      <td><VerdictPill v={r.s.verdict} size="sm" /></td>
                      <td className="r">
                        <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
                          <button className="btn btn-g btn-sm !px-2" aria-label={`Đặt cảnh báo ${r.s.t}`} onClick={() => setAlertFor(r.s)}><Bell size={13} /></button>
                          <button className="btn btn-g btn-sm !px-2" aria-pressed={starred} aria-label={starred ? `Bỏ ${r.s.t} khỏi watchlist` : `Thêm ${r.s.t} vào watchlist`} onClick={() => toggleWatch(r.s.t)} style={{ color: starred ? T.lime : undefined }}><Star size={13} fill={starred ? T.lime : 'none'} /></button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && (
                  <tr><td colSpan={11}><EmptyState title="Không có mã nào khớp" desc="Nới điều kiện khối lượng hoặc bật thêm pha ngành để xem thêm ứng viên." /></td></tr>
                )}
                {rows.length > cap && (
                  <tr><td colSpan={11} className="!p-3"><Locked rows={1} cols={4} benefit={`Còn ${rows.length - cap} mã trong radar. Gói Pro quét toàn bộ ${fmtInt(TOTAL_TICKERS)} mã mỗi 15 phút, gói Max mỗi 60 giây.`} /></td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
      {alertFor && <AlertDialog open onClose={() => setAlertFor(null)} stock={alertFor} />}
    </>
  );
}

/* ---- 7.8.4 Screener ---- */
/* ---- 7.8.4a Quick screens: Hiệu suất · Tích lũy · Hồi & Điều chỉnh (docs/14) ---- */
// Mock daily bars per stock (260 sessions, last bar = today) shaped by an archetype, then every
// number on the three tabs is computed from those bars with the docs/14 formulas.
const SCR_PERIODS = [
  { v: 'd1', l: '1D', n: 1, full: '1 phiên' },
  { v: 'w1', l: '1T', n: 5, full: '1 tuần (5 phiên)' },
  { v: 'm1', l: '1Th', n: 21, full: '1 tháng (21 phiên)' },
  { v: 'm3', l: '3Th', n: 63, full: '3 tháng (63 phiên)' },
  { v: 'ytd', l: 'YTD', n: null, full: 'từ đầu năm' },
];
const SCR_P = { minActive: 18, widthMax: 0.12, erMax: 0.3, volMin: 1.5, failsMin: 3, nMin: 20, nMax: 120 };
const SCR_ARCH = {
  SSI: 'mom', SHS: 'mom', DCM: 'mom', SZC: 'mom', FRT: 'mom', FPT: 'mom', DGC: 'mom', CMG: 'mom', DGW: 'mom', VGC: 'mom',
  VCI: 'acc', HSG: 'acc', KBC: 'acc', PNJ: 'acc', HPG: 'acc', NKG: 'acc', IDC: 'acc',
  GMD: 'dist', KDH: 'dist', PLX: 'dist',
  VCB: 'side', MBB: 'side', MSN: 'side', ACB: 'side', GAS: 'side', BSR: 'side', CTR: 'side',
  STB: 'dip', TCB: 'dip', MWG: 'dip', DPM: 'dip',
  HCM: 'bounce',
  PVD: 'dcb', VHM: 'dcb', VIC: 'dcb', DXG: 'dcb',
};
// [sessions ago, 'ceil' | 'floor'] — price-limit sessions (floor here is locked: o = h = l = c).
const SCR_EVENTS = { SHS: [[4, 'ceil']], DCM: [[2, 'ceil']], DXG: [[3, 'floor'], [2, 'floor']] };
const SCR_THIN = { CTR: 25e3 }; // base volume (shares) for an illiquid name

const scrRamp = (x, a, b) => clamp((x - a) / (b - a), 0, 1);
const scrLimit = (ref, ex, up) => {
  const t = tickOf(ref);
  return roundTick(up ? ref * (1 + BAND[ex]) - t / 2 : ref * (1 - BAND[ex]) + t / 2);
};

function scrInterp(anc, k) {
  for (let j = 0; j < anc.length - 1; j++) {
    const [k0, v0] = anc[j];
    const [k1, v1] = anc[j + 1];
    if (k <= k0 && k >= k1) {
      const t = k0 === k1 ? 0 : (k0 - k) / (k0 - k1);
      return Math.exp(Math.log(v0) + (Math.log(v1) - Math.log(v0)) * t);
    }
  }
  return anc[anc.length - 1][1];
}

function scrSeries(s) {
  const n = 260;
  const r = rng(hash(s.t) + 911);
  const u = r();
  const P = s.price / (1 + s.chg / 100); // previous close = mock reference price
  const kind = SCR_ARCH[s.t] || (s.chg >= 0 ? 'up' : 'down');
  const idx = (k) => n - 1 - k;
  let anc;
  let box = null;
  let volAt = () => 1;
  let upMul = 1.12;
  let dnMul = 0.88;
  let wick = 0;
  let noise = 0.014;
  if (kind === 'mom') {
    noise = 0.03;
    anc = [[259, 0.5 + u * 0.15], [130, 0.64 + u * 0.08], [63, 0.7 + u * 0.1], [21, 0.85 + u * 0.06], [1, 1]];
    volAt = (k) => (k <= 21 ? 1.35 : 1);
  } else if (kind === 'acc' || kind === 'dist' || kind === 'side') {
    const D = 34 + Math.floor(u * 36);
    box = { D, mid: P / 0.985, half: 0.04, fails: kind !== 'side' };
    const pre = kind === 'dist' ? 0.8 : kind === 'acc' ? 1.22 : 0.96 + u * 0.08;
    anc = [[259, kind === 'dist' ? 0.62 : kind === 'acc' ? 1.4 : 1.05], [D + 60, pre], [D + 1, box.mid / P], [0, 1]];
    if (kind !== 'side') volAt = (k) => (k <= D ? 1.85 + u * 0.4 : 1);
    if (kind === 'acc') { upMul = 1.4; dnMul = 0.72; wick = 1; }
    if (kind === 'dist') { upMul = 0.7; dnMul = 1.4; wick = -1; }
  } else if (kind === 'dip') {
    anc = [[259, 0.6], [150, 0.74], [70, 0.96], [40, 1.012], [28, 1.016], [13, 1.13 + u * 0.03], [1, 1]];
    volAt = (k) => (k <= 12 ? 0.72 : 1);
  } else if (kind === 'bounce') {
    anc = [[259, 0.72], [120, 0.85], [45, 1.0], [28, 1.005], [8, 1.065], [1, 1]];
  } else if (kind === 'dcb') {
    anc = [[259, 1.9], [130, 1.62], [63, 1.48], [24, 1.15], [7, 0.9], [1, 1]];
    volAt = (k) => (k <= 6 ? 0.75 : k <= 63 ? 1.45 : 1);
  } else if (kind === 'up') {
    anc = [[259, 0.82 + u * 0.1], [63, 0.93], [0, 1]];
  } else {
    anc = [[259, 1.15 + u * 0.1], [63, 1.07], [0, 1]];
  }

  // closes for sessions 1..259 ago (today is added last)
  const c = new Array(n).fill(0);
  let dev = 0;
  for (let i = 0; i < n - 1; i++) {
    const k = idx(i);
    dev = dev * 0.8 + (r() - 0.5) * noise;
    c[i] = P * scrInterp(anc, k) * Math.exp(dev * Math.min(1, (k - 1) / 3));
    if (box && k <= box.D && k >= 2) {
      const w = box.half * 0.75 * Math.sin((2 * Math.PI * i) / 9 + u * 6) + (r() - 0.5) * 0.01;
      c[i] = box.mid * clamp(1 + w, 1 - box.half * 0.85, 1 + box.half * 0.85);
    }
  }
  c[idx(1)] = P;
  const ev = Object.fromEntries((SCR_EVENTS[s.t] || []).map(([k, t]) => [idx(k), t]));
  Object.entries(ev).forEach(([j, t]) => {
    j = +j;
    const q = 1 + (t === 'ceil' ? 1 : -1) * BAND[s.ex];
    const f = c[j] / c[j - 1] / q;
    for (let i = 0; i < j; i++) c[i] *= f;
  });

  const base = SCR_THIN[s.t] || (s.vn30 ? 9e6 : 3e6 * (0.6 + u));
  const dates = tradingDates(n);
  const out = [];
  for (let i = 0; i < n - 1; i++) {
    const k = idx(i);
    const prev = i ? out[i - 1].c : c[0];
    const cc = +c[i].toFixed(2);
    let o = prev * (1 + (r() - 0.5) * 0.01);
    let h = Math.max(o, cc) * (1 + r() * (wick > 0 ? 0.005 : wick < 0 ? 0.016 : 0.011));
    let l = Math.min(o, cc) * (1 - r() * (wick > 0 ? 0.016 : wick < 0 ? 0.005 : 0.011));
    let bar = { o, h, l, c: cc };
    if (box && k <= box.D && k >= 1) {
      const top = box.mid * (1 + box.half * 0.92);
      const bot = box.mid * (1 - box.half * 0.92);
      o = clamp(o, bot, top);
      bar = { o, h: Math.max(Math.min(h, top), o, cc), l: Math.min(Math.max(l, bot), o, cc), c: cc };
      if (box.fails) {
        const D = box.D;
        if (k === Math.round(D * 0.7) || k === Math.round(D * 0.3)) bar = { o: box.mid * (1 + box.half * 0.6), h: box.mid * (1 + box.half + 0.009), l: box.mid * (1 + box.half * 0.2), c: box.mid * (1 + box.half * 0.35) };
        if (k === Math.round(D * 0.55) || k === Math.round(D * 0.15) + 2) bar = { o: box.mid * (1 - box.half * 0.6), h: box.mid * (1 - box.half * 0.2), l: box.mid * (1 - box.half - 0.009), c: box.mid * (1 - box.half * 0.35) };
      }
    }
    let vm = 1;
    if (ev[i] === 'ceil') {
      const lim = scrLimit(prev, s.ex, true);
      bar = { o: prev * 1.02, h: lim, l: prev * 1.01, c: lim };
      vm = 2.2;
    } else if (ev[i] === 'floor') {
      const lim = scrLimit(prev, s.ex, false);
      bar = { o: lim, h: lim, l: lim, c: lim };
      vm = 0.3;
    }
    const up = bar.c >= bar.o;
    const v = Math.round((base * volAt(k) * (0.6 + r() * 0.8) * (up ? upMul : dnMul) * vm) / 100) * 100;
    out.push({ ...dates[i], o: +bar.o.toFixed(2), h: +bar.h.toFixed(2), l: +bar.l.toFixed(2), c: +bar.c.toFixed(2), v });
  }
  const prevC = out[n - 2].c;
  const avg20 = out.slice(n - 21, n - 1).reduce((a, b) => a + b.v, 0) / 20;
  out.push({ ...dates[n - 1], o: prevC, h: +(Math.max(prevC, s.price) * 1.006).toFixed(2), l: +(Math.min(prevC, s.price) * 0.994).toFixed(2), c: s.price, v: Math.round((avg20 * s.volX) / 100) * 100 });
  return out;
}

function scrAtr(b, p = 14) {
  const out = [null];
  let a = 0;
  for (let i = 1; i < b.length; i++) {
    const tr = Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
    a = i <= p ? a + tr / p : (a * (p - 1) + tr) / p;
    out.push(i < p ? null : a);
  }
  return out;
}
const scrMean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

function scrMetrics(s) {
  const b = scrSeries(s);
  const n = b.length;
  const T = n - 1;
  const C = b.map((x) => x.c);
  const V = b.map((x) => x.v);
  const ref = C[T - 1];
  const ytdI = b.map((x) => x.y).lastIndexOf(2025);
  const anchors = { d1: ref, w1: C[T - 5], m1: C[T - 21], m3: C[T - 63], ytd: C[ytdI] };
  const vol20 = scrMean(V.slice(T - 20, T));
  const value20 = scrMean(b.slice(T - 20, T).map((x) => x.c * 1000 * x.v)) / 1e9;
  const active20 = b.slice(T - 19).filter((x) => x.v > 0).length;
  const lr = C.slice(T - 63).map((v, i, a) => (i ? Math.log(v / a[i - 1]) : null)).slice(1);
  const mu = scrMean(lr);
  const sigma = Math.sqrt(scrMean(lr.map((x) => (x - mu) ** 2)));
  const ma50 = sma(C, 50);
  const ma200 = sma(C, 200);
  const atr = scrAtr(b)[T];
  const rs = rsi(C);
  const lim = b.map((x, i) => {
    if (!i) return null;
    const p = b[i - 1].c;
    if (x.c >= scrLimit(p, s.ex, true)) return x.h === x.l ? 'ceilLock' : 'ceil';
    if (x.c <= scrLimit(p, s.ex, false)) return x.h === x.l ? 'floorLock' : 'floor';
    return null;
  });
  const last5 = lim.slice(T - 4);
  const ceil5 = last5.filter((x) => x && x.startsWith('ceil')).length;
  const floor5 = last5.filter((x) => x && x.startsWith('floor')).length;
  const locked3 = lim.slice(T - 2).some((x) => x === 'floorLock' || x === 'ceilLock') || lim.slice(T - 3, T - 2).some((x) => x === 'floorLock');

  // ---- Accumulation (docs/14 §2)
  const hh = (N, end = T) => Math.max(...b.slice(end - N + 1, end + 1).map((x) => x.h));
  const ll = (N, end = T) => Math.min(...b.slice(end - N + 1, end + 1).map((x) => x.l));
  let D = 0;
  for (let N = SCR_P.nMin; N <= SCR_P.nMax; N++) if ((hh(N) - ll(N)) / ll(N) <= SCR_P.widthMax) D = N;
  const N = D || SCR_P.nMin;
  const HH = hh(N);
  const LL = ll(N);
  const width = (HH - LL) / LL;
  let path = 0;
  for (let i = T - N + 1; i <= T; i++) path += Math.abs(C[i] - C[i - 1]);
  const er = Math.abs(C[T] - C[T - N]) / (path || 1);
  const volBoost = scrMean(V.slice(T - N + 1)) / scrMean(V.slice(T - N - 59, T - N + 1));
  let failUp = 0;
  let failDn = 0;
  const failAt = [];
  let mf = 0;
  let vv = 0;
  let upV = 0;
  let dnV = 0;
  for (let i = T - N + 1; i <= T; i++) {
    const w = b.slice(i - 10, i);
    const ph = Math.max(...w.map((x) => x.h));
    const pl = Math.min(...w.map((x) => x.l));
    if (b[i].h > ph && b[i].c < ph) { failUp++; failAt.push([i, 'up']); }
    if (b[i].l < pl && b[i].c > pl) { failDn++; failAt.push([i, 'dn']); }
    const rg = b[i].h - b[i].l;
    mf += rg ? (((b[i].c - b[i].l) - (b[i].h - b[i].c)) / rg) * b[i].v : 0;
    vv += b[i].v;
    if (C[i] > C[i - 1]) upV += b[i].v;
    else if (C[i] < C[i - 1]) dnV += b[i].v;
  }
  const cmf = mf / (vv || 1);
  const udv = upV / (dnV || 1);
  const accClass = cmf > 0.05 && udv > 1.2 ? 'acc' : cmf < -0.05 && udv < 0.8 ? 'dist' : 'neu';
  const accChecks = {
    box: D >= SCR_P.nMin,
    er: er <= SCR_P.erMax,
    vol: volBoost >= SCR_P.volMin,
    fails: failUp >= 1 && failDn >= 1 && failUp + failDn >= SCR_P.failsMin,
  };
  const accScore = Math.round(30 * scrRamp(volBoost, 1.2, 2.5) + 25 * scrRamp(er, 0.4, 0.1) + 20 * scrRamp(cmf, 0, 0.2) + 15 * scrRamp(failUp + failDn, 1, 4) + 10 * scrRamp(N, 20, 60));
  const pre60 = C[T - N] / C[T - N - 60] - 1;

  // ---- Bounce & dip (docs/14 §3)
  const win = {};
  [5, 21, 63].forEach((w) => {
    const H = hh(w);
    const L = ll(w);
    win[w] = { hh: H, ll: L, dip: C[T] / H - 1, bounce: C[T] / L - 1, pos: (C[T] - L) / (H - L || 1) };
  });
  const lows = [];
  for (let i = T - 120; i <= T - 3; i++) if (b[i].l <= Math.min(...b.slice(i - 3, i + 4).map((x) => x.l))) lows.push(b[i].l);
  lows.sort((x, y) => x - y);
  const zones = [];
  lows.forEach((v) => {
    const z = zones[zones.length - 1];
    if (z && v - z.max <= atr) { z.sum += v; z.n++; z.max = v; z.level = z.sum / z.n; }
    else zones.push({ sum: v, n: 1, max: v, level: v });
  });
  const supports = zones.map((z) => ({ level: z.level, kind: 'swing', touches: z.n }))
    .concat([{ level: ma50[T], kind: 'MA50' }, { level: ma200[T], kind: 'MA200' }]);
  const below = supports.filter((x) => x.level <= C[T]).sort((x, y) => y.level - x.level);
  const sup = below[0] || null;
  const supDist = sup ? (C[T] - sup.level) / atr : null;
  const minL5 = ll(5);
  const near5 = supports.some((x) => Math.abs(minL5 - x.level) <= 0.5 * atr);
  const bStrength = (C[T] - minL5) / atr;
  const closeLoc = (C[T] - b[T].l) / (b[T].h - b[T].l || 1);
  const volX = V[T] / vol20;
  const bounceOk = near5 && bStrength >= 1.5 && closeLoc >= 0.7 && volX >= 1.2;
  const slope200 = ma200[T] / ma200[T - 20] - 1;
  const uptrend = C[T] > ma200[T] && ma50[T] > ma200[T] && slope200 > 0;
  const downtrend = C[T] < ma200[T] && ma50[T] < ma200[T];
  const iHH21 = T - 20 + b.slice(T - 20).reduce((m, x, i, a) => (x.h > a[m].h ? i : m), 0);
  const dipDn = [];
  for (let i = iHH21 + 1; i <= T; i++) if (C[i] < C[i - 1]) dipDn.push(V[i]);
  const iLL21 = T - 20 + b.slice(T - 20).reduce((m, x, i, a) => (x.l < a[m].l ? i : m), 0);
  const upAfter = [];
  for (let i = iLL21 + 1; i <= T; i++) if (C[i] > C[i - 1]) upAfter.push(V[i]);
  const dnBefore = [];
  for (let i = iLL21 - 20; i <= iLL21; i++) if (C[i] < C[i - 1]) dnBefore.push(V[i]);
  const dipChecks = {
    trend: uptrend,
    depth: win[21].dip >= -0.25 && win[21].dip <= -0.08,
    support: supDist != null && supDist <= 1,
    rsi: rs[T] <= 40 && rs[T] > rs[T - 1],
    dry: dipDn.length > 0 && scrMean(dipDn) < vol20,
  };
  const dcbChecks = {
    trend: downtrend,
    drop: win[63].dip <= -0.25,
    bounce: win[21].bounce >= 0.05 && win[21].bounce <= 0.15,
    belowMa50: C[T] < ma50[T],
    weakVol: upAfter.length > 0 && scrMean(upAfter) < scrMean(dnBefore),
  };
  const all = (o) => Object.values(o).every(Boolean);
  const label = locked3 ? 'locked' : all(dipChecks) ? 'dip_buy' : all(dcbChecks) ? 'dead_cat' : bounceOk ? 'bounce' : null;

  return {
    bars: b, ref, anchors, ytdN: T - ytdI, vol20, value20, active20, sigma, atr, rsi: rs[T], volX, ceil5, floor5, locked3, lim,
    acc: { N, D, HH, LL, width, er, volBoost, failUp, failDn, failAt, cmf, udv, cls: accClass, checks: accChecks, score: accScore, pre60, pos: (C[T] - LL) / (HH - LL || 1), pass: all(accChecks) },
    bd: { win, sup, supDist, supports, minL5, near5, bStrength, closeLoc, bounceOk, uptrend, downtrend, ma50: ma50[T], ma200: ma200[T], dipChecks, dcbChecks, label },
  };
}
const SCR_CACHE = {};
const scrOf = (s) => SCR_CACHE[s.t] || (SCR_CACHE[s.t] = scrMetrics(s));

const SCR_QF = { ex: 'all', sector: '', vn30: false, minVal: 5, hideLocked: true };
const SCR_LABELS = {
  dip_buy: { l: 'Mua khi điều chỉnh', c: 'var(--lime)', d: 'Xu hướng dài hạn tăng, giá chỉnh về hỗ trợ, lực bán cạn, RSI quay lên.' },
  bounce: { l: 'Hồi mạnh', c: 'var(--mint)', d: 'Bật từ vùng hỗ trợ ≥ 1,5 ATR, đóng cửa gần đỉnh phiên, khối lượng ≥ 1,2× TB20.' },
  dead_cat: { l: 'Hồi kỹ thuật yếu', c: 'var(--coral)', d: 'Downtrend, đã giảm ≥ 25%, hồi 5–15% nhưng còn dưới MA50 và khối lượng hồi thấp hơn lúc giảm.' },
  locked: { l: 'Khoá trần/sàn gần đây', c: 'var(--muted-foreground)', d: 'Có phiên khoá trần/sàn trong 3 phiên: giá chưa phải giá cân bằng nên chưa gắn nhãn.' },
};
const ACC_CLASS = {
  acc: { l: 'Tích lũy', c: 'var(--lime)' },
  dist: { l: 'Phân phối', c: 'var(--coral)' },
  neu: { l: 'Trung tính', c: 'var(--sky)' },
};
const fmtR = (r, d = 1) => (r == null || !isFinite(r) ? '—' : fmtPct(r * 100, d));
const scrRet = (m, lv, per) => (per === 'd1' ? lv.c / 100 : lv.p / m.anchors[per] - 1);
const scrN = (m, per) => (per === 'ytd' ? m.ytdN : SCR_PERIODS.find((p) => p.v === per).n);
const scrBand = (m, s) => ({ ref: m.ref, ceil: scrLimit(m.ref, s.ex, true), floor: scrLimit(m.ref, s.ex, false) });

function scrUniverse(qf) {
  let thin = 0;
  const rows = [];
  STOCKS.forEach((s) => {
    const m = scrOf(s);
    if (m.active20 < SCR_P.minActive || m.value20 < qf.minVal) { thin++; return; }
    if (qf.ex !== 'all' && s.ex !== qf.ex) return;
    if (qf.sector && s.sector !== qf.sector) return;
    if (qf.vn30 && !s.vn30) return;
    if (qf.hideLocked && m.locked3) return;
    rows.push({ s, m });
  });
  return { rows, thin };
}

/** Keeps the shown order still between re-sorts (every 10 s, or on demand) so rows don't jump on every tick. */
function useFrozenOrder(keys, resetKey) {
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const [order, setOrder] = useState(keys);
  const [left, setLeft] = useState(10);
  useEffect(() => {
    setOrder(keysRef.current);
    setLeft(10);
  }, [resetKey]);
  useEffect(() => {
    const iv = setInterval(() => setLeft((x) => Math.max(0, x - 1)), 1000);
    return () => clearInterval(iv);
  }, []);
  useEffect(() => {
    if (left) return;
    setOrder(keysRef.current);
    setLeft(10);
  }, [left]);
  const resort = () => {
    setOrder(keysRef.current);
    setLeft(10);
  };
  const shown = order.filter((k) => keys.includes(k)).concat(keys.filter((k) => !order.includes(k)));
  return { shown, resort, left };
}

function ScrFilters({ qf, setQf, extra }) {
  const set = (k, v) => setQf((x) => ({ ...x, [k]: v }));
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label="Lọc chung">
      <Segmented size="sm" label="Sàn" value={qf.ex} onChange={(v) => set('ex', v)} options={[{ v: 'all', l: 'Tất cả' }, 'HOSE', 'HNX', 'UPCOM']} />
      <select className="hm-input !h-7 !w-auto !text-[12px]" aria-label="Ngành" value={qf.sector} onChange={(e) => set('sector', e.target.value)}>
        <option value="">Mọi ngành</option>
        {SECTORS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <select className="hm-input !h-7 !w-auto !text-[12px]" aria-label="GTGD tối thiểu" value={qf.minVal} onChange={(e) => set('minVal', +e.target.value)}>
        {[1, 5, 20, 50, 200].map((v) => <option key={v} value={v}>GTGD TB20 ≥ {v} tỷ</option>)}
      </select>
      <button className={cx('btn btn-sm', qf.vn30 ? 'btn-p' : 'btn-g')} aria-pressed={qf.vn30} onClick={() => set('vn30', !qf.vn30)}>VN30</button>
      <label className="inline-flex items-center gap-1.5 text-[12px] c-muted cursor-pointer">
        <input type="checkbox" checked={qf.hideLocked} onChange={(e) => set('hideLocked', e.target.checked)} /> Ẩn mã khoá trần/sàn
      </label>
      <span className="flex-1" />
      {extra}
    </div>
  );
}

function ScrTicker({ s, sub }) {
  const { go } = useApp();
  return (
    <button className="text-left" onClick={(e) => { e.stopPropagation(); go('stock', s.t); }} aria-label={`Mở ${s.t}`}>
      <span className="f-mono text-[13px] c-fg hv-lime">{s.t}</span>
      <span className="block text-[11px] c-subtle">{sub || `${s.ex} · ${SECTOR_MAP[s.sector]?.short ?? s.sector}`}</span>
    </button>
  );
}
const stickyCell = { position: 'sticky', left: 0, zIndex: 1, background: 'var(--panel)' };

function ScrPrice({ s, m, lv }) {
  const b = scrBand(m, s);
  return <Flash value={lv.p} className="num"><span style={{ color: pxColor(lv.p, b) }}>{fmtP(lv.p)}</span></Flash>;
}

function ScrLimitBadge({ m }) {
  if (!m.ceil5 && !m.floor5) return null;
  const up = m.ceil5 >= m.floor5;
  return (
    <Pill size="sm" color={up ? 'var(--mint)' : 'var(--sky)'} title={`${up ? m.ceil5 : m.floor5} phiên ${up ? 'trần' : 'sàn'} trong 5 phiên gần nhất`}>
      {up ? 'Trần' : 'Sàn'} ×{up ? m.ceil5 : m.floor5}
    </Pill>
  );
}

function ScrMethod({ items, note }) {
  return (
    <details className="bd-t px-4 md:px-5 py-3 group">
      <summary className="f-mono text-[10.5px] uppercase tracking-[0.12em] c-subtle cursor-pointer select-none hv-fg">Cách tính</summary>
      <dl className="mt-3 grid gap-x-6 gap-y-2 md:grid-cols-2">
        {items.map(([k, v]) => (
          <div key={k} className="text-[12px]">
            <dt className="c-muted">{k}</dt>
            <dd className="f-mono text-[11px] c-fg mt-0.5 whitespace-normal">{v}</dd>
          </div>
        ))}
      </dl>
      {note && <p className="text-[11.5px] c-subtle mt-3">{note}</p>}
    </details>
  );
}

function ScrChecks({ items }) {
  return (
    <ul className="grid gap-y-1.5">
      {items.map((x) => (
        <li key={x.l} className="flex items-center gap-2 text-[12px]">
          {x.ok ? <Check size={12} className="c-lime shrink-0" aria-label="đạt" /> : <X size={12} className="c-coral shrink-0" aria-label="chưa đạt" />}
          <span className={cx('flex-1', !x.ok && 'c-muted')}>{x.l}</span>
          <span className="f-mono text-[11px] c-muted">{x.v}</span>
        </li>
      ))}
    </ul>
  );
}

/** Small daily candle chart for an expanded row: optional box, horizontal levels, MA50, failed-break marks. */
function ScrCandles({ bars, n = 90, box, fails = [], lines = [], label }) {
  const W = 640;
  const H = 172;
  const pad = 10;
  const seg = bars.slice(-n);
  const off = bars.length - seg.length;
  const ma = sma(bars.map((b) => b.c), 50).slice(-n);
  const lo0 = Math.min(...seg.map((b) => b.l));
  const hi0 = Math.max(...seg.map((b) => b.h));
  const lv = lines.filter((x) => x.v >= lo0 * 0.9 && x.v <= hi0 * 1.1);
  const lo = Math.min(lo0, ...lv.map((x) => x.v));
  const hi = Math.max(hi0, ...lv.map((x) => x.v));
  const y = (v) => pad + ((hi - v) / (hi - lo || 1)) * (H - 2 * pad);
  const bw = W / seg.length;
  const maPath = ma.map((v, i) => (v == null ? '' : `${i && ma[i - 1] != null ? 'L' : 'M'}${(i * bw + bw / 2).toFixed(1)} ${y(v).toFixed(1)}`)).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label={label}>
      {box && (
        <rect x={Math.max(0, box.from - off) * bw} y={y(box.hh)} width={(seg.length - Math.max(0, box.from - off)) * bw} height={y(box.ll) - y(box.hh)} fill={mix(box.color, 9)} stroke={mix(box.color, 50)} strokeDasharray="4 3" />
      )}
      {lv.map((x, i) => (
        <g key={x.l + i}>
          <line x1={0} x2={W} y1={y(x.v)} y2={y(x.v)} stroke={x.c} strokeDasharray="5 4" strokeWidth={1} opacity={0.8} />
          <text x={i % 2 ? W - 4 : 4} textAnchor={i % 2 ? 'end' : 'start'} y={y(x.v) - 4} fontSize={10} fill={x.c} style={{ fontFamily: 'IBM Plex Mono, monospace' }}>{x.l} {fmtP(x.v)}</text>
        </g>
      ))}
      <path d={maPath} fill="none" stroke="var(--sky)" strokeWidth={1.2} opacity={0.7} />
      {seg.map((b, i) => {
        const col = b.c >= b.o ? 'var(--lime)' : 'var(--coral)';
        const x = i * bw + bw / 2;
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={y(b.h)} y2={y(b.l)} stroke={col} strokeWidth={1} />
            <rect x={x - bw * 0.32} width={bw * 0.64} y={y(Math.max(b.o, b.c))} height={Math.max(1, Math.abs(y(b.o) - y(b.c)))} fill={col} />
          </g>
        );
      })}
      {fails.filter(([i]) => i >= off).map(([i, d]) => {
        const x = (i - off) * bw + bw / 2;
        const b = bars[i];
        const p = d === 'up' ? `M${x - 4} ${y(b.h) - 10} L${x + 4} ${y(b.h) - 10} L${x} ${y(b.h) - 4}Z` : `M${x - 4} ${y(b.l) + 10} L${x + 4} ${y(b.l) + 10} L${x} ${y(b.l) + 4}Z`;
        return <path key={i + d} d={p} fill="var(--gold)" />;
      })}
    </svg>
  );
}

function ScrFootnote({ thin, extra }) {
  return (
    <p className="f-mono bd-t px-4 md:px-5 py-3 text-[10px] c-subtle">
      Giá điều chỉnh theo sự kiện quyền · kỳ tính theo phiên · đã loại {thin} mã thanh khoản thấp (GTGD TB20 dưới ngưỡng hoặc &lt; 18/20 phiên có giao dịch). {extra}
    </p>
  );
}

function ScrLockedRow({ n, cols, w }) {
  if (!n) return null;
  return (
    <tr>
      <td colSpan={cols} className="!p-0">
        <div className="p-3" style={{ position: 'sticky', left: 0, width: w || undefined }}>
          <Locked rows={1} cols={4} benefit={`Còn ${n} mã ngoài VN30. Gói Pro quét toàn bộ ${fmtInt(TOTAL_TICKERS)} mã.`} />
        </div>
      </td>
    </tr>
  );
}

/** What a screen is for, in one strip under the title: the question it answers, how often it changes, what to do next. */
function ScrIntent({ q, rhythm, action }) {
  return (
    <div className="grid sm:grid-cols-3 gap-px bd mb-4" style={{ background: 'var(--line)' }}>
      {[['Trả lời câu hỏi', q], ['Nhịp cập nhật', rhythm], ['Hành động tiếp theo', action]].map(([k, v]) => (
        <div key={k} className="px-4 py-3 bg-panel">
          <div className="f-mono text-[9.5px] uppercase tracking-[0.14em] c-subtle">{k}</div>
          <div className="text-[13px] mt-1">{v}</div>
        </div>
      ))}
    </div>
  );
}

/** Scatter map used by Tích lũy and Hồi & Điều chỉnh. Points: { id, x, y, r, color, hollow, dim }. */
function ScrScatter({ points, x, y, zones = [], refs = [], sel, onPick, label, height = 300 }) {
  const [ref, w] = useMeasure();
  const W = Math.max(w, 320);
  const H = height;
  const pl = 44;
  const pr = 14;
  const pt = 12;
  const pb = 34;
  const sx = (v) => pl + ((clamp(v, x.min, x.max) - x.min) / (x.max - x.min)) * (W - pl - pr);
  const sy = (v) => pt + ((y.max - clamp(v, y.min, y.max)) / (y.max - y.min)) * (H - pt - pb);
  return (
    <div ref={ref} className="w-full">
      <svg width={W} height={H} role="img" aria-label={label} className="block">
        {zones.map((z) => (
          <g key={z.l}>
            <rect x={sx(z.x0)} y={sy(z.y1)} width={sx(z.x1) - sx(z.x0)} height={sy(z.y0) - sy(z.y1)} fill={mix(z.c, 9)} stroke={mix(z.c, 35)} strokeDasharray="4 3" />
            <text x={sx(z.x0) + 6} y={sy(z.y1) + 14} fontSize={10} fill={z.c} style={{ fontFamily: 'IBM Plex Mono, monospace' }}>{z.l}</text>
          </g>
        ))}
        {x.ticks.map((t) => (
          <g key={'x' + t}>
            <line x1={sx(t)} x2={sx(t)} y1={pt} y2={H - pb} stroke="var(--line)" />
            <text x={sx(t)} y={H - pb + 14} fontSize={10} textAnchor="middle" fill="var(--subtle)" style={{ fontFamily: 'IBM Plex Mono, monospace' }}>{x.fmt(t)}</text>
          </g>
        ))}
        {y.ticks.map((t) => (
          <g key={'y' + t}>
            <line x1={pl} x2={W - pr} y1={sy(t)} y2={sy(t)} stroke="var(--line)" />
            <text x={pl - 6} y={sy(t) + 3} fontSize={10} textAnchor="end" fill="var(--subtle)" style={{ fontFamily: 'IBM Plex Mono, monospace' }}>{y.fmt(t)}</text>
          </g>
        ))}
        {refs.map((r) => (
          <g key={r.l}>
            <line x1={pl} x2={W - pr} y1={sy(r.y)} y2={sy(r.y)} stroke={r.c} strokeDasharray="5 4" />
            <text x={W - pr - 4} y={sy(r.y) - 5} fontSize={10} textAnchor="end" fill={r.c} style={{ fontFamily: 'IBM Plex Mono, monospace' }}>{r.l}</text>
          </g>
        ))}
        <text x={W - pr} y={H - 4} fontSize={10} textAnchor="end" fill="var(--muted-foreground)">{x.label}</text>
        <text x={4} y={pt - 2} fontSize={10} fill="var(--muted-foreground)">{y.label}</text>
        {(() => {
          const out = (() => {
          const placed = [];
          const fits = (b) => b.x0 >= 0 && b.x1 <= W && b.y0 >= 0 && !placed.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0);
          return points.slice().sort((a, b) => (a.dim ? 1 : 0) - (b.dim ? 1 : 0) || b.r - a.r).map((p) => {
            const cx0 = sx(p.x);
            const cy0 = sy(p.y);
            placed.push({ x0: cx0 - p.r, x1: cx0 + p.r, y0: cy0 - p.r, y1: cy0 + p.r });
            return p;
          }).map((p) => {
            const cx0 = sx(p.x);
            const cy0 = sy(p.y);
            const tw = p.id.length * 6.6;
            const opts = [
              { x: cx0 + p.r + 4, y: cy0 + 3.5, a: 'start', b: { x0: cx0 + p.r + 3, x1: cx0 + p.r + 5 + tw, y0: cy0 - 6, y1: cy0 + 6 } },
              { x: cx0 - p.r - 4, y: cy0 + 3.5, a: 'end', b: { x0: cx0 - p.r - 5 - tw, x1: cx0 - p.r - 3, y0: cy0 - 6, y1: cy0 + 6 } },
              { x: cx0, y: cy0 - p.r - 5, a: 'middle', b: { x0: cx0 - tw / 2, x1: cx0 + tw / 2, y0: cy0 - p.r - 15, y1: cy0 - p.r - 3 } },
              { x: cx0, y: cy0 + p.r + 12, a: 'middle', b: { x0: cx0 - tw / 2, x1: cx0 + tw / 2, y0: cy0 + p.r + 2, y1: cy0 + p.r + 14 } },
            ];
            const o = opts.find((q) => fits(q.b));
            if (o) placed.push(o.b);
            return { ...p, lab: o };
          });
          })();
          return (
            <>
              {out.map((p) => {
                const on = sel === p.id;
                return (
                  <g key={p.id} className="cursor-pointer" onClick={() => onPick?.(p.id)} opacity={p.dim ? 0.35 : 1} role="button" aria-label={`${p.id}: ${x.label} ${x.fmt(p.x)}, ${y.label} ${y.fmt(p.y)}`}>
                    <circle cx={sx(p.x)} cy={sy(p.y)} r={p.r + (on ? 2 : 0)} fill={p.hollow ? 'var(--panel)' : mix(p.color, 70)} stroke={p.color} strokeWidth={on ? 2.2 : 1.4} />
                  </g>
                );
              })}
              {out.map((p) => {
                const on = sel === p.id;
                if (!p.lab && !on) return null;
                return (
                  <text key={p.id + '-l'} x={p.lab ? p.lab.x : sx(p.x) + p.r + 4} y={p.lab ? p.lab.y : sy(p.y) + 3.5} textAnchor={p.lab ? p.lab.a : 'start'} fontSize={10.5} fill={on ? 'var(--foreground)' : 'var(--muted-foreground)'} opacity={p.dim ? 0.5 : 1} pointerEvents="none" style={{ fontFamily: 'IBM Plex Mono, monospace' }}>{p.id}</text>
                );
              })}
            </>
          );
        })()}
      </svg>
    </div>
  );
}

const SCR_HEAT_CAP = { d1: 0.07, w1: 0.12, m1: 0.25, m3: 0.5, ytd: 0.8 };
const PERF_PERIOD_L = { d1: 'Hôm nay', w1: '1 tuần', m1: '1 tháng', m3: '3 tháng', ytd: 'Từ đầu năm' };
const PERF_SCOPES = [{ v: 'all', l: 'Toàn thị trường' }, { v: 'vn30', l: 'VN30' }, { v: 'HOSE', l: 'HOSE' }, { v: 'HNX', l: 'HNX' }, { v: 'UPCOM', l: 'UPCOM' }];

/* ---------- 1. Hiệu suất: leaderboard (who leads, now) ---------- */
function PerfPage() {
  const { tier, live, go, freshEff, watch, toggleWatch } = useApp();
  const [qf, setQf] = useState(SCR_QF);
  const [per, setPer] = useState('d1');
  const [by, setBy] = useState('ret');
  const [view, setView] = useState('race');
  const [adv, setAdv] = useState(false);
  const advRef = useRef(null);
  const closeAdv = useCallback(() => setAdv(false), []);
  useDismiss(advRef, adv, closeAdv);
  const free = tier === 'free';
  const scope = free || qf.vn30 ? 'vn30' : qf.ex;
  const setScope = (v) => setQf((q) => ({ ...q, vn30: v === 'vn30', ex: v === 'vn30' || v === 'all' ? 'all' : v }));
  const advN = (by !== 'ret') + (qf.minVal !== SCR_QF.minVal) + (qf.hideLocked !== SCR_QF.hideLocked);
  const dirty = advN > 0 || qf.sector || (!free && scope !== 'all');
  const reset = () => {
    setQf(SCR_QF);
    setBy('ret');
  };
  const { rows, thin } = scrUniverse(qf);
  const pool = tier === 'free' ? rows.filter((x) => x.s.vn30) : rows;
  const lockedN = rows.length - pool.length;
  const ret = (x, p = per) => scrRet(x.m, live[x.s.t], p);
  const key = (x) => (by === 'ret' ? ret(x) : ret(x) / (x.m.sigma * Math.sqrt(scrN(x.m, per))));
  const ranked = pool.slice().sort((a, b) => key(b) - key(a) || b.m.value20 - a.m.value20 || a.s.t.localeCompare(b.s.t));
  const top = ranked.slice(0, 20);
  const keys = top.map((x) => x.s.t);
  const frozen = useFrozenOrder(keys, per + by + JSON.stringify(qf) + tier);
  const byT = Object.fromEntries(top.map((x) => [x.s.t, x]));
  const shown = frozen.shown.map((k) => byT[k]).filter(Boolean);
  const streaming = freshEff === 'realtime';
  const rets = pool.map((x) => ret(x)).sort((a, b) => a - b);
  const median = rets.length ? rets[Math.floor(rets.length / 2)] : 0;
  const upShare = rets.length ? rets.filter((r) => r > 0).length / rets.length : 0;
  const sectors = Object.values(
    pool.reduce((acc, x) => {
      const k = x.s.sector;
      acc[k] = acc[k] || { id: k, name: SECTOR_MAP[k]?.short ?? k, sum: 0, n: 0 };
      acc[k].sum += ret(x);
      acc[k].n++;
      return acc;
    }, {}),
  ).map((g) => ({ ...g, avg: g.sum / g.n })).sort((a, b) => b.avg - a.avg);
  const secMax = Math.max(0.0001, ...sectors.map((g) => Math.abs(g.avg)));
  const maxAbs = Math.max(0.0001, ...shown.map((x) => Math.abs(ret(x))));
  const podium = shown.slice(0, 3);
  const rest = shown.slice(3);
  const Delta = ({ t, i }) => {
    const d = i - keys.indexOf(t);
    return streaming && d !== 0 ? <span className="text-[10px] ml-1" style={{ color: d > 0 ? 'var(--lime)' : 'var(--coral)' }} title="Thứ hạng nếu xếp lại ngay">{d > 0 ? '▲' : '▼'}{Math.abs(d)}</span> : null;
  };
  return (
    <>
      <PageTitle eyebrow="07 / BỘ LỌC · HIỆU SUẤT" title="Ai đang dẫn đầu." desc="Mã tăng mạnh nhất theo khoảng thời gian bạn chọn, cập nhật theo giá trong phiên." />
      <ScrIntent q="Mã và ngành nào đang tăng mạnh nhất, ở kỳ nào?" rhythm="Trong phiên: giá mỗi tick, thứ hạng xếp lại mỗi 10 giây" action="Mở mã dẫn đầu, thêm vào watchlist" />
      <div className="bd bg-panel mb-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 bd-b">
          <span className="text-[13.5px]">Tăng mạnh nhất</span>
          <div className="max-w-full overflow-x-auto scroll-thin" style={{ whiteSpace: 'nowrap' }}>
            <Segmented label="Khoảng thời gian" value={per} onChange={setPer} options={SCR_PERIODS.map((p) => ({ v: p.v, l: PERF_PERIOD_L[p.v] }))} />
          </div>
          <span className="ml-auto flex items-center gap-2">
            <Freshness small />
            {streaming && (
              <button className="btn btn-g btn-sm !px-2" onClick={frozen.resort} title="Thứ hạng tự xếp lại mỗi 10 giây. Bấm để xếp ngay." aria-label="Xếp lại thứ hạng ngay">
                <RefreshCw size={12} />
              </button>
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
          <span className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle mr-1">Phạm vi</span>
          <div className="max-w-full overflow-x-auto scroll-thin" style={{ whiteSpace: 'nowrap' }}>
          <Segmented size="sm" label="Phạm vi" value={scope} onChange={setScope} options={PERF_SCOPES.map((o) => ({ ...o, locked: free && o.v !== 'vn30', lockNote: 'Gói Pro xếp hạng toàn thị trường' }))} />
          </div>
          {qf.sector && (
            <button className="btn btn-g btn-sm" onClick={() => setQf((q) => ({ ...q, sector: '' }))} aria-label="Bỏ lọc ngành">
              Ngành: {SECTOR_MAP[qf.sector]?.short} <X size={11} />
            </button>
          )}
          {by === 'risk' && (
            <button className="btn btn-g btn-sm" onClick={() => setBy('ret')} aria-label="Xếp lại theo mức tăng">
              Xếp theo: tăng ổn định <X size={11} />
            </button>
          )}
          {dirty && <button className="text-[12px] c-subtle hv-lime underline underline-offset-2" onClick={reset}>Đặt lại</button>}
          <span className="ml-auto relative" ref={advRef}>
            <button className={cx('btn btn-sm', advN ? 'btn-p' : 'btn-g')} aria-expanded={adv} aria-haspopup="dialog" onClick={() => setAdv((x) => !x)}>
              <SlidersHorizontal size={12} /> Tuỳ chỉnh{advN ? ` · ${advN}` : ''}
            </button>
            {adv && (
              <div role="dialog" aria-label="Tuỳ chỉnh xếp hạng" className="absolute right-0 top-full mt-1.5 z-20 w-[290px] bd bg-panel p-4 space-y-4" style={{ boxShadow: '0 12px 32px rgba(0,0,0,.18)' }}>
                <div>
                  <div className="text-[12.5px] mb-1.5">Xếp theo</div>
                  <Segmented size="sm" label="Xếp theo" value={by} onChange={setBy} options={[{ v: 'ret', l: 'Mức tăng' }, { v: 'risk', l: 'Tăng ổn định' }]} />
                  <p className="text-[11.5px] c-subtle mt-1.5">Tăng ổn định = mức tăng chia cho độ dao động hằng ngày. Đẩy mã tăng đều lên trên mã chỉ có một phiên trần.</p>
                </div>
                <div>
                  <div className="text-[12.5px] mb-1.5">Thanh khoản tối thiểu</div>
                  <select className="hm-input !h-8 !text-[12.5px]" aria-label="GTGD tối thiểu" value={qf.minVal} onChange={(e) => setQf((q) => ({ ...q, minVal: +e.target.value }))}>
                    {[1, 5, 20, 50, 200].map((v) => <option key={v} value={v}>GTGD TB 20 phiên ≥ {v} tỷ</option>)}
                  </select>
                </div>
                <label className="flex items-start gap-2 text-[12.5px] cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={qf.hideLocked} onChange={(e) => setQf((q) => ({ ...q, hideLocked: e.target.checked }))} />
                  <span>Ẩn mã đang khoá trần/sàn<span className="block text-[11.5px] c-subtle">Giá khoá trần/sàn chưa phải giá cân bằng.</span></span>
                </label>
              </div>
            )}
          </span>
        </div>
      </div>

      <div className="flex sm:grid sm:grid-cols-3 gap-3 mb-3 overflow-x-auto sm:overflow-visible scroll-thin snap-x snap-mandatory pb-1 sm:pb-0">
        {podium.map(({ s, m }, i) => {
          const lv = live[s.t];
          const r = ret({ s, m });
          const spark = m.bars.slice(-21).map((b) => b.c);
          spark[spark.length - 1] = lv.p;
          return (
            <button key={s.t} onClick={() => go('stock', s.t)} className={cx('bd bg-panel text-left p-4 hv-border transition-colors shrink-0 w-[78%] sm:w-auto snap-start', i === 0 && 'hm-glow')}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="f-mono text-[10px] c-subtle">HẠNG {String(i + 1).padStart(2, '0')}<Delta t={s.t} i={i} /></div>
                  <div className="f-mono text-[20px] mt-1">{s.t}</div>
                  <div className="text-[11.5px] c-subtle truncate max-w-[180px]">{s.name}</div>
                </div>
                <ScrLimitBadge m={m} />
              </div>
              <div className="num text-[34px] leading-none mt-3" style={{ color: toneColor(r) }}>{fmtR(r)}</div>
              <div className="f-mono text-[10px] c-subtle mt-1">{PERF_PERIOD_L[per].toUpperCase()}</div>
              <div className="flex items-end justify-between gap-2 mt-3">
                <div className="text-[11.5px] c-muted leading-relaxed">
                  <div>Giá <ScrPrice s={s} m={m} lv={lv} /></div>
                  <div>KL <span className="num">{m.volX.toFixed(2)}×</span> · <span className="num">{fmtInt(m.value20)}</span> tỷ</div>
                </div>
                <Spark data={spark} w={110} h={36} color={toneColor(spark[spark.length - 1] - spark[0])} />
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-12 gap-3">
        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow={view === 'race' && shown.length > 3 ? `HẠNG 4–${shown.length}` : `TOP ${shown.length}`}
          title={view === 'race' ? `Bảng xếp hạng · ${PERF_PERIOD_L[per].toLowerCase()}` : 'Tăng đều qua các kỳ hay chỉ một lúc'}
          right={<Segmented size="sm" label="Kiểu xem" value={view} onChange={setView} options={[{ v: 'race', l: 'Xếp hạng' }, { v: 'matrix', l: 'So sánh các kỳ' }]} />}
          noPad
        >
          {view === 'race' ? (
            <ol>
              <li aria-hidden className="grid grid-cols-[44px_88px_1fr_auto] sm:grid-cols-[44px_110px_70px_1fr_64px_28px] gap-3 px-4 md:px-5 py-2 f-mono text-[9.5px] uppercase tracking-[0.1em] c-subtle bd-b">
                <span>#</span>
                <span>Mã</span>
                <span className="hidden sm:block text-right">Giá</span>
                <span className="text-right">Mức tăng {PERF_PERIOD_L[per].toLowerCase()}</span>
                <span className="hidden sm:block text-right" title="Khối lượng hôm nay / trung bình 20 phiên">KL/TB20</span>
                <span className="hidden sm:block" />
              </li>
              {rest.map((x, j) => {
                const { s, m } = x;
                const i = j + 3;
                const r = ret(x);
                const lv = live[s.t];
                return (
                  <li key={s.t} className="grid grid-cols-[44px_88px_1fr_auto] sm:grid-cols-[44px_110px_70px_1fr_64px_28px] items-center gap-3 px-4 md:px-5 py-2.5 bd-t first:border-0 row-h">
                    <span className="num text-[12px] c-subtle">{String(i + 1).padStart(2, '0')}<Delta t={s.t} i={i} /></span>
                    <ScrTicker s={s} />
                    <span className="hidden sm:block text-right"><ScrPrice s={s} m={m} lv={lv} /></span>
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="relative h-2.5 flex-1 bg-panel2" aria-hidden>
                        <span className="absolute inset-y-0 left-0" style={{ width: `${(Math.abs(r) / maxAbs) * 100}%`, background: toneColor(r), opacity: 0.8 }} />
                      </span>
                      <span className="num text-[12.5px] w-[60px] text-right" style={{ color: toneColor(r) }}>{fmtR(r)}</span>
                    </span>
                    <span className="hidden sm:block num text-[11.5px] text-right" style={{ color: m.volX >= 1.5 ? 'var(--lime)' : 'var(--muted-foreground)' }}>{m.volX.toFixed(2)}×</span>
                    <button className="hidden sm:inline-flex justify-center" onClick={() => toggleWatch(s.t)} aria-label={watch.includes(s.t) ? `Bỏ ${s.t} khỏi watchlist` : `Thêm ${s.t} vào watchlist`} aria-pressed={watch.includes(s.t)}>
                      <Star size={13} className={watch.includes(s.t) ? 'c-gold' : 'c-subtle'} fill={watch.includes(s.t) ? 'currentColor' : 'none'} />
                    </button>
                  </li>
                );
              })}
              {!shown.length && <li className="p-4"><EmptyState title="Không mã nào trong bộ lọc" desc="Nới ngưỡng GTGD hoặc bỏ lọc sàn/ngành." /></li>}
            </ol>
          ) : (
            <div className="overflow-x-auto scroll-thin">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-10">#</th>
                    <th style={stickyCell}>Mã</th>
                    {SCR_PERIODS.map((p) => <th key={p.v} className="r" style={p.v === per ? { color: 'var(--lime)' } : undefined}>{PERF_PERIOD_L[p.v]}</th>)}
                    <th className="r" title="Số kỳ có lợi suất dương">Kỳ tăng</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((x, i) => {
                    const vals = SCR_PERIODS.map((p) => ret(x, p.v));
                    const pos = vals.filter((v) => v > 0).length;
                    return (
                      <tr key={x.s.t} className="row-h cursor-pointer" onClick={() => go('stock', x.s.t)}>
                        <td className="num text-[12px] c-subtle">{String(i + 1).padStart(2, '0')}</td>
                        <td style={stickyCell}><ScrTicker s={x.s} /></td>
                        {SCR_PERIODS.map((p, k) => {
                          const v = vals[k];
                          const a = clamp(Math.abs(v) / SCR_HEAT_CAP[p.v], 0.06, 1) * 46;
                          return <td key={p.v} className="r num text-[12px]" style={{ background: mix(v >= 0 ? 'var(--lime)' : 'var(--coral)', a), color: 'var(--foreground)' }}>{fmtR(v)}</td>;
                        })}
                        <td className="r">
                          <span className="inline-flex gap-[3px]" aria-label={`${pos} trên 5 kỳ tăng`}>
                            {vals.map((v, k) => <span key={k} className="w-1.5 h-3" style={{ background: v > 0 ? 'var(--lime)' : 'var(--line)' }} />)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {lockedN > 0 && <div className="p-3 bd-t"><Locked rows={1} cols={4} benefit={`Còn ${lockedN} mã ngoài VN30. Gói Pro xếp hạng toàn bộ ${fmtInt(TOTAL_TICKERS)} mã.`} /></div>}
          <ScrFootnote thin={thin} extra={streaming ? 'Thứ hạng tự xếp lại mỗi 10 giây; ▲▼ là hạng nếu xếp lại ngay.' : ''} />
          <ScrMethod
            items={[
              ['Hôm nay', 'Giá / giá tham chiếu − 1. UPCOM: tham chiếu là giá bình quân phiên trước'],
              ['1 tuần · 1 tháng · 3 tháng', 'r_n = C_t / C_(t−n) − 1, n = 5 · 21 · 63 phiên, giá điều chỉnh'],
              ['Từ đầu năm', 'C_t / giá đóng cửa phiên cuối năm trước − 1'],
              ['Tăng ổn định', 'r_n / (σ_ngày,63 × √n): tách mã tăng đều khỏi mã chỉ có một phiên trần'],
              ['Ngành', 'Trung bình lợi suất các mã trong bộ lọc, cùng kỳ'],
              ['Đủ dữ liệu', '≥ n+1 phiên và ≥ 18/20 phiên gần nhất có giao dịch. Hoà: GTGD TB20, rồi mã'],
            ]}
            note="Trong phiên chỉ giá thay đổi: các mốc C_(t−n) được tính sẵn mỗi đêm."
          />
        </Panel>

        <div className="col-span-12 xl:col-span-4 grid md:grid-cols-2 xl:grid-cols-1 gap-3 content-start">
          <Panel eyebrow="ĐỘ RỘNG" title={`${Math.round(upShare * 100)}% mã tăng · ${PERF_PERIOD_L[per].toLowerCase()}`}>
            <div className="relative h-2 bg-panel2" aria-hidden>
              <span className="absolute inset-y-0 left-0" style={{ width: `${upShare * 100}%`, background: 'var(--lime)', opacity: 0.8 }} />
            </div>
            <dl className="grid grid-cols-2 gap-3 mt-4 text-[12px]">
              <div><dt className="c-subtle">Trung vị</dt><dd className="num text-[18px]" style={{ color: toneColor(median) }}>{fmtR(median)}</dd></div>
              <div><dt className="c-subtle">Có phiên trần (5 phiên)</dt><dd className="num text-[18px]">{pool.filter((x) => x.m.ceil5 > 0).length}</dd></div>
            </dl>
            <p className="text-[12px] c-muted mt-3">{upShare >= 0.6 ? 'Sức mạnh lan rộng: đa số mã cùng tăng.' : upShare <= 0.4 ? 'Thị trường phân hoá: chỉ một nhóm nhỏ dẫn đầu.' : 'Tăng giảm đan xen.'}</p>
          </Panel>
          <Panel eyebrow="THEO NGÀNH" title="Ngành nào kéo bảng xếp hạng" noPad>
            <ul>
              {sectors.map((g) => (
                <li key={g.id}>
                  <button className={cx('w-full grid grid-cols-[1fr_90px_56px] items-center gap-3 px-4 md:px-5 py-2 text-left bd-t row-h', qf.sector === g.id && 'hm-glow')} onClick={() => setQf((q) => ({ ...q, sector: q.sector === g.id ? '' : g.id }))} aria-pressed={qf.sector === g.id}>
                    <span className="text-[12.5px] truncate">{g.name} <span className="c-subtle text-[11px]">· {g.n}</span></span>
                    <span className="relative h-2 bg-panel2" aria-hidden>
                      <span className="absolute inset-y-0 left-0" style={{ width: `${(Math.abs(g.avg) / secMax) * 100}%`, background: toneColor(g.avg), opacity: 0.8 }} />
                    </span>
                    <span className="num text-[12px] text-right" style={{ color: toneColor(g.avg) }}>{fmtR(g.avg)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="f-mono bd-t px-4 md:px-5 py-2.5 text-[10px] c-subtle">Bấm một ngành để lọc bảng xếp hạng.</p>
          </Panel>
        </div>
      </div>
      <Disclaimer className="mt-3" />
    </>
  );
}

/* ---------- 2. Tích lũy: same shape as Hiệu suất (who is being accumulated, weeks) ---------- */
const ACC_GROUPS = [
  { v: 'acc', l: 'Đang tích lũy' },
  { v: 'dist', l: 'Đang phân phối' },
  { v: 'near', l: 'Sắp đủ điều kiện' },
];
const ACC_SORTS = [
  { v: 'score', l: 'Điểm' },
  { v: 'len', l: 'Số phiên' },
  { v: 'top', l: 'Sát đỉnh hộp' },
];
const accSummary = (a) =>
  `Đi ngang ${a.N} phiên trong hộp ${fmtP(a.LL)}–${fmtP(a.HH)} (rộng ${(a.width * 100).toFixed(1)}%). Khối lượng gấp ${a.volBoost.toFixed(1)}× so với trước hộp, ${a.cls === 'acc' ? 'dòng tiền đang vào' : a.cls === 'dist' ? 'dòng tiền đang ra' : 'dòng tiền chưa rõ hướng'} (CMF ${a.cmf >= 0 ? '+' : MINUS}${Math.abs(a.cmf).toFixed(2)}).`;
const accTrigger = (a) => (a.cls === 'dist' ? { l: `Đóng cửa < ${fmtP(a.LL)}`, v: a.LL } : { l: `Đóng cửa > ${fmtP(+(a.HH + tickOf(a.HH)).toFixed(2))}`, v: +(a.HH + tickOf(a.HH)).toFixed(2) });

/** Expanded view of one name: summary, box chart, conditions, trigger and alert. */
function AccDetail({ s, m, alerted, onAlert }) {
  const { live, go } = useApp();
  const a = m.acc;
  const lv = live[s.t];
  const C = ACC_CLASS[a.cls];
  const pos = clamp((lv.p - a.LL) / (a.HH - a.LL || 1), 0, 1);
  const trig = accTrigger(a);
  const dist = a.cls === 'dist';
  const checks = [
    ['Hộp ≥ 20 phiên, rộng ≤ 12%', a.checks.box, `${a.N} phiên · ${(a.width * 100).toFixed(1)}%`],
    ['Đi ngang (ER ≤ 0,30)', a.checks.er, a.er.toFixed(2)],
    ['Khối lượng ≥ 1,5× trước hộp', a.checks.vol, a.volBoost.toFixed(2) + '×'],
    ['Phá vỡ hụt cả hai chiều', a.checks.fails, `${a.failUp}↑ ${a.failDn}↓`],
  ];
  return (
    <div className="grid xl:grid-cols-[minmax(0,1fr)_300px] gap-4 p-4 md:p-5" style={{ background: 'var(--panel-2)' }}>
      <div className="min-w-0">
        <p className="text-[13px] c-muted leading-relaxed">{accSummary(a)}</p>
        <ScrCandles bars={m.bars} n={120} box={{ from: m.bars.length - a.N, hh: a.HH, ll: a.LL, color: C.c }} fails={a.failAt} label={`Biểu đồ ${s.t} với hộp ${a.N} phiên`} />
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 f-mono text-[10px] c-subtle">
          <span>120 phiên</span>
          <span><span style={{ color: C.c }}>▭</span> hộp {a.N} phiên</span>
          <span><span className="c-gold">▼▲</span> phá vỡ hụt</span>
          <span><span className="c-sky">—</span> MA50</span>
          <span>{a.pre60 < -0.1 ? 'Trước hộp: giảm' : a.pre60 > 0.1 ? 'Trước hộp: tăng' : 'Trước hộp: đi ngang'} {fmtR(a.pre60, 0)}</span>
        </div>
      </div>
      <div className="grid gap-4 content-start">
        <div>
          <div className="flex justify-between f-mono text-[10px] c-subtle"><span>Đáy {fmtP(a.LL)}</span><span>Đỉnh {fmtP(a.HH)}</span></div>
          <div className="relative h-2 bg-panel mt-1.5" aria-label={`Vị trí trong hộp ${Math.round(pos * 100)}%`}>
            <span className="absolute inset-y-0 left-0" style={{ width: `${pos * 100}%`, background: C.c, opacity: 0.35 }} />
            <span className="absolute top-1/2 w-2.5 h-2.5 -translate-y-1/2 -translate-x-1/2" style={{ left: `${pos * 100}%`, background: 'var(--foreground)' }} />
          </div>
          <ul className="mt-3 grid gap-1.5">
            {checks.map(([l, ok, v]) => (
              <li key={l} className="flex items-center gap-2 text-[12px]">
                {ok ? <Check size={12} className="c-lime shrink-0" aria-label="đạt" /> : <X size={12} className="c-coral shrink-0" aria-label="chưa đạt" />}
                <span className={cx('flex-1', !ok && 'c-muted')}>{l}</span>
                <span className="f-mono text-[11px] c-muted">{v}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="bd bg-panel p-3.5">
          <div className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle">{dist ? 'Cảnh báo khi' : 'Kích hoạt khi'}</div>
          <div className="num text-[19px] mt-1">{trig.l}</div>
          <div className="text-[11.5px] c-muted mt-0.5">{dist ? 'Thủng đáy hộp: bên lớn đã xả xong.' : 'Khối lượng ≥ 1,4× TB20.'} Còn cách {fmtR(Math.abs(trig.v / lv.p - 1))}.</div>
          <div className="flex flex-wrap gap-2 mt-3">
            <button className={cx('btn btn-sm', alerted ? 'btn-g' : 'btn-p')} onClick={() => onAlert(s.t)} aria-pressed={alerted}>
              {alerted ? <><Check size={12} /> Đã đặt cảnh báo</> : <><Bell size={12} /> Đặt cảnh báo</>}
            </button>
            <button className="btn btn-g btn-sm" onClick={() => go('stock', s.t)}>Bàn phân tích <ArrowRight size={12} /></button>
          </div>
        </div>
      </div>
    </div>
  );
}

function AccPage() {
  const { tier, live, session } = useApp();
  const [qf, setQf] = useState(SCR_QF);
  const [grp, setGrp] = useState('acc');
  const [sortBy, setSortBy] = useState('score');
  const [open, setOpen] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [adv, setAdv] = useState(false);
  const advRef = useRef(null);
  const closeAdv = useCallback(() => setAdv(false), []);
  useDismiss(advRef, adv, closeAdv);
  const free = tier === 'free';
  const scope = free || qf.vn30 ? 'vn30' : qf.ex;
  const setScope = (v) => setQf((q) => ({ ...q, vn30: v === 'vn30', ex: v === 'vn30' || v === 'all' ? 'all' : v }));
  const advN = (sortBy !== 'score') + (qf.minVal !== SCR_QF.minVal) + (qf.hideLocked !== SCR_QF.hideLocked);
  const dirty = advN > 0 || qf.sector || (!free && scope !== 'all');
  const reset = () => {
    setQf(SCR_QF);
    setSortBy('score');
  };
  const { rows, thin } = scrUniverse(qf);
  const pool = free ? rows.filter((x) => x.s.vn30) : rows;
  const lockedN = rows.length - pool.length;
  const missing = (m) => Object.values(m.acc.checks).filter((x) => !x).length;
  const inGroup = (m, g) => (g === 'near' ? !m.acc.pass && missing(m) === 1 : m.acc.pass && m.acc.cls === g);
  const count = (g) => pool.filter(({ m }) => inGroup(m, g)).length;
  const posOf = ({ s, m }) => clamp((live[s.t].p - m.acc.LL) / (m.acc.HH - m.acc.LL || 1), 0, 1);
  const keyOf = (x) => (sortBy === 'len' ? x.m.acc.N : sortBy === 'top' ? posOf(x) : x.m.acc.score);
  const list = pool.filter(({ m }) => inGroup(m, grp)).sort((a, b) => keyOf(b) - keyOf(a) || b.m.acc.score - a.m.acc.score || a.s.t.localeCompare(b.s.t));
  const podium = list.slice(0, 3);
  const rest = list.slice(3);
  const G = ACC_GROUPS.find((g) => g.v === grp);
  const passed = pool.filter(({ m }) => m.acc.pass);
  const nAcc = passed.filter(({ m }) => m.acc.cls === 'acc').length;
  const nDist = passed.filter(({ m }) => m.acc.cls === 'dist').length;
  const nTop = passed.filter((x) => x.m.acc.cls === 'acc' && posOf(x) >= 0.8).length;
  const avgN = passed.length ? Math.round(scrMean(passed.map(({ m }) => m.acc.N))) : 0;
  const accShare = nAcc + nDist ? nAcc / (nAcc + nDist) : 0;
  const sectors = Object.values(
    pool.filter(({ m }) => inGroup(m, grp)).reduce((acc, { s }) => {
      const k = s.sector;
      acc[k] = acc[k] || { id: k, name: SECTOR_MAP[k]?.short ?? k, n: 0 };
      acc[k].n++;
      return acc;
    }, {}),
  ).sort((a, b) => b.n - a.n);
  const secMax = Math.max(1, ...sectors.map((g) => g.n));
  const toggleAlert = (t) => setAlerts((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]));
  const toggle = (t) => setOpen((x) => (x === t ? null : t));
  const pickOnMap = (t) => {
    setOpen(t);
    setTimeout(() => document.getElementById(`acc-${t}`)?.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'start' }), 80);
  };
  const openPodium = podium.find((x) => x.s.t === open);
  const Bell2 = ({ t }) => {
    const on = alerts.includes(t);
    return (
      <button className="inline-flex justify-center" onClick={(e) => { e.stopPropagation(); toggleAlert(t); }} aria-label={on ? `Bỏ cảnh báo ${t}` : `Đặt cảnh báo vượt hộp cho ${t}`} aria-pressed={on} title={on ? 'Đã đặt cảnh báo' : 'Đặt cảnh báo khi vượt hộp'}>
        <Bell size={13} className={on ? 'c-gold' : 'c-subtle'} fill={on ? 'currentColor' : 'none'} />
      </button>
    );
  };
  const ROW = 'grid grid-cols-[36px_minmax(0,1fr)_56px_28px] sm:grid-cols-[44px_110px_minmax(0,1fr)_56px_56px_110px_28px] items-center gap-3';
  return (
    <>
      <PageTitle eyebrow="07 / BỘ LỌC · TÍCH LŨY" title="Ai đang gom hàng trong im lặng." desc="Mã đi ngang trong hộp hẹp nhiều tuần với khối lượng cao bất thường. Danh sách để theo dõi và đặt cảnh báo, chưa phải tín hiệu mua." />
      <ScrIntent q="Mã nào đang được gom (hoặc xả) trước khi có xu hướng?" rhythm={session === 'live' ? 'Cuối phiên. Điểm và hộp đang tạm, chốt lúc 15:00' : 'Cuối phiên, chốt 06/11'} action="Đặt cảnh báo khi giá vượt đỉnh hộp" />
      <div className="bd bg-panel mb-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 bd-b">
          <span className="text-[13.5px]">Đang xem</span>
          <div className="max-w-full overflow-x-auto scroll-thin" style={{ whiteSpace: 'nowrap' }}>
            <Segmented label="Nhóm" value={grp} onChange={(v) => { setGrp(v); setOpen(null); }} options={ACC_GROUPS.map((g) => ({ v: g.v, l: `${g.l} · ${count(g.v)}` }))} />
          </div>
          <span className="ml-auto"><Freshness small /></span>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
          <span className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle mr-1">Phạm vi</span>
          <div className="max-w-full overflow-x-auto scroll-thin" style={{ whiteSpace: 'nowrap' }}>
            <Segmented size="sm" label="Phạm vi" value={scope} onChange={setScope} options={PERF_SCOPES.map((o) => ({ ...o, locked: free && o.v !== 'vn30', lockNote: 'Gói Pro quét toàn thị trường' }))} />
          </div>
          {qf.sector && (
            <button className="btn btn-g btn-sm" onClick={() => setQf((q) => ({ ...q, sector: '' }))} aria-label="Bỏ lọc ngành">
              Ngành: {SECTOR_MAP[qf.sector]?.short} <X size={11} />
            </button>
          )}
          {sortBy !== 'score' && (
            <button className="btn btn-g btn-sm" onClick={() => setSortBy('score')} aria-label="Xếp lại theo điểm">
              Xếp theo: {ACC_SORTS.find((o) => o.v === sortBy).l.toLowerCase()} <X size={11} />
            </button>
          )}
          {dirty && <button className="text-[12px] c-subtle hv-lime underline underline-offset-2" onClick={reset}>Đặt lại</button>}
          <span className="ml-auto relative" ref={advRef}>
            <button className={cx('btn btn-sm', advN ? 'btn-p' : 'btn-g')} aria-expanded={adv} aria-haspopup="dialog" onClick={() => setAdv((x) => !x)}>
              <SlidersHorizontal size={12} /> Tuỳ chỉnh{advN ? ` · ${advN}` : ''}
            </button>
            {adv && (
              <div role="dialog" aria-label="Tuỳ chỉnh danh sách" className="absolute right-0 top-full mt-1.5 z-20 w-[290px] bd bg-panel p-4 space-y-4" style={{ boxShadow: '0 12px 32px rgba(0,0,0,.18)' }}>
                <div>
                  <div className="text-[12.5px] mb-1.5">Xếp theo</div>
                  <Segmented size="sm" label="Xếp theo" value={sortBy} onChange={setSortBy} options={ACC_SORTS} />
                  <p className="text-[11.5px] c-subtle mt-1.5">Sát đỉnh hộp = giá đang ở gần đỉnh nhất, gần điểm kích hoạt nhất.</p>
                </div>
                <div>
                  <div className="text-[12.5px] mb-1.5">Thanh khoản tối thiểu</div>
                  <select className="hm-input !h-8 !text-[12.5px]" aria-label="GTGD tối thiểu" value={qf.minVal} onChange={(e) => setQf((q) => ({ ...q, minVal: +e.target.value }))}>
                    {[1, 5, 20, 50, 200].map((v) => <option key={v} value={v}>GTGD TB 20 phiên ≥ {v} tỷ</option>)}
                  </select>
                </div>
                <label className="flex items-start gap-2 text-[12.5px] cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={qf.hideLocked} onChange={(e) => setQf((q) => ({ ...q, hideLocked: e.target.checked }))} />
                  <span>Ẩn mã đang khoá trần/sàn<span className="block text-[11.5px] c-subtle">Giá khoá trần/sàn chưa phải giá cân bằng.</span></span>
                </label>
              </div>
            )}
          </span>
        </div>
      </div>

      <Panel className="mb-3" eyebrow={`${list.length} MÃ · BẢN ĐỒ`} title="Hộp càng dài, khối lượng càng lớn càng đáng chú ý" right={<span className="f-mono text-[10px] c-subtle">Chấm to = điểm cao · bấm để xem chi tiết</span>}>
        <ScrScatter
          points={list.map(({ s, m }) => ({ id: s.t, x: m.acc.N, y: m.acc.volBoost, r: 4 + m.acc.score / 22, color: m.acc.pass ? ACC_CLASS[m.acc.cls].c : 'var(--gold)' }))}
          sel={open}
          onPick={pickOnMap}
          height={260}
          label="Bản đồ tích lũy: số phiên trong hộp và khối lượng so với trước hộp"
          x={{ min: 20, max: 125, ticks: [20, 40, 60, 80, 100, 120], fmt: (v) => String(v), label: 'Số phiên trong hộp →' }}
          y={{ min: 0.7, max: 2.7, ticks: [1, 1.5, 2, 2.5], fmt: (v) => v.toFixed(1) + '×', label: 'KL hộp / trước hộp' }}
          refs={[{ y: SCR_P.volMin, l: 'Ngưỡng 1,5×', c: 'var(--gold)' }]}
        />
      </Panel>

      <div className="flex sm:grid sm:grid-cols-3 gap-3 mb-3 overflow-x-auto sm:overflow-visible scroll-thin snap-x snap-mandatory pb-1 sm:pb-0">
        {podium.map((x, i) => {
          const { s, m } = x;
          const a = m.acc;
          const C = ACC_CLASS[a.cls];
          const lv = live[s.t];
          const on = open === s.t;
          return (
            <div key={s.t} id={`acc-${s.t}`} role="button" tabIndex={0} aria-expanded={on} onClick={() => toggle(s.t)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle(s.t))} className={cx('bd bg-panel text-left p-4 hv-border transition-colors shrink-0 w-[78%] sm:w-auto snap-start cursor-pointer', (i === 0 || on) && 'hm-glow')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="f-mono text-[10px] c-subtle">HẠNG {String(i + 1).padStart(2, '0')}</div>
                  <div className="f-mono text-[20px] mt-1">{s.t}</div>
                  <div className="text-[11.5px] c-subtle truncate max-w-[180px]">{s.name}</div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <Pill size="sm" color={a.pass ? C.c : 'var(--gold)'}>{a.pass ? C.l : 'Thiếu 1 điều kiện'}</Pill>
                  {a.cls === 'acc' && posOf(x) >= 0.8 && <span className="f-mono text-[9.5px] c-gold">SÁT ĐỈNH HỘP</span>}
                </div>
              </div>
              <div className="flex items-end gap-2 mt-3">
                <span className="num text-[34px] leading-none" style={{ color: scoreColor(a.score) }}>{a.score}</span>
                <span className="f-mono text-[10px] c-subtle mb-1">/100 ĐIỂM</span>
              </div>
              <div className="-mx-1 mt-2">
                <ScrCandles bars={m.bars} n={70} box={{ from: m.bars.length - a.N, hh: a.HH, ll: a.LL, color: C.c }} label={`Biểu đồ ${s.t} với hộp ${a.N} phiên`} />
              </div>
              <div className="flex items-end justify-between gap-2 mt-2">
                <div className="text-[11.5px] c-muted leading-relaxed">
                  <div><span className="num">{a.N}</span> phiên · KL <span className="num">{a.volBoost.toFixed(1)}×</span> · Giá <ScrPrice s={s} m={m} lv={lv} /></div>
                  <div>{a.cls === 'dist' ? 'Cảnh báo khi' : 'Kích hoạt khi'} <span className="num c-fg">{accTrigger(a).l.replace('Đóng cửa ', '')}</span></div>
                </div>
                <Bell2 t={s.t} />
              </div>
            </div>
          );
        })}
      </div>
      {openPodium && (
        <div className="bd mb-3">
          <div className="flex items-center justify-between px-4 md:px-5 py-2.5 bd-b bg-panel">
            <span className="f-mono text-[13px]">{openPodium.s.t} <span className="c-subtle text-[11px]">· {openPodium.s.name}</span></span>
            <button className="btn btn-g btn-sm !px-2" onClick={() => setOpen(null)} aria-label="Đóng chi tiết"><X size={12} /></button>
          </div>
          <AccDetail s={openPodium.s} m={openPodium.m} alerted={alerts.includes(openPodium.s.t)} onAlert={toggleAlert} />
        </div>
      )}
      {!list.length && <div className="bd mb-3"><EmptyState title="Không có mã nào trong nhóm này" desc="Chọn nhóm khác, phạm vi rộng hơn, hoặc bấm Đặt lại." /></div>}

      <div className="grid grid-cols-12 gap-3">
        <Panel
          className="col-span-12 xl:col-span-8"
          eyebrow={list.length > 3 ? `HẠNG 4–${list.length}` : `${list.length} MÃ`}
          title={`Bảng xếp hạng · ${G.l.toLowerCase()}`}
          noPad
        >
          <ol>
              <li aria-hidden className={cx(ROW, 'px-4 md:px-5 py-2 f-mono text-[9.5px] uppercase tracking-[0.1em] c-subtle bd-b')}>
                <span>#</span>
                <span>Mã</span>
                <span className="hidden sm:block">Vị trí trong hộp</span>
                <span className="text-right">Phiên</span>
                <span className="hidden sm:block text-right" title="Khối lượng trong hộp / 60 phiên trước hộp">KL</span>
                <span className="hidden sm:block">Điểm</span>
                <span />
              </li>
              {rest.map((x, j) => {
                const { s, m } = x;
                const a = m.acc;
                const pos = posOf(x);
                const on = open === s.t;
                return (
                  <li key={s.t} id={`acc-${s.t}`} className="bd-t first:border-0 scroll-mt-[72px]">
                    <div role="button" tabIndex={0} aria-expanded={on} onClick={() => toggle(s.t)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle(s.t))} className={cx(ROW, 'px-4 md:px-5 py-2.5 row-h cursor-pointer')} style={on ? { background: 'var(--sidebar-accent)' } : undefined}>
                      <span className="num text-[12px] c-subtle">{String(j + 4).padStart(2, '0')}</span>
                      <span className="min-w-0">
                        <span className="f-mono text-[13px] c-fg">{s.t}</span>
                        <span className="block text-[11px] c-subtle truncate">{a.cls === 'acc' && pos >= 0.8 ? <span className="c-gold">Sát đỉnh hộp</span> : `${s.ex} · ${SECTOR_MAP[s.sector]?.short ?? s.sector}`}</span>
                      </span>
                      <span className="hidden sm:flex items-center gap-2 min-w-0">
                        <span className="relative h-1.5 flex-1 bg-panel2" aria-label={`Vị trí trong hộp ${Math.round(pos * 100)}%`}>
                          <span className="absolute inset-y-0 left-0" style={{ width: `${pos * 100}%`, background: ACC_CLASS[a.cls].c, opacity: 0.45 }} />
                          <span className="absolute top-1/2 w-2 h-2 -translate-y-1/2 -translate-x-1/2" style={{ left: `${pos * 100}%`, background: 'var(--foreground)' }} />
                        </span>
                        <span className="num text-[11px] c-muted w-9 text-right">{Math.round(pos * 100)}%</span>
                      </span>
                      <span className="num text-[12.5px] text-right">{a.N}</span>
                      <span className="hidden sm:block num text-[12px] text-right" style={{ color: a.checks.vol ? 'var(--lime)' : 'var(--muted-foreground)' }}>{a.volBoost.toFixed(1)}×</span>
                      <span className="hidden sm:block"><ScoreBar value={a.score} size="sm" label="Điểm tích lũy" /></span>
                      <Bell2 t={s.t} />
                    </div>
                    {on && <AccDetail s={s} m={m} alerted={alerts.includes(s.t)} onAlert={toggleAlert} />}
                  </li>
                );
              })}
              {list.length > 0 && list.length <= 3 && <li className="px-4 md:px-5 py-4 text-[12.5px] c-muted">Cả {list.length} mã đã nằm ở nhóm dẫn đầu phía trên.</li>}
            </ol>
          {lockedN > 0 && <div className="p-3 bd-t"><Locked rows={1} cols={4} benefit={`Còn ${lockedN} mã ngoài VN30. Gói Pro quét tích lũy trên toàn bộ ${fmtInt(TOTAL_TICKERS)} mã.`} /></div>}
          <ScrFootnote thin={thin} extra="Hộp và điểm tính trên dữ liệu cuối phiên; trong phiên chỉ giá và vị trí trong hộp thay đổi." />
          <ScrMethod
            items={[
              ['Hộp giá', 'N lớn nhất trong [20; 120] sao cho (HH_N − LL_N) / LL_N ≤ 12%'],
              ['Đi ngang', 'ER = |C_t − C_(t−N)| / Σ|C_i − C_(i−1)| ≤ 0,30'],
              ['Khối lượng', 'SMA_N(V) / SMA60(V) của 60 phiên trước hộp ≥ 1,5. Chỉ tính khớp lệnh'],
              ['Phá vỡ hụt ↑', 'H_i > max(H 10 phiên trước) nhưng C_i đóng dưới mức đó (↓ đối xứng)'],
              ['Hướng dòng tiền', 'CMF = Σ[((C−L)−(H−C))/(H−L)·V] / ΣV · udv = KL phiên tăng / KL phiên giảm'],
              ['Điểm', '30·ramp(KL, 1,2, 2,5) + 25·ramp(ER, 0,4, 0,1) + 20·ramp(CMF, 0, 0,2) + 15·ramp(hụt, 1, 4) + 10·ramp(N, 20, 60)'],
            ]}
            note="Kích hoạt = đóng cửa trên đỉnh hộp + 1 bước giá với KL ≥ 1,4× TB20, nối sang tín hiệu breakout."
          />
        </Panel>

        <div className="col-span-12 xl:col-span-4 grid md:grid-cols-2 xl:grid-cols-1 gap-3 content-start">
          <Panel eyebrow="TỔNG QUAN" title={`${nAcc} tích lũy · ${nDist} phân phối`}>
            <div className="relative h-2 bg-panel2" aria-hidden>
              <span className="absolute inset-y-0 left-0" style={{ width: `${accShare * 100}%`, background: 'var(--lime)', opacity: 0.8 }} />
              <span className="absolute inset-y-0 right-0" style={{ width: `${(1 - accShare) * 100}%`, background: 'var(--coral)', opacity: nAcc + nDist ? 0.7 : 0 }} />
            </div>
            <dl className="grid grid-cols-2 gap-3 mt-4 text-[12px]">
              <div><dt className="c-subtle">Sát đỉnh hộp</dt><dd className="num text-[18px] c-gold">{nTop}</dd></div>
              <div><dt className="c-subtle">Số phiên trung bình</dt><dd className="num text-[18px]">{avgN}</dd></div>
            </dl>
            <p className="text-[12px] c-muted mt-3">{nAcc > nDist * 2 ? 'Bên mua đang gom nhiều hơn bên xả.' : nDist > nAcc ? 'Số mã bị xả nhiều hơn số mã được gom: thận trọng.' : 'Gom và xả đan xen.'}</p>
          </Panel>
          <Panel eyebrow="THEO NGÀNH" title={`Ngành có nhiều mã ${G.l.toLowerCase()}`} noPad>
            <ul>
              {sectors.map((g) => (
                <li key={g.id}>
                  <button className={cx('w-full grid grid-cols-[1fr_90px_32px] items-center gap-3 px-4 md:px-5 py-2 text-left bd-t row-h', qf.sector === g.id && 'hm-glow')} onClick={() => setQf((q) => ({ ...q, sector: q.sector === g.id ? '' : g.id }))} aria-pressed={qf.sector === g.id}>
                    <span className="text-[12.5px] truncate">{g.name}</span>
                    <span className="relative h-2 bg-panel2" aria-hidden>
                      <span className="absolute inset-y-0 left-0" style={{ width: `${(g.n / secMax) * 100}%`, background: grp === 'dist' ? 'var(--coral)' : 'var(--lime)', opacity: 0.75 }} />
                    </span>
                    <span className="num text-[12px] text-right">{g.n}</span>
                  </button>
                </li>
              ))}
              {!sectors.length && <li className="px-4 md:px-5 py-3 text-[12.5px] c-muted bd-t">Chưa có mã nào.</li>}
            </ul>
            <p className="f-mono bd-t px-4 md:px-5 py-2.5 text-[10px] c-subtle">Bấm một ngành để lọc.</p>
          </Panel>
        </div>
      </div>
      <Disclaimer className="mt-3" />
    </>
  );
}

/* ---------- 3. Hồi & Điều chỉnh: decision board (opportunity or trap, today) ---------- */
const BD_COLS = [
  { k: 'dip_buy', eyebrow: 'CƠ HỘI', note: 'Xu hướng lớn còn tăng, nhịp chỉnh về hỗ trợ.' },
  { k: 'bounce', eyebrow: 'THEO DÕI', note: 'Bật mạnh khỏi hỗ trợ, cần thêm phiên xác nhận.' },
  { k: 'dead_cat', eyebrow: 'CẨN TRỌNG', note: 'Hồi trong downtrend, dễ giảm tiếp sau cú hồi.' },
];
function bdCaseChecks(m) {
  const d = m.bd;
  if (d.label === 'dip_buy') {
    return [
      ['Uptrend dài hạn', d.dipChecks.trend, `MA50 ${fmtP(d.ma50)} > MA200 ${fmtP(d.ma200)}`],
      ['Giảm từ đỉnh 1Th −25% đến −8%', d.dipChecks.depth, fmtR(d.win[21].dip)],
      ['Cách hỗ trợ ≤ 1 ATR', d.dipChecks.support, d.supDist == null ? '—' : d.supDist.toFixed(2) + ' ATR'],
      ['RSI14 ≤ 40 và quay lên', d.dipChecks.rsi, m.rsi.toFixed(0)],
      ['Lực bán cạn', d.dipChecks.dry, 'KL giảm < TB20'],
    ];
  }
  if (d.label === 'dead_cat') {
    return [
      ['Downtrend', d.dcbChecks.trend, `C < MA200 ${fmtP(d.ma200)}`],
      ['Đã giảm ≥ 25% từ đỉnh 3Th', d.dcbChecks.drop, fmtR(d.win[63].dip)],
      ['Hồi 5–15% từ đáy 1Th', d.dcbChecks.bounce, fmtR(d.win[21].bounce)],
      ['Còn dưới MA50', d.dcbChecks.belowMa50, fmtP(d.ma50)],
      ['KL hồi < KL giảm', d.dcbChecks.weakVol, ''],
    ];
  }
  return [
    ['Đáy 5 phiên chạm hỗ trợ', d.near5, d.sup ? fmtP(d.sup.level) : '—'],
    ['Bật ≥ 1,5 ATR', d.bStrength >= 1.5, d.bStrength.toFixed(1) + ' ATR'],
    ['Đóng cửa gần đỉnh phiên', d.closeLoc >= 0.7, Math.round(d.closeLoc * 100) + '%'],
    ['KL ≥ 1,2× TB20', m.volX >= 1.2, m.volX.toFixed(2) + '×'],
  ];
}

function BounceCase({ s, m, sel }) {
  const { live, go } = useApp();
  const d = m.bd;
  const L = SCR_LABELS[d.label];
  const lv = live[s.t];
  const nums = d.label === 'dead_cat'
    ? [['Từ đỉnh 3Th', fmtR(d.win[63].dip)], ['Hồi từ đáy', fmtR(d.win[21].bounce)], ['Cách MA50', fmtR(lv.p / d.ma50 - 1)]]
    : [['Từ đỉnh 1Th', fmtR(d.win[21].dip)], ['Hỗ trợ', d.sup ? fmtP(d.sup.level) : '—'], ['RSI14', m.rsi.toFixed(0)]];
  return (
    <article id={`bd-${s.t}`} className={cx('bd bg-panel', sel && 'hm-glow')} style={{ borderTop: `2px solid ${L.c}` }}>
      <header className="flex items-start justify-between gap-2 px-4 pt-3">
        <ScrTicker s={s} />
        <div className="text-right">
          <ScrPrice s={s} m={m} lv={lv} />
          <div><Pct v={lv.c} className="text-[11.5px]" /></div>
        </div>
      </header>
      <dl className="grid grid-cols-3 gap-2 px-4 mt-2">
        {nums.map(([k, v]) => (
          <div key={k}>
            <dt className="f-mono text-[9.5px] uppercase tracking-[0.1em] c-subtle">{k}</dt>
            <dd className="num text-[13px]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="px-2 mt-1">
        <ScrCandles
          bars={m.bars}
          n={60}
          lines={d.supports.filter((x) => x.kind === 'swing').sort((a, b) => Math.abs(a.level - lv.p) - Math.abs(b.level - lv.p)).slice(0, 2).map((x) => ({ v: x.level, l: 'Hỗ trợ', c: 'var(--gold)' }))}
          label={`Biểu đồ ${s.t} 60 phiên với hỗ trợ`}
        />
      </div>
      <ul className="px-4 py-3 bd-t grid gap-1">
        {bdCaseChecks(m).map(([l, ok, v]) => (
          <li key={l} className="flex items-center gap-2 text-[11.5px]">
            {ok ? <Check size={11} className="c-lime shrink-0" aria-label="đạt" /> : <X size={11} className="c-coral shrink-0" aria-label="chưa đạt" />}
            <span className="flex-1">{l}</span>
            <span className="f-mono text-[10.5px] c-muted">{v}</span>
          </li>
        ))}
      </ul>
      <footer className="bd-t px-4 py-2.5 flex items-center justify-between">
        <span className="text-[11.5px] c-muted">{d.label === 'dead_cat' ? 'Chỉ giao dịch ngắn, không bình quân giá.' : d.label === 'dip_buy' ? 'Mua sớm nhất T+1, dừng lỗ dưới hỗ trợ.' : 'Chờ phiên sau giữ được đáy.'}</span>
        <button className="btn btn-g btn-sm !px-2" onClick={() => go('stock', s.t)} aria-label={`Mở ${s.t}`}><ArrowRight size={12} /></button>
      </footer>
    </article>
  );
}

function BouncePage() {
  const { tier, live, session } = useApp();
  const [qf, setQf] = useState(SCR_QF);
  const [sel, setSel] = useState(null);
  const [table, setTable] = useState(false);
  const { rows, thin } = scrUniverse(qf);
  const pool = tier === 'free' ? rows.filter((x) => x.s.vn30) : rows;
  const lockedN = rows.length - pool.length;
  const lockedNames = STOCKS.filter((s) => scrOf(s).bd.label === 'locked').map((s) => s.t);
  const pts = pool.map(({ s, m }) => {
    const d = m.bd;
    const L = d.label && d.label !== 'locked' ? SCR_LABELS[d.label] : null;
    return { id: s.t, x: d.win[21].dip * 100, y: d.win[21].bounce * 100, r: L ? 6 : 4, color: L ? L.c : 'var(--subtle)', hollow: d.downtrend, dim: !L };
  });
  const pick = (t) => {
    setSel(t);
    setTimeout(() => document.getElementById(`bd-${t}`)?.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'center' }), 60);
  };
  return (
    <>
      <PageTitle eyebrow="07 / BỘ LỌC · HỒI & ĐIỀU CHỈNH" title="Cơ hội hay cái bẫy." desc="Cùng là một cú giảm rồi hồi, nhưng trong xu hướng tăng là nhịp chỉnh để mua, còn trong downtrend thường chỉ là hồi kỹ thuật. Màn này tách hai trường hợp bằng điều kiện rõ ràng." />
      <ScrIntent q="Nhịp giảm hoặc cú hồi hôm nay là cơ hội hay bẫy?" rhythm={session === 'live' ? 'Cuối phiên. Nhãn đang tạm, chốt lúc 15:00' : 'Cuối phiên, chốt 06/11'} action="Đọc checklist, mở bàn phân tích để lập kế hoạch" />
      <ScrFilters qf={qf} setQf={setQf} extra={<Freshness small />} />
      <div className="grid grid-cols-12 gap-3 mb-3">
        <Panel className="col-span-12 lg:col-span-8" eyebrow="BẢN ĐỒ" title="Giảm bao nhiêu từ đỉnh, đã hồi bao nhiêu từ đáy" right={<span className="f-mono text-[10px] c-subtle">Rỗng = downtrend · bấm để xem thẻ</span>}>
          <ScrScatter
            points={pts}
            sel={sel}
            onPick={pick}
            label="Bản đồ: giảm từ đỉnh 1 tháng và hồi từ đáy 1 tháng"
            height={280}
            x={{ min: -30, max: 0, ticks: [-30, -25, -20, -15, -10, -5, 0], fmt: (v) => (v ? MINUS + Math.abs(v) + '%' : '0'), label: '← Giảm từ đỉnh 1Th' }}
            y={{ min: 0, max: 32, ticks: [0, 5, 10, 15, 20, 25, 30], fmt: (v) => v + '%', label: 'Hồi từ đáy 1Th' }}
            zones={[
              { l: 'Vùng chỉnh', x0: -25, x1: -8, y0: 0, y1: 5, c: 'var(--lime)' },
              { l: 'Vùng hồi kỹ thuật', x0: -30, x1: -8, y0: 5, y1: 15, c: 'var(--coral)' },
            ]}
          />
        </Panel>
        <Panel className="col-span-12 lg:col-span-4" eyebrow="ĐỌC NHANH" title="Ba loại tín hiệu" noPad>
          <ul>
            {BD_COLS.map((c) => {
              const L = SCR_LABELS[c.k];
              return (
                <li key={c.k} className="px-4 md:px-5 py-3 bd-t first:border-0">
                  <div className="flex items-center justify-between">
                    <Pill size="sm" color={L.c}>{L.l}</Pill>
                    <span className="num text-[18px]" style={{ color: L.c }}>{pool.filter(({ m }) => m.bd.label === c.k).length}</span>
                  </div>
                  <p className="text-[12px] c-muted mt-1.5">{L.d}</p>
                </li>
              );
            })}
          </ul>
          <p className="f-mono bd-t px-4 md:px-5 py-2.5 text-[10px] c-subtle">Nhãn chỉ công bố sau khi qua kiểm định lịch sử (docs/14 §6). T+2: bán sớm nhất chiều T+2.</p>
        </Panel>
      </div>
      <div className="grid lg:grid-cols-3 gap-3 items-start">
        {BD_COLS.map((c) => {
          const L = SCR_LABELS[c.k];
          const list = pool.filter(({ m }) => m.bd.label === c.k).sort((a, b) => a.m.bd.win[21].dip - b.m.bd.win[21].dip);
          return (
            <section key={c.k} aria-label={L.l} className="grid gap-3">
              <div className="flex items-baseline justify-between px-1">
                <div>
                  <div className="f-mono text-[10px] tracking-[0.14em]" style={{ color: L.c }}>{c.eyebrow} · {list.length}</div>
                  <h3 className="text-[16px] mt-0.5">{L.l}</h3>
                </div>
                {session === 'live' && <span className="f-mono text-[10px] c-subtle">tạm</span>}
              </div>
              <p className="text-[12px] c-muted px-1 -mt-2">{c.note}</p>
              {list.map(({ s, m }) => <BounceCase key={s.t} s={s} m={m} sel={sel === s.t} />)}
              {!list.length && <div className="bd px-4 py-6 text-[12.5px] c-muted text-center">Chưa có mã nào hôm nay.</div>}
            </section>
          );
        })}
      </div>
      {lockedNames.length > 0 && <p className="text-[12px] c-muted mt-3"><AlertTriangle size={12} className="inline -mt-0.5 mr-1 c-gold" />Chưa gắn nhãn vì có phiên khoá trần/sàn trong 3 phiên: <span className="f-mono">{lockedNames.join(', ')}</span>.</p>}
      {lockedN > 0 && <div className="mt-3"><Locked rows={1} cols={4} benefit={`Còn ${lockedN} mã ngoài VN30. Gói Pro quét toàn bộ ${fmtInt(TOTAL_TICKERS)} mã.`} /></div>}
      <Panel className="mt-3" eyebrow="SỐ ĐO" title="Bảng số đo đầy đủ" right={<button className="btn btn-g btn-sm" onClick={() => setTable((x) => !x)} aria-expanded={table}>{table ? 'Thu gọn' : `Xem ${pool.length} mã`}</button>} noPad>
        {table && <BounceTable pool={pool} />}
        <ScrFootnote thin={thin} extra="" />
        <ScrMethod
          items={[
            ['Giảm từ đỉnh / hồi từ đáy', 'dip_n = C / HH_n − 1 · bounce_n = C / LL_n − 1, n = 5 · 21 · 63 phiên'],
            ['Hỗ trợ', 'Đáy swing (3 phiên mỗi bên) trong 120 phiên, gom các đáy cách nhau ≤ 1 ATR14; cùng MA50, MA200'],
            ['Hồi mạnh', '(C − đáy 5 phiên) / ATR14 ≥ 1,5 khi đáy cách hỗ trợ ≤ 0,5 ATR · đóng cửa ở 30% trên của biên độ phiên · KL ≥ 1,2× TB20'],
            ['Mua khi điều chỉnh', 'Uptrend dài hạn · −25% ≤ dip_21 ≤ −8% · cách hỗ trợ ≤ 1 ATR · RSI14 ≤ 40 và quay lên · KL phiên giảm < TB20'],
            ['Hồi kỹ thuật yếu', 'Downtrend · dip_63 ≤ −25% · 5% ≤ bounce_21 ≤ 15% · C < MA50 · KL hồi < KL giảm'],
            ['Không gắn nhãn', 'Có phiên khoá trần/sàn trong 3 phiên gần nhất'],
          ]}
        />
      </Panel>
      <Disclaimer className="mt-3" />
    </>
  );
}

function BounceTable({ pool }) {
  const { live, go } = useApp();
  const rows = pool.slice().sort((a, b) => a.m.bd.win[21].dip - b.m.bd.win[21].dip);
  return (
    <div className="overflow-x-auto scroll-thin bd-b">
      <table className="tbl">
        <thead>
          <tr>
            <th rowSpan={2} style={stickyCell}>Mã</th>
            <th rowSpan={2} className="r">Giá</th>
            <th rowSpan={2} className="r">1D</th>
            <th colSpan={3} className="!text-center !pb-1">Giảm từ đỉnh</th>
            <th colSpan={3} className="!text-center !pb-1">Hồi từ đáy</th>
            <th rowSpan={2} className="r">Hỗ trợ</th>
            <th rowSpan={2} className="r">Hồi (ATR)</th>
            <th rowSpan={2} className="r">RSI14</th>
            <th rowSpan={2}>Nhãn</th>
          </tr>
          <tr>{['1T', '1Th', '3Th', '1T', '1Th', '3Th'].map((x, i) => <th key={i} className="r !pt-1">{x}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(({ s, m }) => {
            const d = m.bd;
            const lv = live[s.t];
            const L = d.label && SCR_LABELS[d.label];
            return (
              <tr key={s.t} className="row-h cursor-pointer" onClick={() => go('stock', s.t)}>
                <td style={stickyCell}><ScrTicker s={s} /></td>
                <td className="r"><ScrPrice s={s} m={m} lv={lv} /></td>
                <td className="r"><Pct v={lv.c} /></td>
                {[5, 21, 63].map((k) => <td key={'d' + k} className="r num text-[12px]" style={{ color: d.win[k].dip <= -0.08 ? 'var(--coral)' : 'var(--muted-foreground)' }}>{fmtR(d.win[k].dip)}</td>)}
                {[5, 21, 63].map((k) => <td key={'b' + k} className="r num text-[12px]" style={{ color: d.win[k].bounce >= 0.05 ? 'var(--lime)' : 'var(--muted-foreground)' }}>{fmtR(d.win[k].bounce)}</td>)}
                <td className="r num text-[12px]">{d.sup ? <><span className="block">{fmtP(d.sup.level)}</span><span className="block text-[10.5px] c-subtle">{d.sup.kind === 'swing' ? 'Đáy' : d.sup.kind} · {d.supDist.toFixed(1)} ATR</span></> : <span className="c-subtle">—</span>}</td>
                <td className="r num text-[12px]">{d.bStrength.toFixed(1)}</td>
                <td className="r num text-[12px]">{m.rsi.toFixed(0)}</td>
                <td>{L ? <Pill size="sm" color={L.c} title={L.d}>{L.l}</Pill> : <span className="c-subtle text-[12px]">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---- 7.8.4b Custom screener ---- */
const SCR_CRIT = [
  { k: 'trend', g: 'Kỹ thuật', l: 'Xu hướng tăng (trên MA50)', test: (s) => !['Suy yếu', 'Xu hướng giảm'].includes(s.stage), show: (s) => s.stage },
  { k: 'pivot', g: 'Kỹ thuật', l: 'Cách pivot tối đa', unit: '%', def: 5, min: 1, max: 15, step: 1, test: (s, v) => Math.abs(pivotDist(s)) <= v, show: (s) => fmtPct(pivotDist(s), 1) },
  { k: 'vol', g: 'Kỹ thuật', l: 'KL tối thiểu so với TB20', unit: '×', def: 1.3, min: 0.5, max: 2.5, step: 0.1, test: (s, v) => s.volX >= v, show: (s) => s.volX.toFixed(2) + '×' },
  { k: 'rs', g: 'Kỹ thuật', l: 'RS tối thiểu', def: 70, min: 1, max: 99, step: 1, test: (s, v) => rsOf(s) >= v, show: (s) => rsOf(s) },
  { k: 'pe', g: 'Cơ bản', l: 'P/E tối đa', def: 18, min: 5, max: 40, step: 1, test: (s, v) => finFor(s).pe <= v, show: (s) => finFor(s).pe.toFixed(1) },
  { k: 'roe', g: 'Cơ bản', l: 'ROE tối thiểu', unit: '%', def: 15, min: 0, max: 30, step: 1, test: (s, v) => finFor(s).roe >= v, show: (s) => finFor(s).roe.toFixed(1) + '%' },
  { k: 'epsg', g: 'Cơ bản', l: 'Tăng trưởng EPS tối thiểu', unit: '%', def: 15, min: -20, max: 60, step: 5, test: (s, v) => finFor(s).epsG >= v, show: (s) => fmtPct(finFor(s).epsG, 0) },
  { k: 'flow', g: 'Dòng tiền', l: 'Ngành được khối ngoại mua ròng', test: (s) => SECTOR_MAP[s.sector].foreign > 0, show: (s) => fmtSigned(SECTOR_MAP[s.sector].foreign, ' tỷ') },
  { k: 'phase', g: 'Ngành', l: 'Ngành Sóng mạnh hoặc Khởi sóng', test: (s) => ['leading', 'improving'].includes(SECTOR_MAP[s.sector].phase), show: (s) => PHASES[SECTOR_MAP[s.sector].phase].label },
  { k: 'conv', g: 'Horsemoon', l: 'Điểm hội tụ tối thiểu', def: 70, min: 30, max: 95, step: 1, test: (s, v) => s.conv >= v, show: (s) => s.conv },
];
const SCR_PRESETS = [
  { id: 'brk', l: 'Breakout có khối lượng', d: 'Sát pivot, KL lớn, RS cao', on: { trend: 1, pivot: 4, vol: 1.4, rs: 70 } },
  { id: 'growth', l: 'Tăng trưởng hợp lý', d: 'EPS tăng nhanh, P/E chưa đắt', on: { trend: 1, epsg: 20, pe: 20, roe: 12 } },
  { id: 'leader', l: 'Dẫn sóng ngành', d: 'Ngành mạnh + điểm hội tụ cao', on: { phase: 1, conv: 75, trend: 1 } },
  { id: 'flow', l: 'Tổ chức đang gom', d: 'Khối ngoại mua + KL tăng', on: { flow: 1, vol: 1.2, trend: 1 } },
];
const SCR_LIMIT = { free: 1, pro: 10, max: 50 };
const presetCrit = (on) => Object.fromEntries(SCR_CRIT.map((c) => [c.k, { on: c.k in on, v: c.k in on && c.def != null ? on[c.k] : c.def }]));

function CustomScreener() {
  const { tier, setTier, go } = useApp();
  const [crit, setCrit] = useState(() => presetCrit(SCR_PRESETS[0].on));
  const [preset, setPreset] = useState('brk');
  const [saved, setSaved] = useState([{ id: 's1', name: 'Breakout có khối lượng', on: SCR_PRESETS[0].on, notify: true, n: 0, fresh: 1 }]);
  const [dlg, setDlg] = useState(false);
  const [name, setName] = useState('');
  const set = (k, patch) => {
    setPreset(null);
    setCrit((c) => ({ ...c, [k]: { ...c[k], ...patch } }));
  };
  const active = SCR_CRIT.filter((c) => crit[c.k].on);
  const funnel = [];
  let pool = STOCKS;
  active.forEach((c) => {
    pool = pool.filter((s) => c.test(s, crit[c.k].v));
    funnel.push({ c, n: pool.length });
  });
  const rows = pool.slice().sort((a, b) => b.conv - a.conv);
  const visible = tier === 'free' ? rows.filter((s) => s.vn30) : rows;
  const lockedN = rows.length - visible.length;
  const limit = SCR_LIMIT[tier];
  const groups = [...new Set(SCR_CRIT.map((c) => c.g))];
  const doSave = () => {
    const on = Object.fromEntries(active.map((c) => [c.k, c.def != null ? crit[c.k].v : 1]));
    setSaved((x) => [{ id: 's' + Date.now(), name: name.trim() || 'Bộ lọc mới', on, notify: true, n: rows.length, fresh: 0 }, ...x]);
    setDlg(false);
    setName('');
  };
  return (
    <>
      <PageTitle
        eyebrow="07 / BỘ LỌC · TỰ TẠO"
        title="Bộ lọc của riêng bạn."
        desc="Kết hợp tiêu chí kỹ thuật, cơ bản, dòng tiền và ngành. Lưu lại để Horsemoon báo khi có mã mới khớp — bạn không cần mở app mỗi ngày để dò."
        right={<button className="btn btn-p" disabled={!active.length} onClick={() => setDlg(true)}><Save size={13} /> Lưu bộ lọc</button>}
      />
      <div className="flex gap-2 overflow-x-auto scroll-thin pb-1 mb-3" role="group" aria-label="Bộ lọc mẫu">
        {SCR_PRESETS.map((p) => (
          <button key={p.id} aria-pressed={preset === p.id} onClick={() => { setPreset(p.id); setCrit(presetCrit(p.on)); }} className={cx('bd text-left px-3 py-2.5 min-w-[200px] transition-colors hv-border', preset === p.id && 'hm-glow')}>
            <div className="text-[13px]">{p.l}</div>
            <div className="f-mono text-[10.5px] c-subtle mt-0.5">{p.d}</div>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-12 gap-3">
        <Panel className="col-span-12 lg:col-span-4" eyebrow="01 / TIÊU CHÍ" title={`${active.length} tiêu chí đang bật`} right={<button className="btn btn-g btn-sm" onClick={() => { setPreset(null); setCrit(presetCrit({})); }}><RotateCcw size={12} /> Xoá hết</button>} noPad>
          {groups.map((g) => (
            <fieldset key={g} className="px-4 md:px-5 py-3 bd-t first:border-0">
              <legend className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle pt-3">{g}</legend>
              <div className="space-y-2.5 mt-2">
                {SCR_CRIT.filter((c) => c.g === g).map((c) => {
                  const st = crit[c.k];
                  return (
                    <div key={c.k} className={cx(!st.on && 'opacity-70')}>
                      <div className="flex items-center gap-2.5">
                        <Switch on={st.on} onChange={(v) => set(c.k, { on: v })} label={c.l} />
                        <span className="text-[13px] flex-1">{c.l}</span>
                        {c.def != null && <span className="num text-[12px]" style={{ color: st.on ? 'var(--foreground)' : 'var(--subtle)' }}>{st.v}{c.unit || ''}</span>}
                      </div>
                      {c.def != null && st.on && (
                        <input type="range" className="mt-1.5" min={c.min} max={c.max} step={c.step} value={st.v} onChange={(e) => set(c.k, { v: +e.target.value })} aria-label={c.l} />
                      )}
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </Panel>

        <div className="col-span-12 lg:col-span-8 grid gap-3 content-start">
          <Panel eyebrow="02 / PHỄU LỌC" title={`${rows.length} mã khớp`} right={<Freshness small />}>
            {active.length ? (
              <ol className="space-y-1.5">
                <li className="grid grid-cols-[200px_1fr_40px] gap-3 items-center text-[12px]">
                  <span className="c-muted">Toàn bộ dữ liệu mẫu</span>
                  <span className="h-3" style={{ background: `rgba(${T.hl},.14)` }} />
                  <span className="num text-right">{STOCKS.length}</span>
                </li>
                {funnel.map(({ c, n }) => (
                  <li key={c.k} className="grid grid-cols-[200px_1fr_40px] gap-3 items-center text-[12px]">
                    <span className="c-muted truncate" title={c.l}>{c.l}{c.def != null ? ` ${crit[c.k].v}${c.unit || ''}` : ''}</span>
                    <span className="h-3 relative" style={{ background: `rgba(${T.hl},.05)` }}>
                      <span className="absolute inset-y-0 left-0" style={{ width: `${(n / STOCKS.length) * 100}%`, background: n ? 'var(--lime)' : 'var(--coral)', opacity: n ? 0.75 : 1, minWidth: 2 }} />
                    </span>
                    <span className="num text-right">{n}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[13px] c-muted">Bật ít nhất một tiêu chí ở cột bên trái, hoặc chọn một bộ lọc mẫu phía trên.</p>
            )}
          </Panel>

          <Panel eyebrow="03 / KẾT QUẢ" title="Xếp theo điểm hội tụ" noPad>
            <div className="overflow-x-auto scroll-thin">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Mã</th><th className="r">Giá</th><th className="r">+/−</th>
                    {active.map((c) => <th key={c.k} className="r" title={c.l}>{c.l.replace(/ (tối thiểu|tối đa)/, '').replace('Ngành được khối ngoại mua ròng', 'Khối ngoại ngành').replace('Ngành Sóng mạnh hoặc Khởi sóng', 'Pha ngành')}</th>)}
                    <th>Kết luận</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((s) => (
                    <tr key={s.t} className="row-h cursor-pointer" tabIndex={0} onClick={() => go('stock', s.t)} onKeyDown={(e) => e.key === 'Enter' && go('stock', s.t)}>
                      <td><span className="f-mono text-[13px]">{s.t}</span> <span className="text-[11px] c-subtle ml-1">{SECTOR_MAP[s.sector].short}</span></td>
                      <td className="r num">{fmtP(s.price)}</td>
                      <td className="r"><Pct v={s.chg} /></td>
                      {active.map((c) => <td key={c.k} className="r num c-muted text-[12px]">{c.show(s)}</td>)}
                      <td><VerdictPill v={s.verdict} size="sm" /></td>
                    </tr>
                  ))}
                  {!rows.length && active.length > 0 && (
                    <tr><td colSpan={4 + active.length}><EmptyState title="Chưa có mã nào khớp" desc="Tiêu chí đang quá chặt. Xem phễu lọc phía trên để biết tiêu chí nào loại nhiều mã nhất." /></td></tr>
                  )}
                  {lockedN > 0 && (
                    <tr><td colSpan={4 + active.length} className="!p-3"><Locked rows={1} cols={4} benefit={`Còn ${lockedN} mã ngoài VN30 khớp bộ lọc. Gói Pro lọc trên toàn bộ ${fmtInt(TOTAL_TICKERS)} mã.`} /></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel eyebrow="04 / BỘ LỌC ĐÃ LƯU" title={`${saved.length} / ${limit}`} noPad>
            <ul>
              {saved.map((x) => (
                <li key={x.id} className="flex items-center gap-3 px-4 md:px-5 py-3 bd-t first:border-0">
                  <button className="flex-1 min-w-0 text-left group" onClick={() => { setPreset(null); setCrit(presetCrit(x.on)); }}>
                    <div className="text-[13.5px] ghv-lime">{x.name}</div>
                    <div className="f-mono text-[10.5px] c-subtle truncate">{Object.keys(x.on).map((k) => SCR_CRIT.find((c) => c.k === k).l).join(' · ')}</div>
                  </button>
                  {x.fresh > 0 && <Pill size="sm" color="var(--lime)">+{x.fresh} mã mới</Pill>}
                  <span className="text-[12px] c-muted hidden sm:inline">Báo khi có mã mới</span>
                  <Switch on={x.notify} onChange={(v) => setSaved((xs) => xs.map((y) => (y.id === x.id ? { ...y, notify: v } : y)))} label={`Báo khi có mã mới khớp ${x.name}`} />
                  <button className="btn btn-g btn-sm !px-2" aria-label={`Xoá ${x.name}`} onClick={() => setSaved((xs) => xs.filter((y) => y.id !== x.id))}><Trash2 size={13} /></button>
                </li>
              ))}
              {!saved.length && <li className="px-5 py-6 text-[13px] c-muted">Chưa lưu bộ lọc nào.</li>}
            </ul>
          </Panel>
        </div>
      </div>
      <Dialog
        open={dlg}
        onClose={() => setDlg(false)}
        eyebrow="BỘ LỌC"
        title={saved.length >= limit ? `Đã đủ ${limit} bộ lọc của gói ${TIERS[tier].name}` : 'Lưu bộ lọc'}
        footer={saved.length >= limit ? <><button className="btn btn-g" onClick={() => setDlg(false)}>Đóng</button><button className="btn btn-p" onClick={() => { setTier(tier === 'free' ? 'pro' : 'max'); setDlg(false); }}>Nâng cấp {tier === 'free' ? 'Pro' : 'Max'}</button></> : <><button className="btn btn-g" onClick={() => setDlg(false)}>Huỷ</button><button className="btn btn-p" onClick={doSave}>Lưu</button></>}
      >
        {saved.length >= limit ? (
          <p className="text-[13.5px] c-muted">Xoá bớt một bộ lọc cũ, hoặc nâng cấp để lưu tới {tier === 'free' ? SCR_LIMIT.pro : SCR_LIMIT.max} bộ lọc và nhận cảnh báo qua Telegram.</p>
        ) : (
          <div className="space-y-3">
            <Field label="Tên bộ lọc"><input className="hm-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Breakout ngành mạnh" onKeyDown={(e) => e.key === 'Enter' && doSave()} /></Field>
            <p className="text-[12.5px] c-muted">{active.length} tiêu chí · hiện có <span className="num c-fg">{rows.length}</span> mã khớp. Horsemoon quét lại {tier === 'max' ? 'mỗi 60 giây' : tier === 'pro' ? 'mỗi 15 phút' : 'cuối mỗi ngày'} và báo qua {TIERS[tier].channels.join(', ')}.</p>
          </div>
        )}
      </Dialog>
    </>
  );
}

/* ---- 7.8.5 Price board ---- */
const BOARD_TABS = [
  { v: 'vn30', l: 'VN30' },
  { v: 'HOSE', l: 'HOSE' },
  { v: 'HNX', l: 'HNX' },
  { v: 'UPCOM', l: 'UPCOM' },
  { v: 'watch', l: 'Watchlist' },
];
const BAND = { HOSE: 0.07, HNX: 0.1, UPCOM: 0.15 };
const tickOf = (p) => (p >= 50 ? 0.1 : p >= 10 ? 0.05 : 0.01);
const roundTick = (p) => {
  const t = tickOf(p);
  return +(Math.round(p / t) * t).toFixed(2);
};
function boardRow(s, lv) {
  const ref = roundTick(s.price / (1 + s.chg / 100));
  const ceil = roundTick(ref * (1 + BAND[s.ex]) - tickOf(ref) / 2);
  const floor = roundTick(ref * (1 - BAND[s.ex]) + tickOf(ref) / 2);
  const p = lv.p;
  const t = tickOf(p);
  const r = rng(hash(s.t) + Math.round(p * 100));
  const lot = () => Math.round((2 + r() * 60) * (s.vn30 ? 3 : 1)) * 100;
  const base = rng(hash(s.t));
  const totalVol = Math.round(s.volX * (s.vn30 ? 9e6 : 3e6) * (0.6 + base() * 0.8) / 100) * 100;
  return {
    ref, ceil, floor, p, c: lv.c, d: +(p - ref).toFixed(2),
    bids: [1, 2, 3].map((k) => ({ p: +(p - k * t).toFixed(2), v: lot() })),
    asks: [1, 2, 3].map((k) => ({ p: +(p + k * t).toFixed(2), v: lot() })),
    last: lot(),
    vol: totalVol,
    hi: Math.max(p, roundTick(ref * (1 + Math.abs(s.chg) / 100 + 0.006))),
    lo: Math.min(p, roundTick(ref * (1 - 0.008))),
    fb: Math.round(totalVol * (0.05 + base() * 0.2) / 100) * 100,
    fs: Math.round(totalVol * (0.05 + base() * 0.2) / 100) * 100,
  };
}
const pxColor = (v, b) => (v >= b.ceil ? 'var(--mint)' : v <= b.floor ? 'var(--sky)' : v > b.ref ? 'var(--lime)' : v < b.ref ? 'var(--coral)' : 'var(--gold)');

function BoardPage() {
  const { tier, live, watch, toggleWatch, go, freshEff } = useApp();
  const [tab, setTab] = useState('vn30');
  const [q, setQ] = useState('');
  const [tone, setTone] = useState('quiet');
  const [sort, setSort] = useState('az');
  const n = norm(q.trim());
  const list = STOCKS.filter((s) => (tab === 'vn30' ? s.vn30 : tab === 'watch' ? watch.includes(s.t) : s.ex === tab) && (!n || norm(s.t).includes(n)));
  const rows = list.map((s) => ({ s, b: boardRow(s, live[s.t]) }));
  rows.sort((a, b) => (sort === 'az' ? a.s.t.localeCompare(b.s.t) : sort === 'chg' ? b.b.c - a.b.c : b.b.vol - a.b.vol));
  const quiet = tone === 'quiet';
  const pc = (v, b) => (quiet ? 'var(--foreground)' : pxColor(v, b));
  const vc = quiet ? 'var(--muted-foreground)' : 'var(--foreground)';
  const up = rows.filter((r) => r.b.c > 0).length;
  const dn = rows.filter((r) => r.b.c < 0).length;
  return (
    <>
      <PageTitle
        eyebrow="08 / PRICE BOARD"
        title="Bảng giá yên tĩnh."
        desc="Chế độ Yên tĩnh chỉ tô màu cột giá khớp và nháy nhẹ khi giá thực sự đổi — đủ để theo dõi mà không bị cuốn vào từng tick. Chuyển sang Đầy đủ khi bạn cần đọc sổ lệnh."
        right={<><Freshness />{tier === 'free' && <span className="f-mono text-[10.5px] c-subtle">· Pro: realtime</span>}</>}
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
        {INDICES.map((ix) => (
          <div key={ix.id} className="hm-panel px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <div className="f-mono text-[10.5px] c-subtle">{ix.id}</div>
              <div className="num text-[17px] mt-0.5">{fmtIdx(ix.value)}</div>
            </div>
            <div className="text-right">
              <Pct v={ix.chg} className="text-[12.5px]" />
              <div className="f-mono text-[10px] c-subtle mt-0.5">{ix.traded}</div>
            </div>
          </div>
        ))}
      </div>
      <Panel noPad>
        <div className="flex flex-wrap items-end gap-3 px-4 md:px-5 pt-3">
          <div className="flex-1 min-w-[280px]"><Tabs label="Sàn" tabs={BOARD_TABS} value={tab} onChange={setTab} /></div>
          <div className="relative w-[160px] pb-2">
            <Search size={13} className="absolute left-2.5 top-[9px] c-subtle" aria-hidden />
            <input className="hm-input !h-8 !pl-8 text-[12px]" placeholder="Lọc mã" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} aria-label="Lọc mã" />
          </div>
          <div className="pb-2"><Segmented size="sm" label="Sắp xếp" value={sort} onChange={setSort} options={[{ v: 'az', l: 'A–Z' }, { v: 'chg', l: '% thay đổi' }, { v: 'vol', l: 'Khối lượng' }]} /></div>
          <div className="pb-2"><Segmented size="sm" label="Màu" value={tone} onChange={setTone} options={[{ v: 'quiet', l: 'Yên tĩnh' }, { v: 'full', l: 'Đầy đủ' }]} /></div>
        </div>
        <div className="overflow-auto scroll-thin bd-t" style={{ maxHeight: 620 }}>
          <table className="tbl sticky-h text-[12.5px]">
            <thead>
              <tr>
                <th className="!sticky left-0 z-[3]">Mã</th>
                <th className="r">TC</th><th className="r">Trần</th><th className="r">Sàn</th>
                <th className="r">Mua G3</th><th className="r">KL3</th><th className="r">G2</th><th className="r">KL2</th><th className="r">G1</th><th className="r">KL1</th>
                <th className="r" style={{ background: 'var(--panel-2)' }}>Khớp</th><th className="r" style={{ background: 'var(--panel-2)' }}>KL</th><th className="r" style={{ background: 'var(--panel-2)' }}>+/−</th>
                <th className="r">Bán G1</th><th className="r">KL1</th><th className="r">G2</th><th className="r">KL2</th><th className="r">G3</th><th className="r">KL3</th>
                <th className="r">Tổng KL</th><th className="r">Cao</th><th className="r">Thấp</th><th className="r">NN mua</th><th className="r">NN bán</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, b }) => {
                const starred = watch.includes(s.t);
                return (
                  <tr key={s.t} className="row-h cursor-pointer" tabIndex={0} onClick={() => go('stock', s.t)} onKeyDown={(e) => e.key === 'Enter' && go('stock', s.t)} aria-label={`${s.t} giá ${fmtP(b.p)}, ${fmtPct(b.c)}`}>
                    <td className="!sticky left-0 bg-panel z-[1] !py-2">
                      <span className="inline-flex items-center gap-2">
                        <button onClick={(e) => { e.stopPropagation(); toggleWatch(s.t); }} aria-label={starred ? `Bỏ ${s.t} khỏi watchlist` : `Thêm ${s.t} vào watchlist`} aria-pressed={starred} className="hv-lime" style={{ color: starred ? T.lime : T.subtle }}>
                          <Star size={12} fill={starred ? T.lime : 'none'} />
                        </button>
                        <span className="f-mono font-medium" style={{ color: quiet ? 'var(--foreground)' : pxColor(b.p, b) }}>{s.t}</span>
                      </span>
                    </td>
                    <td className={cx('r num !py-2', quiet ? 'c-muted' : 'c-gold')}>{fmtP(b.ref)}</td>
                    <td className={cx('r num !py-2', quiet ? 'c-muted' : 'c-mint')}>{fmtP(b.ceil)}</td>
                    <td className={cx('r num !py-2', quiet ? 'c-muted' : 'c-sky')}>{fmtP(b.floor)}</td>
                    {b.bids.slice().reverse().flatMap((x, i) => [
                      <td key={'bp' + i} className="r num !py-2" style={{ color: pc(x.p, b) }}>{fmtP(x.p)}</td>,
                      <td key={'bv' + i} className="r num !py-2" style={{ color: vc }}>{fmtInt(x.v / 10)}</td>,
                    ])}
                    <td className="r num !py-2" style={{ background: 'var(--panel-2)', color: pxColor(b.p, b) }}><Flash value={b.p} className="px-1">{fmtP(b.p)}</Flash></td>
                    <td className="r num !py-2" style={{ background: 'var(--panel-2)', color: vc }}>{fmtInt(b.last / 10)}</td>
                    <td className="r num !py-2" style={{ background: 'var(--panel-2)', color: pxColor(b.p, b) }}>{b.d > 0 ? '+' : b.d < 0 ? MINUS : ''}{Math.abs(b.d).toFixed(2)}</td>
                    {b.asks.flatMap((x, i) => [
                      <td key={'ap' + i} className="r num !py-2" style={{ color: pc(x.p, b) }}>{fmtP(x.p)}</td>,
                      <td key={'av' + i} className="r num !py-2" style={{ color: vc }}>{fmtInt(x.v / 10)}</td>,
                    ])}
                    <td className="r num !py-2">{fmtInt(b.vol / 10)}</td>
                    <td className="r num !py-2" style={{ color: pc(b.hi, b) }}>{fmtP(b.hi)}</td>
                    <td className="r num !py-2" style={{ color: pc(b.lo, b) }}>{fmtP(b.lo)}</td>
                    <td className="r num !py-2 c-muted">{fmtInt(b.fb / 10)}</td>
                    <td className="r num !py-2 c-muted">{fmtInt(b.fs / 10)}</td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr><td colSpan={24}><EmptyState title={tab === 'watch' ? 'Watchlist đang trống' : 'Không có mã nào'} desc={tab === 'watch' ? 'Bấm ngôi sao ở bất kỳ bảng nào để thêm mã.' : 'Thử xoá ô lọc mã.'} /></td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 md:px-5 py-3 bd-t f-mono text-[10.5px] c-subtle">
          <span>{rows.length} mã · <span className="c-lime">{up} tăng</span> · <span className="c-coral">{dn} giảm</span></span>
          <span><span className="c-gold">■</span> Tham chiếu</span>
          <span><span className="c-mint">■</span> Trần</span>
          <span><span className="c-sky">■</span> Sàn</span>
          <span className="ml-auto">KL đơn vị 10 cp · Giá nghìn ₫ · {FRESH[freshEff].label}</span>
        </div>
      </Panel>
    </>
  );
}

/* ---- 7.8.6 Portfolio ---- */
const HOLDINGS = [
  { t: 'SSI', q: 3000, cost: 31.8, buy: '24/10', stop: 32.2 },
  { t: 'HPG', q: 5000, cost: 26.2, buy: '16/10', stop: 25.4 },
  { t: 'FPT', q: 800, cost: 121.0, buy: '02/09', stop: 116.5 },
  { t: 'DCM', q: 2000, cost: 38.6, buy: '29/10', stop: 35.6 },
  { t: 'MWG', q: 1000, cost: 58.4, buy: '09/10', stop: 56.0 },
  { t: 'VHM', q: 1500, cost: 46.0, buy: '18/09', stop: 43.0 },
];
const PF_CASH = 182400000;
const PF_CLOSED = [
  { t: 'VCI', d: '31/10', pl: 12.4, days: 18, why: 'Chạm mục tiêu 1' },
  { t: 'KDH', d: '15/10', pl: -6.8, days: 11, why: 'Dừng lỗ theo kế hoạch' },
  { t: 'DGC', d: '03/10', pl: 9.1, days: 26, why: 'Ngành chuyển Cuối sóng' },
];
const PF_DATES = tradingDates(60);
const PF_SERIES = (() => {
  const nav = pathSeries([[0, 100], [14, 103.2], [30, 97.6], [44, 99.1], [59, 108.4]], 60, 51, 0.006);
  const v = VNI.slice(-60).map((x) => x.v);
  return { nav, vni: v.map((x) => (x / v[0]) * 100) };
})();

function PortfolioPage() {
  const { live, go } = useApp();
  const [trade, setTrade] = useState(null);
  const rows = HOLDINGS.map((h) => {
    const s = STOCK_MAP[h.t];
    const lv = live[h.t];
    const ref = s.price / (1 + s.chg / 100);
    const val = h.q * lv.p * 1000;
    const pl = h.q * (lv.p - h.cost) * 1000;
    const plPct = (lv.p / h.cost - 1) * 100;
    const today = h.q * (lv.p - ref) * 1000;
    const toStop = (lv.p / h.stop - 1) * 100;
    const status = lv.p <= h.stop ? ['Thủng dừng lỗ', 'var(--coral)'] : toStop < 3 ? ['Gần dừng lỗ', 'var(--gold)'] : plPct > 15 ? ['Cân nhắc chốt lời', 'var(--sky)'] : ['Theo kế hoạch', 'var(--lime)'];
    return { h, s, lv, val, pl, plPct, today, toStop, status, risk: Math.max(0, (lv.p - h.stop) * h.q * 1000) };
  });
  const equity = rows.reduce((a, r) => a + r.val, 0);
  const nav = equity + PF_CASH;
  rows.forEach((r) => (r.w = (r.val / nav) * 100));
  const pl = rows.reduce((a, r) => a + r.pl, 0);
  const today = rows.reduce((a, r) => a + r.today, 0);
  const risk = rows.reduce((a, r) => a + r.risk, 0);
  const eqPct = (equity / nav) * 100;
  const plan = allocPlan();
  const bySector = SECTORS.map((sec) => ({
    sec,
    actual: rows.filter((r) => r.s.sector === sec.id).reduce((a, r) => a + r.w, 0),
    rec: plan.alloc.find((a) => a.s.id === sec.id)?.w || 0,
  })).filter((x) => x.actual > 0 || x.rec > 0);
  const maxW = Math.max(...bySector.flatMap((x) => [x.actual, x.rec]), 1);
  const alerts = rows.filter((r) => r.status[0] !== 'Theo kế hoạch');
  return (
    <>
      <PageTitle
        eyebrow="10 / PORTFOLIO"
        title="Biết mình đang lời lỗ vì đâu."
        desc="Danh mục ghi tay từ nhật ký giao dịch — Horsemoon không kết nối tài khoản chứng khoán và không đặt lệnh. Mỗi vị thế được đối chiếu với dừng lỗ, kết luận mới nhất và tỷ trọng khuyến nghị."
        right={<button className="btn btn-p" onClick={() => setTrade(STOCK_MAP.SSI)}><Plus size={13} /> Ghi giao dịch</button>}
      />
      <div className="grid grid-cols-12 gap-3">
        {[
          ['GIÁ TRỊ DANH MỤC', fmtInt(nav), '₫ · gồm tiền mặt', null],
          ['LÃI / LỖ CHƯA CHỐT', fmtSigned(pl), fmtPct((pl / (equity - pl)) * 100) + ' trên vốn đã giải ngân', pl],
          ['HÔM NAY', fmtSigned(Math.round(today / 1000) * 1000), fmtPct((today / nav) * 100) + ' NAV', today],
          ['TỶ TRỌNG CỔ PHIẾU', eqPct.toFixed(0) + '%', `Khuyến nghị ${REGIME.exposure}% · ${REGIME.state}`, null],
        ].map(([k, v, sub, tone]) => (
          <div key={k} className="hm-panel col-span-6 lg:col-span-3 p-4">
            <div className="eyebrow">{k}</div>
            <div className="num text-[24px] md:text-[28px] mt-2 leading-none" style={{ color: tone == null ? undefined : toneColor(tone) }}>{v}</div>
            <div className="f-mono text-[10px] c-subtle mt-1.5">{sub}</div>
          </div>
        ))}

        {alerts.length > 0 && (
          <div className="col-span-12 bd px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]" style={{ background: mix(T.coral, 7) }} role="status">
            <AlertTriangle size={14} className="c-coral shrink-0" />
            <span>{alerts.length} vị thế cần xem lại:</span>
            {alerts.map((r) => (
              <button key={r.h.t} className="inline-flex items-center gap-1.5 hover:underline" onClick={() => go('stock', r.h.t)}>
                <span className="f-mono">{r.h.t}</span><span style={{ color: r.status[1] }}>{r.status[0].toLowerCase()}</span>
              </button>
            ))}
          </div>
        )}

        <Panel className="col-span-12" eyebrow="01 / VỊ THẾ ĐANG MỞ" title={`${rows.length} mã · tiền mặt ${fmtInt(PF_CASH)} ₫`} noPad>
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead>
                <tr><th>Mã</th><th className="r">KL</th><th className="r">Giá vốn</th><th className="r">Giá</th><th className="r">Giá trị</th><th className="r">Lãi/lỗ</th><th className="r">%</th><th className="r">Tỷ trọng</th><th className="r">Dừng lỗ</th><th>Kết luận HM</th><th>Trạng thái</th><th className="r"><span className="sr-only">Thao tác</span></th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.h.t} className="row-h cursor-pointer" tabIndex={0} onClick={() => go('stock', r.h.t)} onKeyDown={(e) => e.key === 'Enter' && go('stock', r.h.t)}>
                    <td><span className="f-mono text-[13px]">{r.h.t}</span><div className="f-mono text-[10px] c-subtle">mua {r.h.buy}</div></td>
                    <td className="r num">{fmtInt(r.h.q)}</td>
                    <td className="r num c-muted">{fmtP(r.h.cost)}</td>
                    <td className="r"><Flash value={r.lv.p} className="num px-1">{fmtP(r.lv.p)}</Flash></td>
                    <td className="r num">{fmtInt(r.val)}</td>
                    <td className="r num" style={{ color: toneColor(r.pl) }}>{fmtSigned(r.pl)}</td>
                    <td className="r"><Pct v={r.plPct} /></td>
                    <td className="r num">{r.w.toFixed(1)}%</td>
                    <td className="r num"><span className="c-muted">{fmtP(r.h.stop)}</span> <span className="text-[11px]" style={{ color: r.toStop < 3 ? 'var(--coral)' : 'var(--subtle)' }}>{r.toStop <= 0 ? 'đã thủng' : fmtPct((r.h.stop / r.lv.p - 1) * 100, 1)}</span></td>
                    <td><VerdictPill v={r.s.verdict} size="sm" /></td>
                    <td><span className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: r.status[1] }}><span aria-hidden className="w-1.5 h-1.5" style={{ background: r.status[1] }} />{r.status[0]}</span></td>
                    <td className="r"><button className="btn btn-g btn-sm !px-2" aria-label={`Ghi giao dịch ${r.h.t}`} onClick={(e) => { e.stopPropagation(); setTrade(r.s); }}><Pencil size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="col-span-12 lg:col-span-7" eyebrow="02 / HIỆU SUẤT 60 PHIÊN" title="Danh mục so với VNINDEX" right={<SeriesKey items={[{ key: 'nav', label: 'Danh mục', color: 'var(--s1)' }, { key: 'vni', label: 'VNINDEX', color: 'var(--s2)' }]} />}>
          <MultiLineChart labels={PF_DATES.map((d) => d.d)} series={[{ key: 'nav', label: 'Danh mục', color: 'var(--s1)', values: PF_SERIES.nav }, { key: 'vni', label: 'VNINDEX', color: 'var(--s2)', values: PF_SERIES.vni }]} height={260} fmt={(v) => v.toFixed(0)} baseline={100} />
          <p className="text-[12.5px] c-muted mt-2">Cùng mốc 100 ngày {PF_DATES[0].d}. Danh mục <span className="num c-fg">{fmtPct(PF_SERIES.nav[59] - 100, 1)}</span> so với VNINDEX <span className="num c-fg">{fmtPct(PF_SERIES.vni[59] - 100, 1)}</span>.</p>
        </Panel>

        <Panel className="col-span-12 lg:col-span-5" eyebrow="03 / TỶ TRỌNG THEO NGÀNH" title="Thực tế so với khuyến nghị" right={<SeriesKey items={[{ key: 'a', label: 'Thực tế', color: 'var(--s1)' }, { key: 'r', label: 'Khuyến nghị', color: 'var(--s2)' }]} />}>
          <ul className="space-y-3">
            {bySector.map(({ sec, actual, rec }) => (
              <li key={sec.id}>
                <div className="flex justify-between text-[12.5px] mb-1">
                  <span>{sec.short}</span>
                  <span className="num c-muted">{actual.toFixed(0)}% <span className="c-subtle">/ {rec.toFixed(0)}%</span></span>
                </div>
                <div className="space-y-[2px]" aria-hidden>
                  <div className="h-2" style={{ width: `${(actual / maxW) * 100}%`, background: 'var(--s1)', minWidth: actual ? 2 : 0 }} />
                  <div className="h-2" style={{ width: `${(rec / maxW) * 100}%`, background: 'var(--s2)', minWidth: rec ? 2 : 0 }} />
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[12px] c-muted mt-4">Bất động sản chiếm {(bySector.find((x) => x.sec.id === 're')?.actual || 0).toFixed(0)}% dù ngành đang Ngoài sóng — khuyến nghị 0%.</p>
        </Panel>

        <Panel className="col-span-12 md:col-span-6" eyebrow="04 / RỦI RO ĐANG MỞ" title={`${((risk / nav) * 100).toFixed(1)}% NAV nếu mọi mã chạm dừng lỗ`}>
          <div className="space-y-2">
            {rows.slice().sort((a, b) => b.risk - a.risk).map((r) => (
              <div key={r.h.t} className="grid grid-cols-[48px_1fr_110px] gap-3 items-center text-[12.5px]">
                <span className="f-mono">{r.h.t}</span>
                <span className="h-2" style={{ background: `rgba(${T.hl},.06)` }}><span className="block h-full" style={{ width: `${(r.risk / Math.max(...rows.map((x) => x.risk), 1)) * 100}%`, background: 'var(--gold)' }} /></span>
                <span className="num text-right c-muted">{r.risk ? fmtInt(r.risk) : 'đã thủng'}</span>
              </div>
            ))}
          </div>
          <p className="text-[12px] c-muted mt-3">Quy tắc của chế độ hiện tại: tổng rủi ro mở không quá 6% NAV.</p>
        </Panel>

        <Panel className="col-span-12 md:col-span-6" eyebrow="05 / ĐÃ ĐÓNG GẦN ĐÂY" title="3 giao dịch" right={<button className="btn btn-g btn-sm" onClick={() => go('journal')}>Nhật ký <ArrowRight size={12} /></button>} noPad>
          <table className="tbl">
            <thead><tr><th>Mã</th><th>Ngày đóng</th><th className="r">Kết quả</th><th className="r">Số ngày</th><th>Lý do</th></tr></thead>
            <tbody>
              {PF_CLOSED.map((c) => (
                <tr key={c.t}><td className="f-mono">{c.t}</td><td className="num c-muted">{c.d}</td><td className="r"><Pct v={c.pl} /></td><td className="r num c-muted">{c.days}</td><td className="text-[12px] c-muted">{c.why}</td></tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      {trade && <TradeLogDialog open onClose={() => setTrade(null)} stock={trade} />}
    </>
  );
}

/* ---- 7.8.7 Thesis journal ---- */
const J_STATUS = {
  open: { l: 'Đang mở', c: 'var(--sky)' },
  right: { l: 'Luận điểm đúng', c: 'var(--lime)' },
  wrong: { l: 'Luận điểm sai', c: 'var(--coral)' },
  early: { l: 'Đóng sớm', c: 'var(--gold)' },
};
const J_TAGS = ['Breakout', 'Ngành dẫn sóng', 'Khởi sóng ngành', 'Tăng trưởng LN', 'Vĩ mô', 'Bắt đáy', 'Dòng tiền tổ chức'];
const JOURNAL_INIT = [
  { id: 'j1', t: 'SSI', open: '24/10', status: 'open', entry: 31.8, stop: 32.2, target: 41.45, tags: ['Breakout', 'Ngành dẫn sóng'], thesis: 'Nền giá 31 phiên chặt, ngành Chứng khoán dẫn sóng và margin toàn thị trường tăng. Mua sớm trong nền, chờ breakout có khối lượng để gia tăng.', invalid: 'Đóng cửa dưới 32.20 hoặc ngành Chứng khoán chuyển Cuối sóng.', events: [['24/10', 'Mua 3.000 cp @ 31.80'], ['31/10', 'Dời dừng lỗ lên 32.20 — vị thế không còn rủi ro vốn'], ['05/11', 'Vượt pivot 33.20, KL 1.81× — luận điểm được xác nhận']] },
  { id: 'j2', t: 'HPG', open: '16/10', status: 'open', entry: 26.2, stop: 25.4, target: 31.0, tags: ['Khởi sóng ngành', 'Vĩ mô'], thesis: 'Giá thép HRC Trung Quốc tăng 3 tuần, ngành Thép chuyển Khởi sóng. HPG tích lũy 6 tuần dưới 28.10 với khối lượng giảm dần.', invalid: 'Đóng cửa dưới 25.40 hoặc giá HRC quay đầu giảm 2 tuần liên tiếp.', events: [['16/10', 'Mua 5.000 cp @ 26.20'], ['04/11', 'Thép chính thức chuyển pha Khởi sóng']] },
  { id: 'j3', t: 'VHM', open: '18/09', status: 'open', entry: 46.0, stop: 43.0, target: 54.0, tags: ['Bắt đáy'], thesis: 'Kỳ vọng hồi phục sau tin mở bán dự án mới; giá đã giảm 25% từ đỉnh.', invalid: 'Đóng cửa dưới 43.00.', breached: true, events: [['18/09', 'Mua 1.500 cp @ 46.00'], ['04/11', 'Vinhomes lùi mở bán sang Q1/2027'], ['07/11', 'Thủng 43.00 — điều kiện sai đã xảy ra']] },
  { id: 'j4', t: 'DCM', open: '29/10', status: 'open', entry: 38.6, stop: 35.6, target: 44.5, tags: ['Breakout', 'Tăng trưởng LN'], thesis: 'Giá urê phục hồi, LNST quý 3 tăng 48%. Mua tại điểm breakout 36.80.', invalid: 'Đóng cửa dưới 35.60.', events: [['29/10', 'Mua 2.000 cp @ 38.60 — mua đuổi 4.9% trên pivot']] },
  { id: 'j5', t: 'VCI', open: '13/10', close: '31/10', status: 'right', pl: 12.4, entry: 36.6, stop: 34.0, target: 41.1, tags: ['Breakout', 'Ngành dẫn sóng'], thesis: 'Breakout nền 5 tuần cùng nhóm Chứng khoán.', invalid: 'Dưới 34.00.', lesson: 'Chốt toàn bộ ở mục tiêu 1 đúng kế hoạch. Lần sau có thể giữ một nửa với dừng lỗ dời lên giá vốn.', events: [['13/10', 'Mua @ 36.60'], ['31/10', 'Bán @ 41.15 — chạm mục tiêu 1']] },
  { id: 'j6', t: 'KDH', open: '04/10', close: '15/10', status: 'wrong', pl: -6.8, entry: 32.4, stop: 30.2, target: 37.0, tags: ['Bắt đáy'], thesis: 'Giá chạm hỗ trợ dài hạn, kỳ vọng hồi kỹ thuật.', invalid: 'Dưới 30.20.', lesson: 'Mua khi ngành BĐS đang Ngoài sóng — vi phạm quy tắc chỉ mua ngành Sóng mạnh/Khởi sóng. Dừng lỗ đúng kỷ luật.', events: [['04/10', 'Mua @ 32.40'], ['15/10', 'Bán @ 30.20 — dừng lỗ']] },
  { id: 'j7', t: 'DGC', open: '08/09', close: '03/10', status: 'early', pl: 9.1, entry: 94.0, stop: 88.0, target: 110.0, tags: ['Tăng trưởng LN', 'Dòng tiền tổ chức'], thesis: 'Khối ngoại mua ròng 8 phiên, biên lợi nhuận phốt pho vàng cải thiện.', invalid: 'Dưới 88.00.', lesson: 'Đóng khi ngành Hóa chất chuyển Cuối sóng, trước mục tiêu. Quyết định hợp lý: mã giảm thêm 7% sau đó.', events: [['08/09', 'Mua @ 94.00'], ['03/10', 'Bán @ 102.55 — ngành chuyển pha']] },
];
function aiCritique(t, entry, stop, target) {
  const s = STOCK_MAP[t];
  if (!s) return [];
  const sec = SECTOR_MAP[s.sector];
  const rr = stop && target && entry > stop ? (target - entry) / (entry - stop) : null;
  const dist = (entry / s.pivot - 1) * 100;
  return [
    ['Ngành', ['leading', 'improving'].includes(sec.phase), `${sec.name} đang ở pha ${PHASES[sec.phase].label}${['leading', 'improving'].includes(sec.phase) ? ' — đúng quy tắc chọn ngành.' : ' — trái quy tắc chỉ mua ngành Sóng mạnh/Khởi sóng.'}`],
    ['Điểm mua', dist >= -3 && dist <= 5, `Giá vào cách pivot ${fmtP(s.pivot)} ${fmtPct(dist, 1)}${dist > 5 ? ' — đang mua đuổi, rủi ro tăng.' : dist < -3 ? ' — còn xa pivot, nền giá chưa hoàn thiện.' : ' — trong vùng mua.'}`],
    ['Lợi nhuận / rủi ro', rr != null && rr >= 2, rr == null ? 'Chưa có dừng lỗ hoặc mục tiêu hợp lệ.' : `R:R = 1:${rr.toFixed(2)}${rr >= 2 ? ' — đạt mức tối thiểu 1:2.' : ' — dưới 1:2, cân nhắc mục tiêu xa hơn hoặc dừng lỗ gần hơn.'}`],
    ['Hội tụ', s.conv >= 70, `Điểm hội tụ ${s.conv}/100, kết luận hiện tại: ${VERDICTS[s.verdict].label}.`],
  ];
}
function CritiqueList({ items }) {
  return (
    <ul className="space-y-2">
      {items.map(([k, ok, text]) => (
        <li key={k} className="grid grid-cols-[18px_1fr] gap-2 text-[12.5px]">
          {ok ? <CircleCheck size={14} className="c-lime mt-0.5" aria-label="Đạt" /> : <AlertTriangle size={14} className="c-gold mt-0.5" aria-label="Cần xem lại" />}
          <span><span className="c-fg">{k}.</span> <span className="c-muted">{text}</span></span>
        </li>
      ))}
    </ul>
  );
}

function JournalDialog({ open, onClose, onSave }) {
  const { live } = useApp();
  const [f, setF] = useState({ t: 'HSG', thesis: '', invalid: '', stop: '', target: '', tags: [] });
  const [crit, setCrit] = useState(null);
  const set = (k, v) => {
    setF((x) => ({ ...x, [k]: v }));
    setCrit(null);
  };
  useEffect(() => {
    if (open) {
      const s = STOCK_MAP.HSG;
      setF({ t: 'HSG', thesis: '', invalid: '', stop: fmtP(planFor(s).stop), target: fmtP(planFor(s).t1), tags: [] });
      setCrit(null);
    }
  }, [open]);
  const entry = live[f.t]?.p || STOCK_MAP[f.t].price;
  const ok = f.thesis.trim().length >= 10 && f.invalid.trim().length >= 5;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      width={560}
      eyebrow="NHẬT KÝ LUẬN ĐIỂM"
      title="Viết lý do trước khi mua"
      footer={
        <>
          <button className="btn btn-s mr-auto" onClick={() => setCrit(aiCritique(f.t, entry, +f.stop, +f.target))}><Sparkles size={13} /> AI phản biện</button>
          <button className="btn btn-g" onClick={onClose}>Huỷ</button>
          <button className="btn btn-p" disabled={!ok} onClick={() => onSave({ ...f, entry, stop: +f.stop, target: +f.target })}>Lưu luận điểm</button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-4 gap-2">
          <Field label="Mã">
            <select className="hm-input" value={f.t} onChange={(e) => { const s = STOCK_MAP[e.target.value]; setF((x) => ({ ...x, t: s.t, stop: fmtP(planFor(s).stop), target: fmtP(planFor(s).t1) })); setCrit(null); }}>
              {STOCKS.map((s) => <option key={s.t}>{s.t}</option>)}
            </select>
          </Field>
          <Field label="Giá vào"><div className="hm-input num flex items-center justify-end">{fmtP(entry)}</div></Field>
          <Field label="Dừng lỗ"><input className="hm-input num text-right" value={f.stop} onChange={(e) => set('stop', e.target.value)} inputMode="decimal" /></Field>
          <Field label="Mục tiêu"><input className="hm-input num text-right" value={f.target} onChange={(e) => set('target', e.target.value)} inputMode="decimal" /></Field>
        </div>
        <Field label="Luận điểm — vì sao mua?" hint="Ít nhất 10 ký tự. Viết điều bạn tin sẽ xảy ra, không phải điều bạn hy vọng.">
          <textarea className="hm-input !h-20 py-2 resize-none" value={f.thesis} onChange={(e) => set('thesis', e.target.value)} placeholder="Ví dụ: Thép chuyển Khởi sóng, HSG sát pivot 20.30 với KL 1.7×…" />
        </Field>
        <Field label="Điều kiện sai — khi nào bạn thừa nhận mình sai?">
          <input className="hm-input" value={f.invalid} onChange={(e) => set('invalid', e.target.value)} placeholder={`Ví dụ: đóng cửa dưới ${f.stop || '…'}`} />
        </Field>
        <fieldset>
          <legend className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle mb-1.5">Loại luận điểm</legend>
          <div className="flex flex-wrap gap-1.5">
            {J_TAGS.map((tg) => {
              const on = f.tags.includes(tg);
              return (
                <button key={tg} aria-pressed={on} className={cx('f-mono text-[11px] px-2 h-7 bd transition-colors', on ? 'c-lime' : 'c-muted hv-fg')} style={on ? { borderColor: 'rgba(var(--lime-rgb),.45)', background: 'var(--sidebar-accent)' } : undefined} onClick={() => set('tags', on ? f.tags.filter((x) => x !== tg) : [...f.tags, tg])}>
                  {tg}
                </button>
              );
            })}
          </div>
        </fieldset>
        {crit && (
          <div className="bd p-3 view-in" style={{ background: 'var(--sidebar-accent)' }} aria-live="polite">
            <div className="eyebrow mb-2 inline-flex items-center gap-1.5"><Sparkles size={11} /> AI PHẢN BIỆN · {f.t}</div>
            <CritiqueList items={crit} />
          </div>
        )}
      </div>
    </Dialog>
  );
}

function JournalPage() {
  const { live, go } = useApp();
  const [items, setItems] = useState(JOURNAL_INIT);
  const [filter, setFilter] = useState('all');
  const [sel, setSel] = useState('j3');
  const [dlg, setDlg] = useState(false);
  const [showCrit, setShowCrit] = useState(false);
  const list = items.filter((j) => filter === 'all' || (filter === 'open' ? j.status === 'open' : j.status !== 'open'));
  const cur = items.find((j) => j.id === sel) || list[0];
  const closed = items.filter((j) => j.status !== 'open');
  const wins = closed.filter((j) => j.pl > 0);
  const losses = closed.filter((j) => j.pl <= 0);
  const avg = (a) => (a.length ? a.reduce((x, j) => x + j.pl, 0) / a.length : 0);
  const tagStats = J_TAGS.map((tg) => {
    const js = closed.filter((j) => j.tags.includes(tg));
    return { tg, n: js.length, win: js.filter((j) => j.pl > 0).length, avg: avg(js) };
  }).filter((x) => x.n);
  const plOf = (j) => (j.status === 'open' ? (live[j.t].p / j.entry - 1) * 100 : j.pl);
  const save = (f) => {
    const id = 'j' + Date.now();
    setItems((xs) => [{ id, t: f.t, open: '07/11', status: 'open', entry: f.entry, stop: f.stop, target: f.target, tags: f.tags, thesis: f.thesis, invalid: f.invalid, events: [['07/11', `Ghi luận điểm @ ${fmtP(f.entry)}`]] }, ...xs]);
    setSel(id);
    setFilter('all');
    setDlg(false);
  };
  return (
    <>
      <PageTitle
        eyebrow="11 / THESIS JOURNAL"
        title="Viết lý do trước khi mua."
        desc="Mỗi giao dịch gắn với một luận điểm và một điều kiện sai. Khi điều kiện sai xảy ra, Horsemoon nhắc bạn — và khi đóng vị thế, bạn ghi lại bài học để lần sau không lặp lại."
        right={<button className="btn btn-p" onClick={() => setDlg(true)}><Plus size={13} /> Luận điểm mới</button>}
      />
      <div className="grid grid-cols-12 gap-3">
        {[
          ['TỶ LỆ THẮNG', closed.length ? `${Math.round((wins.length / closed.length) * 100)}%` : '—', `${wins.length} thắng / ${closed.length} đã đóng`],
          ['LÃI TB / LỖ TB', `${fmtPct(avg(wins), 1)} / ${fmtPct(avg(losses), 1)}`, `Tỷ lệ ${(avg(wins) / Math.abs(avg(losses) || 1)).toFixed(2)} : 1`],
          ['KỶ LUẬT DỪNG LỖ', '1 / 2', 'lần điều kiện sai được tôn trọng'],
          ['ĐANG MỞ', `${items.filter((j) => j.status === 'open').length}`, `${items.filter((j) => j.breached).length} đã chạm điều kiện sai`],
        ].map(([k, v, sub]) => (
          <div key={k} className="hm-panel col-span-6 lg:col-span-3 p-4">
            <div className="eyebrow">{k}</div>
            <div className="num text-[24px] mt-2 leading-none">{v}</div>
            <div className="f-mono text-[10px] c-subtle mt-1.5">{sub}</div>
          </div>
        ))}

        <Panel className="col-span-12 lg:col-span-5" eyebrow="01 / LUẬN ĐIỂM" title={`${list.length} mục`} right={<Segmented size="sm" label="Trạng thái" value={filter} onChange={setFilter} options={[{ v: 'all', l: 'Tất cả' }, { v: 'open', l: 'Đang mở' }, { v: 'closed', l: 'Đã đóng' }]} />} noPad>
          <ul role="listbox" aria-label="Danh sách luận điểm" className="max-h-[640px] overflow-auto scroll-thin">
            {list.map((j) => {
              const st = J_STATUS[j.status];
              const active = cur && cur.id === j.id;
              const p = plOf(j);
              return (
                <li key={j.id} className="bd-t first:border-0">
                  <button role="option" aria-selected={active} onClick={() => { setSel(j.id); setShowCrit(false); }} className={cx('w-full text-left px-4 md:px-5 py-3 transition-colors', active ? '' : 'hv-wash')} style={active ? { background: 'var(--sidebar-accent)', boxShadow: 'inset 2px 0 0 var(--lime)' } : undefined}>
                    <div className="flex items-center gap-2">
                      <span className="f-mono text-[13.5px]">{j.t}</span>
                      <span className="f-mono text-[10px] c-subtle">{j.open}{j.close ? ` → ${j.close}` : ''}</span>
                      {j.breached && <Pill size="sm" color="var(--coral)">CHẠM ĐIỀU KIỆN SAI</Pill>}
                      <span className="ml-auto"><Pct v={p} className="text-[12px]" /></span>
                    </div>
                    <p className="text-[12.5px] c-muted mt-1 line-clamp-2">{j.thesis}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className="inline-flex items-center gap-1.5 f-mono text-[10.5px]" style={{ color: st.c }}><span aria-hidden className="w-1.5 h-1.5" style={{ background: st.c }} />{st.l}</span>
                      <span className="f-mono text-[10px] c-subtle truncate">{j.tags.join(' · ')}</span>
                    </div>
                  </button>
                </li>
              );
            })}
            {!list.length && <li><EmptyState title="Chưa có luận điểm" desc="Ghi lý do mua trước khi đặt lệnh — đó là cách nhanh nhất để thấy mình sai ở đâu." /></li>}
          </ul>
        </Panel>

        {cur && (
          <Panel
            className="col-span-12 lg:col-span-7"
            eyebrow={`02 / ${J_STATUS[cur.status].l.toUpperCase()}`}
            title={`${cur.t} · ${STOCK_MAP[cur.t].name}`}
            right={<button className="btn btn-s btn-sm" onClick={() => go('stock', cur.t)}>Mở mã <ArrowUpRight size={12} /></button>}
          >
            {cur.breached && (
              <div className="bd px-3 py-2.5 mb-4 flex items-start gap-2 text-[12.5px]" style={{ background: mix(T.coral, 8), borderColor: mix(T.coral, 40) }} role="alert">
                <AlertTriangle size={14} className="c-coral shrink-0 mt-0.5" />
                <span>Điều kiện sai đã xảy ra ({cur.invalid.toLowerCase()}) nhưng vị thế vẫn đang mở. Theo kế hoạch, bạn nên đóng vị thế này.</span>
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bd mb-4" style={{ background: 'var(--line)' }}>
              {[
                ['Giá vào', fmtP(cur.entry), null],
                ['Dừng lỗ', fmtP(cur.stop), 'var(--coral)'],
                ['Mục tiêu', fmtP(cur.target), null],
                [cur.status === 'open' ? 'Hiện tại' : 'Kết quả', fmtPct(plOf(cur), 1), toneColor(plOf(cur))],
              ].map(([k, v, c]) => (
                <div key={k} className="bg-panel px-3 py-2.5">
                  <div className="f-mono text-[10px] c-subtle uppercase tracking-[0.1em]">{k}</div>
                  <div className="num text-[17px] mt-1" style={{ color: c || undefined }}>{v}</div>
                </div>
              ))}
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <div className="f-mono text-[10px] c-subtle uppercase tracking-[0.12em] mb-1.5">Luận điểm</div>
                <p className="text-[13.5px] leading-relaxed">{cur.thesis}</p>
              </div>
              <div>
                <div className="f-mono text-[10px] c-subtle uppercase tracking-[0.12em] mb-1.5">Điều kiện sai</div>
                <p className="text-[13.5px] leading-relaxed">{cur.invalid}</p>
              </div>
            </div>
            {cur.lesson && (
              <div className="mt-4 bd-l pl-3" style={{ borderColor: 'var(--lime)', borderLeftWidth: 2 }}>
                <div className="f-mono text-[10px] c-lime uppercase tracking-[0.12em] mb-1">Bài học</div>
                <p className="text-[13px] c-muted leading-relaxed">{cur.lesson}</p>
              </div>
            )}
            <div className="f-mono text-[10px] c-subtle uppercase tracking-[0.12em] mt-5 mb-2">Dòng thời gian</div>
            <ol className="relative pl-5">
              <span aria-hidden className="absolute left-[5px] top-1 bottom-1 w-px" style={{ background: 'var(--line)' }} />
              {cur.events.map(([d, e], i) => (
                <li key={i} className="relative pb-3 last:pb-0">
                  <span aria-hidden className="absolute -left-5 top-[5px] w-[11px] h-[11px] bd" style={{ background: i === cur.events.length - 1 ? 'var(--lime)' : 'var(--panel)', borderColor: i === cur.events.length - 1 ? 'var(--lime)' : 'var(--input)' }} />
                  <span className="num text-[11.5px] c-subtle mr-2">{d}</span>
                  <span className="text-[13px]">{e}</span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2 mt-5 pt-4 bd-t">
              <button className="btn btn-s btn-sm" onClick={() => setShowCrit((x) => !x)} aria-expanded={showCrit}><Sparkles size={12} /> AI phản biện</button>
              {cur.status === 'open' && (
                <button className="btn btn-s btn-sm" onClick={() => setItems((xs) => xs.map((j) => (j.id === cur.id ? { ...j, status: plOf(j) >= 0 ? 'right' : 'wrong', close: '07/11', pl: +plOf(j).toFixed(1), breached: false, lesson: 'Chưa ghi bài học — bấm để bổ sung.', events: [...j.events, ['07/11', `Đóng vị thế @ ${fmtP(live[j.t].p)}`]] } : j)))}>
                  <CircleStop size={12} /> Đóng vị thế
                </button>
              )}
            </div>
            {showCrit && (
              <div className="bd p-3 mt-3 view-in" style={{ background: 'var(--sidebar-accent)' }} aria-live="polite">
                <div className="eyebrow mb-2 inline-flex items-center gap-1.5"><Sparkles size={11} /> AI PHẢN BIỆN · TẠI THỜI ĐIỂM MUA</div>
                <CritiqueList items={aiCritique(cur.t, cur.entry, cur.stop, cur.target)} />
              </div>
            )}
          </Panel>
        )}

        <Panel className="col-span-12" eyebrow="03 / HIỆU QUẢ THEO LOẠI LUẬN ĐIỂM" title="Bạn kiếm tiền tốt nhất với kiểu giao dịch nào" noPad>
          <table className="tbl">
            <thead><tr><th>Loại luận điểm</th><th className="r">Đã đóng</th><th className="r">Thắng</th><th className="r">Lãi/lỗ TB</th><th>Nhận xét</th></tr></thead>
            <tbody>
              {tagStats.map((x) => (
                <tr key={x.tg}>
                  <td>{x.tg}</td>
                  <td className="r num">{x.n}</td>
                  <td className="r num">{x.win} / {x.n}</td>
                  <td className="r"><Pct v={x.avg} /></td>
                  <td className="text-[12.5px] c-muted !whitespace-normal">{x.avg > 5 ? 'Thế mạnh — ưu tiên kiểu giao dịch này.' : x.avg < 0 ? 'Đang thua lỗ — cân nhắc ngừng hoặc đổi quy tắc.' : 'Hoà vốn — cần thêm dữ liệu.'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <JournalDialog open={dlg} onClose={() => setDlg(false)} onSave={save} />
    </>
  );
}

/* ---- 7.8.8 Alerts ---- */
const ALERT_KINDS = {
  above: { l: 'Giá vượt lên', target: 'stock', unit: '' },
  below: { l: 'Giá thủng xuống', target: 'stock', unit: '' },
  vol: { l: 'Khối lượng đột biến', target: 'stock', unit: '× TB20' },
  score: { l: 'Điểm hội tụ vượt', target: 'stock', unit: '/100' },
  phase: { l: 'Ngành chuyển pha', target: 'sector', unit: '' },
  news: { l: 'Tin tác động cao', target: 'stock', unit: '' },
};
const ALERTS_INIT = [
  { id: 'al1', kind: 'above', t: 'SSI', v: '33.20', ch: ['Email'], on: true, fired: '14:05 hôm nay', n: 1 },
  { id: 'al2', kind: 'phase', t: 'steel', v: 'Khởi sóng', ch: ['Email'], on: true, fired: '13:22 hôm nay', n: 2 },
  { id: 'al3', kind: 'below', t: 'VHM', v: '43.00', ch: ['Email'], on: true, fired: '10:47 hôm nay', n: 1 },
  { id: 'al4', kind: 'vol', t: 'HPG', v: '1.5', ch: ['Email'], on: false, fired: '04/11', n: 3 },
  { id: 'al5', kind: 'score', t: 'DCM', v: '85', ch: ['Email'], on: false, fired: null, n: 0 },
];
const ALERT_HISTORY = [
  ...NOTIFS.map((x) => ({ ...x, d: 'Hôm nay', ch: ['Email'] })),
  { t: '15:02', d: '06/11', title: 'HPG khối lượng 1.64× TB20', body: 'Khối lượng tăng khi giá sát pivot 28.10.', tone: 'lime', ch: ['Email'] },
  { t: '09:15', d: '05/11', title: 'Thép chuyển pha Khởi sóng (tuần 1)', body: 'RS-Momentum vượt 100.', tone: 'gold', ch: ['Email'] },
  { t: '14:40', d: '04/11', title: 'HPG khối lượng 1.52× TB20', body: 'Phiên tăng 2.1%.', tone: 'lime', ch: ['Email'] },
];
const CH_ICON = { Email: Mail, Telegram: Send, Push: Smartphone, Zalo: MessageCircle, Webhook: Webhook };
const CH_TIER = { Email: 'free', Telegram: 'pro', Push: 'pro', Zalo: 'max', Webhook: 'max' };

function NewAlertDialog({ open, onClose, onSave }) {
  const { tier } = useApp();
  const [f, setF] = useState({ kind: 'above', t: 'HPG', v: '28.10', ch: ['Email'], once: true });
  useEffect(() => {
    if (open) setF({ kind: 'above', t: 'HPG', v: '28.10', ch: ['Email'], once: true });
  }, [open]);
  const k = ALERT_KINDS[f.kind];
  const allowed = TIERS[tier].channels;
  const setKind = (kind) => {
    const target = ALERT_KINDS[kind].target;
    const t = target === 'sector' ? 'chem' : STOCK_MAP[f.t] ? f.t : 'HPG';
    const s = STOCK_MAP[t];
    const v = kind === 'above' ? fmtP(s.pivot) : kind === 'below' ? fmtP(planFor(s).stop) : kind === 'vol' ? '1.5' : kind === 'score' ? '80' : kind === 'phase' ? 'Sóng mạnh' : '';
    setF((x) => ({ ...x, kind, t, v }));
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="CẢNH BÁO MỚI"
      title="Báo cho tôi khi…"
      width={500}
      footer={<><button className="btn btn-g" onClick={onClose}>Huỷ</button><button className="btn btn-p" disabled={!f.ch.length} onClick={() => onSave(f)}>Lưu cảnh báo</button></>}
    >
      <div className="space-y-3">
        <Field label="Loại tín hiệu">
          <select className="hm-input" value={f.kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(ALERT_KINDS).map(([v, x]) => <option key={v} value={v}>{x.l}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={k.target === 'sector' ? 'Ngành' : 'Mã'}>
            {k.target === 'sector' ? (
              <select className="hm-input" value={f.t} onChange={(e) => setF((x) => ({ ...x, t: e.target.value }))}>
                {SECTORS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            ) : (
              <select className="hm-input" value={f.t} onChange={(e) => setF((x) => ({ ...x, t: e.target.value }))}>
                {STOCKS.map((s) => <option key={s.t}>{s.t}</option>)}
              </select>
            )}
          </Field>
          <Field label={`Ngưỡng ${k.unit}`.trim()}>
            {f.kind === 'phase' ? (
              <select className="hm-input" value={f.v} onChange={(e) => setF((x) => ({ ...x, v: e.target.value }))}>
                {Object.values(PHASES).map((p) => <option key={p.label}>{p.label}</option>)}
              </select>
            ) : f.kind === 'news' ? (
              <div className="hm-input flex items-center c-muted text-[12.5px]">Mọi tin mức Cao</div>
            ) : (
              <input className="hm-input num text-right" value={f.v} onChange={(e) => setF((x) => ({ ...x, v: e.target.value }))} inputMode="decimal" />
            )}
          </Field>
        </div>
        <fieldset>
          <legend className="f-mono text-[10px] uppercase tracking-[0.12em] c-subtle mb-2">Kênh nhận</legend>
          <div className="grid grid-cols-3 gap-2">
            {ALL_CHANNELS.map((c) => {
              const ok = allowed.includes(c);
              const on = f.ch.includes(c);
              return (
                <label key={c} className={cx('bd h-9 px-2.5 flex items-center gap-2 text-[12.5px]', ok ? 'cursor-pointer' : 'opacity-50')} title={ok ? undefined : `Gói ${TIERS[CH_TIER[c]].name}`} style={on ? { borderColor: 'rgba(var(--lime-rgb),.4)' } : undefined}>
                  <input type="checkbox" disabled={!ok} checked={on} onChange={() => setF((x) => ({ ...x, ch: on ? x.ch.filter((y) => y !== c) : [...x.ch, c] }))} />
                  {c}
                  {!ok && <Lock size={10} className="ml-auto" aria-label="Bị khóa" />}
                </label>
              );
            })}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-[12.5px] cursor-pointer">
          <input type="checkbox" checked={f.once} onChange={(e) => setF((x) => ({ ...x, once: e.target.checked }))} />
          Chỉ báo lần đầu, sau đó tự tạm dừng
        </label>
      </div>
    </Dialog>
  );
}

function AlertsPage() {
  const { tier, setTier, go } = useApp();
  const [alerts, setAlerts] = useState(ALERTS_INIT);
  const [dlg, setDlg] = useState(false);
  const [quiet, setQuiet] = useState(true);
  const [linked, setLinked] = useState({ Email: true });
  const limit = TIERS[tier].alerts;
  const used = alerts.filter((a) => a.on).length;
  const full = used >= limit;
  const label = (a) => (ALERT_KINDS[a.kind].target === 'sector' ? SECTOR_MAP[a.t].name : a.t);
  const cond = (a) => `${ALERT_KINDS[a.kind].l}${a.kind === 'news' ? '' : ' ' + a.v + (ALERT_KINDS[a.kind].unit && a.kind !== 'phase' ? ALERT_KINDS[a.kind].unit : '')}`;
  const toggle = (a, on) => {
    if (on && full) return;
    setAlerts((xs) => xs.map((x) => (x.id === a.id ? { ...x, on } : x)));
  };
  const save = (f) => {
    setAlerts((xs) => [{ id: 'al' + Date.now(), kind: f.kind, t: f.t, v: f.v, ch: f.ch, on: !full, fired: null, n: 0 }, ...xs]);
    setDlg(false);
  };
  return (
    <>
      <PageTitle
        eyebrow="12 / SIGNAL ALERTS"
        title="Để tín hiệu tìm bạn."
        desc="Cảnh báo giá, khối lượng, điểm hội tụ, chuyển pha ngành và tin tác động cao — gửi qua kênh bạn chọn. Đặt một lần, không cần dán mắt vào bảng giá."
        right={<button className="btn btn-p" onClick={() => setDlg(true)}><Plus size={13} /> Tạo cảnh báo</button>}
      />
      <div className="grid grid-cols-12 gap-3">
        <div className="hm-panel col-span-12 p-4 md:p-5 flex flex-wrap items-center gap-x-6 gap-y-3">
          <div>
            <div className="eyebrow">ĐANG DÙNG</div>
            <div className="num text-[28px] leading-none mt-2">{used}<span className="c-subtle text-[16px]"> / {limit}</span></div>
          </div>
          <div className="flex-1 min-w-[200px]">
            <div className="h-2" style={{ background: `rgba(${T.hl},.08)` }} role="meter" aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit} aria-label="Số cảnh báo đang bật">
              <div className="h-full" style={{ width: `${Math.min(100, (used / limit) * 100)}%`, background: full ? 'var(--gold)' : 'var(--lime)' }} />
            </div>
            <div className="f-mono text-[10.5px] c-subtle mt-1.5">Gói {TIERS[tier].name}: {limit} cảnh báo · {TIERS[tier].channels.join(', ')}</div>
          </div>
          {tier !== 'max' && <button className="btn btn-s" onClick={() => setTier(tier === 'free' ? 'pro' : 'max')}>{tier === 'free' ? 'Pro: 30 cảnh báo + Telegram' : 'Max: 200 cảnh báo + Zalo'}</button>}
        </div>

        <Panel className="col-span-12 xl:col-span-8" eyebrow="01 / CẢNH BÁO CỦA BẠN" title={`${alerts.length} điều kiện`} noPad>
          {full && tier !== 'max' && (
            <div className="px-4 md:px-5 py-2.5 bd-b flex items-center gap-2 text-[12.5px]" style={{ background: mix(T.gold, 7) }}>
              <Lock size={13} className="c-gold" /> Đã dùng hết {limit} cảnh báo của gói {TIERS[tier].name}. Tắt bớt một cảnh báo hoặc nâng cấp để bật thêm.
            </div>
          )}
          <div className="overflow-x-auto scroll-thin">
            <table className="tbl">
              <thead><tr><th>Bật</th><th>Đối tượng</th><th>Điều kiện</th><th>Kênh</th><th>Lần gần nhất</th><th className="r">Đã báo</th><th className="r"><span className="sr-only">Xoá</span></th></tr></thead>
              <tbody>
                {alerts.map((a) => (
                  <tr key={a.id} className={cx('row-h', !a.on && 'opacity-60')}>
                    <td><Switch on={a.on} disabled={!a.on && full} onChange={(v) => toggle(a, v)} label={`Bật cảnh báo ${label(a)}`} /></td>
                    <td>
                      {ALERT_KINDS[a.kind].target === 'stock' ? (
                        <button className="f-mono text-[13px] hv-lime" onClick={() => go('stock', a.t)}>{a.t}</button>
                      ) : (
                        <span className="text-[13px]">{label(a)}</span>
                      )}
                    </td>
                    <td className="text-[12.5px]">{cond(a)}</td>
                    <td>
                      <span className="inline-flex gap-1.5 c-muted">
                        {a.ch.map((c) => { const I = CH_ICON[c]; return <I key={c} size={13} aria-label={c} />; })}
                      </span>
                    </td>
                    <td className="text-[12px]">{a.fired ? <span className={a.fired.includes('hôm nay') ? 'c-lime' : 'c-muted'}>{a.fired}</span> : <span className="c-subtle">Chưa kích hoạt</span>}</td>
                    <td className="r num c-muted">{a.n}</td>
                    <td className="r"><button className="btn btn-g btn-sm !px-2" aria-label={`Xoá cảnh báo ${label(a)}`} onClick={() => setAlerts((xs) => xs.filter((x) => x.id !== a.id))}><Trash2 size={13} /></button></td>
                  </tr>
                ))}
                {!alerts.length && <tr><td colSpan={7}><EmptyState title="Chưa có cảnh báo nào" desc="Bắt đầu với một cảnh báo giá vượt pivot cho mã bạn đang theo dõi." action={<button className="btn btn-p" onClick={() => setDlg(true)}><Plus size={13} /> Tạo cảnh báo</button>} /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="col-span-12 xl:col-span-4 xl:row-span-2" eyebrow="02 / KÊNH NHẬN" title="Gửi tới đâu" noPad>
          <ul>
            {ALL_CHANNELS.map((c) => {
              const I = CH_ICON[c];
              const ok = TIERS[tier].channels.includes(c);
              const on = linked[c];
              return (
                <li key={c} className="flex items-center gap-3 px-4 md:px-5 py-3 bd-t first:border-0">
                  <span className="w-8 h-8 bd flex items-center justify-center shrink-0"><I size={14} className={on ? 'c-lime' : 'c-muted'} /></span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px]">{c}</div>
                    <div className="f-mono text-[10.5px] c-subtle truncate">
                      {!ok ? `Cần gói ${TIERS[CH_TIER[c]].name}` : on ? { Email: 'minh@horsemoon.vn', Telegram: '@minhtran · qua @HorseMoonBot', Push: 'Chrome trên MacBook', Zalo: 'Zalo OA Horsemoon', Webhook: 'https://… /hooks/horsemoon' }[c] : 'Chưa kết nối'}
                    </div>
                  </div>
                  {!ok ? (
                    <button className="btn btn-g btn-sm" onClick={() => setTier(CH_TIER[c])}><Lock size={11} /> {TIERS[CH_TIER[c]].name}</button>
                  ) : on ? (
                    c === 'Email' ? <Pill size="sm" color="var(--lime)">ĐÃ XÁC MINH</Pill> : <button className="btn btn-g btn-sm" onClick={() => setLinked((x) => ({ ...x, [c]: false }))}>Ngắt</button>
                  ) : (
                    <button className="btn btn-s btn-sm" onClick={() => setLinked((x) => ({ ...x, [c]: true }))}>Kết nối</button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="px-4 md:px-5 py-4 bd-t">
            <div className="flex items-center gap-3">
              <Switch on={quiet} onChange={setQuiet} label="Giờ yên lặng" />
              <div>
                <div className="text-[13px]">Giờ yên lặng</div>
                <div className="f-mono text-[10.5px] c-subtle">Không gửi từ 22:00 đến 07:00 · dồn vào bản tin 08:15</div>
              </div>
            </div>
          </div>
        </Panel>

        <Panel className="col-span-12 xl:col-span-8" eyebrow="03 / ĐÃ GỬI GẦN ĐÂY" title="Lịch sử cảnh báo" noPad>
          <ul>
            {ALERT_HISTORY.map((n, i) => (
              <li key={i} className="grid grid-cols-[72px_10px_1fr_auto] gap-3 items-start px-4 md:px-5 py-3 bd-t first:border-0">
                <span className="num text-[11.5px] c-subtle leading-tight">{n.t}<span className="block text-[10px]">{n.d}</span></span>
                <span aria-hidden className="w-2 h-2 mt-1.5" style={{ background: `var(--${n.tone})` }} />
                <div className="min-w-0">
                  <div className="text-[13.5px]">{n.title}</div>
                  <div className="text-[12px] c-muted">{n.body}</div>
                </div>
                <span className="f-mono text-[10px] c-subtle inline-flex items-center gap-1"><Check size={11} /> {n.ch.join(', ')}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <NewAlertDialog open={dlg} onClose={() => setDlg(false)} onSave={save} />
    </>
  );
}

/* ---- 7.8.9 Settings ---- */
const SESSIONS_DEV = [
  { id: 'd1', icon: Laptop, name: 'MacBook Pro · Chrome', where: 'Hà Nội · 113.190.x.x', when: 'Đang dùng', cur: true },
  { id: 'd2', icon: Smartphone, name: 'iPhone 15 · Ứng dụng Horsemoon', where: 'Hà Nội', when: '2 giờ trước' },
  { id: 'd3', icon: Monitor, name: 'Windows · Edge', where: 'TP. Hồ Chí Minh', when: '03/11' },
];
const INVOICES = [
  { d: '01/11/2026', what: 'Gói Pro · tháng 11', amt: '$20.00', st: 'Đã thanh toán' },
  { d: '01/10/2026', what: 'Gói Pro · tháng 10', amt: '$20.00', st: 'Đã thanh toán' },
  { d: '01/09/2026', what: 'Gói Pro · tháng 9', amt: '$20.00', st: 'Đã thanh toán' },
];
const NOTIF_EVENTS = [
  ['brief', 'Bản tin sáng 08:15'],
  ['alert', 'Cảnh báo bạn đã đặt'],
  ['agent', 'Kết quả agent'],
  ['phase', 'Ngành chuyển pha'],
  ['regime', 'Chế độ thị trường thay đổi'],
  ['journal', 'Luận điểm chạm điều kiện sai'],
];

function SettingRow({ label, desc, children }) {
  return (
    <div className="grid md:grid-cols-[260px_1fr] gap-2 md:gap-6 py-4 bd-t first:border-0">
      <div>
        <div className="text-[13.5px]">{label}</div>
        {desc && <div className="text-[12px] c-subtle mt-0.5 leading-relaxed">{desc}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function SettingsPage() {
  const { tier, setTier, theme, setTheme, fresh, setFresh } = useApp();
  const [tab, setTab] = useState('account');
  const [saved, setSaved] = useState(false);
  const [acc, setAcc] = useState({ name: 'Minh Trần', email: 'minh@horsemoon.vn', phone: '0912 345 678', style: 'swing', exp: '3-5' });
  const [matrix, setMatrix] = useState({ brief: ['Email'], alert: ['Email'], agent: ['Email'], phase: ['Email'], regime: ['Email'], journal: ['Email'] });
  const [prefs, setPrefs] = useState({ home: 'overview', density: 'comfy', lang: 'vi' });
  const [twofa, setTwofa] = useState(false);
  const [devs, setDevs] = useState(SESSIONS_DEV);
  const [del, setDel] = useState(false);
  const [delText, setDelText] = useState('');
  const flash = () => {
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };
  const allowed = TIERS[tier].channels;
  const TABS = [
    { v: 'account', l: 'Tài khoản' },
    { v: 'plan', l: 'Gói & thanh toán' },
    { v: 'notif', l: 'Thông báo' },
    { v: 'display', l: 'Hiển thị' },
    { v: 'security', l: 'Bảo mật & dữ liệu' },
  ];
  return (
    <>
      <PageTitle eyebrow="13 / SETTINGS" title="Cài đặt." desc="Tài khoản, gói dịch vụ, kênh thông báo và tùy chọn hiển thị." right={saved && <span className="f-mono text-[11px] c-lime inline-flex items-center gap-1.5" role="status"><CircleCheck size={13} /> Đã lưu</span>} />
      <Panel noPad>
        <div className="px-4 md:px-5 pt-2"><Tabs label="Mục cài đặt" tabs={TABS} value={tab} onChange={setTab} /></div>
        <div className="px-4 md:px-5 pb-5">
          {tab === 'account' && (
            <div className="view-in">
              <SettingRow label="Ảnh đại diện" desc="Hiển thị ở góc trên và trong nhật ký dùng chung.">
                <div className="flex items-center gap-3">
                  <span className="w-12 h-12 bg-acc bd flex items-center justify-center f-mono text-[15px] c-lime">MT</span>
                  <button className="btn btn-s btn-sm">Đổi ảnh</button>
                </div>
              </SettingRow>
              <SettingRow label="Thông tin cá nhân">
                <div className="grid sm:grid-cols-2 gap-3 max-w-[560px]">
                  <Field label="Họ tên"><input className="hm-input" value={acc.name} onChange={(e) => setAcc((x) => ({ ...x, name: e.target.value }))} /></Field>
                  <Field label="Số điện thoại"><input className="hm-input num" value={acc.phone} onChange={(e) => setAcc((x) => ({ ...x, phone: e.target.value }))} /></Field>
                  <Field label="Email" hint="Đã xác minh · dùng để đăng nhập và nhận cảnh báo"><input className="hm-input" value={acc.email} readOnly /></Field>
                </div>
              </SettingRow>
              <SettingRow label="Phong cách đầu tư" desc="Horsemoon dùng thông tin này để chọn khung thời gian mặc định và ngưỡng cảnh báo gợi ý.">
                <div className="space-y-3">
                  <Segmented label="Phong cách" value={acc.style} onChange={(v) => setAcc((x) => ({ ...x, style: v }))} options={[{ v: 'swing', l: 'Swing (vài tuần)' }, { v: 'position', l: 'Trung hạn (vài tháng)' }, { v: 'long', l: 'Dài hạn' }]} />
                  <div className="max-w-[260px]">
                    <Field label="Kinh nghiệm">
                      <select className="hm-input" value={acc.exp} onChange={(e) => setAcc((x) => ({ ...x, exp: e.target.value }))}>
                        <option value="0-1">Dưới 1 năm</option><option value="1-3">1–3 năm</option><option value="3-5">3–5 năm</option><option value="5+">Trên 5 năm</option>
                      </select>
                    </Field>
                  </div>
                </div>
              </SettingRow>
              <div className="pt-4 bd-t flex justify-end"><button className="btn btn-p" onClick={flash}><Save size={13} /> Lưu thay đổi</button></div>
            </div>
          )}

          {tab === 'plan' && (
            <div className="view-in">
              <div className="grid md:grid-cols-3 gap-3 pt-5">
                {PLANS.filter((p) => p.id !== 'team').map((p) => {
                  const cur = p.id === tier;
                  return (
                    <div key={p.id} className={cx('bd p-4 flex flex-col', cur && 'hm-glow')}>
                      <div className="flex items-center justify-between">
                        <span className="f-head text-[20px]">{p.name}</span>
                        {cur && <Pill size="sm" color="var(--lime)">ĐANG DÙNG</Pill>}
                      </div>
                      <div className="num text-[22px] mt-2">{p.price.m ? `$${p.price.m}` : 'Miễn phí'}<span className="text-[12px] c-subtle">{p.price.m ? ' / tháng' : ''}</span></div>
                      <ul className="mt-3 space-y-1.5 flex-1">
                        {p.feats.slice(0, 4).map((f) => <li key={f} className="text-[12.5px] c-muted flex gap-2"><Check size={13} className="c-lime shrink-0 mt-0.5" />{f}</li>)}
                      </ul>
                      <button className={cx('btn mt-4', cur ? 'btn-s' : 'btn-p')} disabled={cur} onClick={() => setTier(p.id)}>{cur ? 'Gói hiện tại' : PLANS.findIndex((x) => x.id === p.id) > PLANS.findIndex((x) => x.id === tier) ? `Nâng cấp ${p.name}` : `Chuyển về ${p.name}`}</button>
                    </div>
                  );
                })}
              </div>
              <SettingRow label="Phương thức thanh toán" desc="Thanh toán qua cổng thanh toán đối tác; Horsemoon không lưu số thẻ.">
                {tier === 'free' ? <span className="text-[13px] c-muted">Chưa có — chỉ cần khi nâng cấp.</span> : (
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-7 bd flex items-center justify-center"><CreditCard size={15} className="c-muted" /></span>
                    <span className="text-[13px]">Visa •••• 4821 · hết hạn 08/28</span>
                    <button className="btn btn-g btn-sm ml-auto">Đổi</button>
                  </div>
                )}
              </SettingRow>
              <SettingRow label="Hoá đơn">
                {tier === 'free' ? <span className="text-[13px] c-muted">Chưa có hoá đơn.</span> : (
                  <table className="tbl">
                    <thead><tr><th>Ngày</th><th>Nội dung</th><th className="r">Số tiền</th><th>Trạng thái</th><th className="r" /></tr></thead>
                    <tbody>
                      {INVOICES.map((iv) => (
                        <tr key={iv.d}><td className="num">{iv.d}</td><td>{iv.what.replace('Pro', TIERS[tier].name)}</td><td className="r num">{tier === 'max' ? '$100.00' : iv.amt}</td><td><span className="c-lime text-[12px]">{iv.st}</span></td><td className="r"><button className="btn btn-g btn-sm !px-2" aria-label={`Tải hoá đơn ${iv.d}`}><Download size={13} /></button></td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </SettingRow>
            </div>
          )}

          {tab === 'notif' && (
            <div className="view-in pt-4">
              <div className="overflow-x-auto scroll-thin">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Sự kiện</th>
                      {ALL_CHANNELS.map((c) => <th key={c} className="!text-center">{c}{!allowed.includes(c) && <Lock size={9} className="inline ml-1" aria-label="Bị khoá" />}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {NOTIF_EVENTS.map(([k, l]) => (
                      <tr key={k}>
                        <td className="text-[13px]">{l}</td>
                        {ALL_CHANNELS.map((c) => {
                          const ok = allowed.includes(c);
                          const on = matrix[k].includes(c);
                          return (
                            <td key={c} className="!text-center">
                              <input type="checkbox" disabled={!ok} checked={on && ok} aria-label={`${l} qua ${c}`} onChange={() => setMatrix((m) => ({ ...m, [k]: on ? m[k].filter((x) => x !== c) : [...m[k], c] }))} />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {tier !== 'max' && <p className="text-[12px] c-muted mt-3">Kênh có khoá cần gói cao hơn. <button className="c-lime hover:underline" onClick={() => setTab('plan')}>Xem các gói</button></p>}
              <div className="pt-4 mt-4 bd-t flex justify-end"><button className="btn btn-p" onClick={flash}><Save size={13} /> Lưu thay đổi</button></div>
            </div>
          )}

          {tab === 'display' && (
            <div className="view-in">
              <SettingRow label="Giao diện"><Segmented label="Giao diện" value={theme} onChange={setTheme} options={[{ v: 'dark', l: 'Tối' }, { v: 'light', l: 'Sáng' }]} /></SettingRow>
              <SettingRow label="Màu tăng / giảm" desc="Theo quy ước bảng giá Việt Nam.">
                <div className="flex items-center gap-4 text-[13px]"><span className="c-lime inline-flex items-center gap-1.5"><TrendingUp size={13} /> Tăng</span><span className="c-coral inline-flex items-center gap-1.5"><TrendingDown size={13} /> Giảm</span><span className="c-gold">Tham chiếu</span><span className="c-mint">Trần</span><span className="c-sky">Sàn</span></div>
              </SettingRow>
              <SettingRow label="Trang mở đầu" desc="Trang hiển thị sau khi đăng nhập.">
                <div className="max-w-[260px]">
                  <select className="hm-input" value={prefs.home} onChange={(e) => setPrefs((x) => ({ ...x, home: e.target.value }))} aria-label="Trang mở đầu">
                    {NAV_ITEMS.map((it) => <option key={it.id} value={it.id}>{it.parent ? it.parent + ' · ' : ''}{it.label}</option>)}
                  </select>
                </div>
              </SettingRow>
              <SettingRow label="Mật độ bảng"><Segmented label="Mật độ" value={prefs.density} onChange={(v) => setPrefs((x) => ({ ...x, density: v }))} options={[{ v: 'comfy', l: 'Thoáng' }, { v: 'compact', l: 'Gọn' }]} /></SettingRow>
              <SettingRow label="Ngôn ngữ"><Segmented label="Ngôn ngữ" value={prefs.lang} onChange={(v) => setPrefs((x) => ({ ...x, lang: v }))} options={[{ v: 'vi', l: 'Tiếng Việt' }, { v: 'en', l: 'English', locked: true, lockNote: 'Sắp có' }]} /></SettingRow>
              <SettingRow label="Trạng thái dữ liệu (demo)" desc="Dùng để xem trước các trạng thái nguồn giá trong prototype.">
                <Segmented size="sm" label="Trạng thái dữ liệu" value={fresh} onChange={setFresh} options={[{ v: 'realtime', l: 'Realtime' }, { v: 'delayed', l: 'Trễ' }, { v: 'closed', l: 'Đóng cửa' }, { v: 'down', l: 'Bảo trì' }]} />
              </SettingRow>
            </div>
          )}

          {tab === 'security' && (
            <div className="view-in">
              <SettingRow label="Xác thực hai lớp" desc="Yêu cầu mã từ ứng dụng xác thực khi đăng nhập trên thiết bị mới.">
                <div className="flex items-center gap-3"><Switch on={twofa} onChange={setTwofa} label="Xác thực hai lớp" /><span className={cx('text-[13px]', twofa ? 'c-lime' : 'c-muted')}>{twofa ? 'Đang bật' : 'Đang tắt'}</span></div>
              </SettingRow>
              <SettingRow label="Mật khẩu"><button className="btn btn-s btn-sm"><KeyRound size={12} /> Đổi mật khẩu</button></SettingRow>
              <SettingRow label="Phiên đăng nhập" desc="Đăng xuất thiết bị bạn không nhận ra.">
                <ul className="bd">
                  {devs.map((d) => {
                    const I = d.icon;
                    return (
                      <li key={d.id} className="flex items-center gap-3 px-3 py-2.5 bd-t first:border-0">
                        <I size={15} className="c-muted shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px]">{d.name}</div>
                          <div className="f-mono text-[10.5px] c-subtle">{d.where} · {d.when}</div>
                        </div>
                        {d.cur ? <Pill size="sm" color="var(--lime)">THIẾT BỊ NÀY</Pill> : <button className="btn btn-g btn-sm" onClick={() => setDevs((x) => x.filter((y) => y.id !== d.id))}><LogOut size={12} /> Đăng xuất</button>}
                      </li>
                    );
                  })}
                </ul>
              </SettingRow>
              <SettingRow label="Xuất dữ liệu" desc="Watchlist, nhật ký luận điểm, danh mục và cảnh báo — định dạng CSV.">
                <button className="btn btn-s btn-sm"><Download size={12} /> Tạo bản xuất</button>
              </SettingRow>
              <SettingRow label="Xoá tài khoản" desc="Xoá vĩnh viễn tài khoản và toàn bộ dữ liệu. Không thể hoàn tác.">
                <button className="btn btn-sm bd" style={{ color: 'var(--coral)', borderColor: mix(T.coral, 45) }} onClick={() => { setDel(true); setDelText(''); }}><Trash2 size={12} /> Xoá tài khoản</button>
              </SettingRow>
            </div>
          )}
        </div>
      </Panel>
      <Dialog
        open={del}
        onClose={() => setDel(false)}
        eyebrow="XOÁ TÀI KHOẢN"
        title="Bạn chắc chắn chứ?"
        footer={<><button className="btn btn-g" onClick={() => setDel(false)}>Huỷ</button><button className="btn bd" disabled={delText !== 'XOÁ'} style={{ color: 'var(--coral)', borderColor: mix(T.coral, 45) }} onClick={() => setDel(false)}>Xoá vĩnh viễn</button></>}
      >
        <p className="text-[13.5px] c-muted">Toàn bộ watchlist, nhật ký, danh mục, cảnh báo và agent sẽ bị xoá vĩnh viễn. Gõ <span className="f-mono c-fg">XOÁ</span> để xác nhận.</p>
        <input className="hm-input mt-3" value={delText} onChange={(e) => setDelText(e.target.value)} aria-label="Gõ XOÁ để xác nhận" />
      </Dialog>
    </>
  );
}

/* ---- 7.6 FALLBACK for unknown routes ---- */
function Placeholder() {
  const { go } = useApp();
  return (
    <>
      <PageTitle eyebrow="404" title="Không tìm thấy trang." />
      <Panel>
        <EmptyState title="Đường dẫn này không tồn tại" desc="Có thể trang đã được đổi tên. Quay lại Tổng quan hoặc dùng ⌘K để tìm." action={<button className="btn btn-s" onClick={() => go('overview')}>Về Tổng quan <ArrowRight size={13} /></button>} />
      </Panel>
    </>
  );
}

/* ---- 7.7 DESIGN SYSTEM (hidden; opened from the avatar menu) ---- */
function DSBlock({ n, title, children, desc }) {
  return (
    <section className="py-8 bd-t first:border-0">
      <div className="grid lg:grid-cols-[240px_1fr] gap-6">
        <div>
          <div className="eyebrow">{n}</div>
          <h2 className="f-head text-[24px] mt-2 tracking-[-0.05em]">{title}</h2>
          {desc && <p className="text-[12.5px] c-muted mt-2 leading-relaxed">{desc}</p>}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  );
}
function DesignSystem() {
  const { theme, setTheme } = useApp();
  const [demoV, setDemoV] = useState(34.85);
  const [seg, setSeg] = useState('6M');
  const swatches = [
    ['background / ink', T.background, 'Nền ứng dụng, chữ trên nút lime'],
    ['sidebar', T.sidebar, 'Sidebar, topbar'],
    ['panel', T.panel, 'Nền khối'],
    ['panel-2 / muted', T.panel2, 'Ô phụ, track thanh'],
    ['accent', T.accent, 'Hover, mục đang chọn'],
    ['popover', T.popover, 'Menu, dialog'],
    ['foreground', T.foreground, 'Chữ chính'],
    ['muted-foreground', T.muted, 'Chữ phụ · 7.4:1 trên panel'],
    ['subtle', T.subtle, 'Nhãn, trục · 5.3:1 trên panel'],
  ];
  const semantic = [
    ['lime', T.lime, 'Primary · giá tăng · tích cực'],
    ['lime-soft', T.limeSoft, 'Eyebrow'],
    ['coral', T.coral, 'Giá giảm · tiêu cực · huỷ'],
    ['gold', T.gold, 'Cảnh báo · chờ · tham chiếu'],
    ['mint', T.mint, 'Chờ điểm mua · R:R'],
    ['sky', T.sky, 'Trung tính · thông tin · MA50'],
  ];
  return (
    <>
      <PageTitle eyebrow="00 / DESIGN SYSTEM · v1.0" title="Terminal biên tập, không phải sòng bài." desc="Nguồn sự thật cho Horsemoon: token màu, kiểu chữ và thành phần. Mọi góc vuông, đường kẻ 1px, số luôn mono và căn phải. Một khối panel-glow duy nhất cho mỗi trang." />
      <div className="hm-panel px-5 md:px-8">
        <DSBlock n="00 / HAI CHẾ ĐỘ" title="Tối và Sáng" desc="Cùng một thương hiệu, hai bề mặt. Chế độ sáng giữ lime tươi cho nút và huy hiệu, nhưng đổi lime, coral, gold, mint, sky sang tông đậm để chữ và biểu đồ đạt WCAG AA (≥ 4.5:1) trên nền trắng. Logo và khối CTA coral giữ nguyên màu thương hiệu ở cả hai chế độ.">
          <div className="flex items-center gap-3 mb-4">
            <span className="f-mono text-[10px] c-subtle">ĐANG XEM</span>
            <Segmented size="sm" label="Giao diện" value={theme} onChange={setTheme} options={[{ v: 'dark', l: 'Tối' }, { v: 'light', l: 'Sáng' }]} />
          </div>
          <div className="overflow-x-auto scroll-thin bd">
            <table className="tbl">
              <thead>
                <tr><th>Token</th><th>Tối (Dark)</th><th>Sáng (Light)</th><th>Vai trò</th></tr>
              </thead>
              <tbody>
                {[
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
                ].map(([tok, k, role]) => (
                  <tr key={tok}>
                    <td className="f-mono text-[12px]">{tok}</td>
                    {[T_DARK, T_LIGHT].map((pal, i) => (
                      <td key={i}>
                        <span className="inline-flex items-center gap-2">
                          <span className="w-5 h-5 inline-block" style={{ background: pal[k], border: '1px solid rgba(128,128,128,.35)' }} />
                          <span className="num text-[11.5px]">{pal[k]}</span>
                        </span>
                      </td>
                    ))}
                    <td className="c-muted text-[12px]">{role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid sm:grid-cols-2 gap-3 mt-4">
            {[['dark', T_DARK, 'Tối'], ['light', T_LIGHT, 'Sáng']].map(([k, pal, name]) => (
              <div key={k} className="p-4" style={{ background: pal.panel, border: `1px solid ${pal.line}`, color: pal.foreground }}>
                <div className="f-mono text-[10px] tracking-[0.17em]" style={{ color: pal.limeSoft }}>{name.toUpperCase()} / XEM TRƯỚC</div>
                <div className="f-head text-[22px] mt-2">Uptrend xác nhận</div>
                <div className="flex items-center gap-3 mt-3 num text-[13px]">
                  <span>34.85</span>
                  <span style={{ color: pal.lime }}>+4.18%</span>
                  <span style={{ color: pal.coral }}>−0.21%</span>
                  <span style={{ color: pal.gold }}>±0.00%</span>
                </div>
                <div className="flex gap-2 mt-3">
                  <span className="btn btn-sm" style={{ background: pal.limeFill, color: BRAND.ink }}>Nâng cấp Pro</span>
                  <span className="btn btn-sm" style={{ border: `1px solid ${pal.line}`, color: pal.foreground }}>Đặt cảnh báo</span>
                </div>
                <p className="text-[12px] mt-3" style={{ color: pal.muted }}>Không phải khuyến nghị đầu tư.</p>
              </div>
            ))}
          </div>
        </DSBlock>
        <DSBlock n="01 / MÀU NỀN & CHỮ" title="Bề mặt" desc="Xanh mực rất tối, độ sáng tăng dần theo cấp bề mặt. Đường kẻ là trắng-xanh 12% — không dùng bóng đổ.">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {swatches.map(([k, v, d]) => (
              <div key={k} className="bd">
                <div className="h-16" style={{ background: v, borderBottom: '1px solid var(--line)' }} />
                <div className="p-2.5">
                  <div className="f-mono text-[11px]">--{k.split(' ')[0]}</div>
                  <div className="num text-[10.5px] c-subtle">{v}</div>
                  <div className="text-[11px] c-muted mt-1">{d}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 mt-2">
            <div className="bd p-2.5"><div className="h-6" style={{ borderTop: `1px solid ${T.line}`, borderBottom: `1px solid ${T.line}` }} /><div className="f-mono text-[11px] mt-2">--line / --border</div><div className="num text-[10.5px] c-subtle">#ebf4e71f · 1px hairline</div></div>
            <div className="bd p-2.5"><div className="h-6" style={{ border: `1px solid ${T.input}` }} /><div className="f-mono text-[11px] mt-2">--input</div><div className="num text-[10.5px] c-subtle">#ebf4e72e</div></div>
          </div>
        </DSBlock>
        <DSBlock n="02 / MÀU NGỮ NGHĨA" title="Tín hiệu" desc="Lime = tăng, coral = giảm, gold = tham chiếu/chờ. Màu luôn đi kèm dấu +/− hoặc nhãn chữ.">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {semantic.map(([k, v, d]) => (
              <div key={k} className="bd flex">
                <div className="w-14 shrink-0" style={{ background: v }} />
                <div className="p-2.5 min-w-0">
                  <div className="f-mono text-[11px]">--{k}</div>
                  <div className="num text-[10.5px] c-subtle">{v}</div>
                  <div className="text-[11px] c-muted mt-0.5">{d}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-1 mt-4">
            <span className="f-mono text-[10px] c-subtle mr-2">CHART</span>
            {[T.lime, T.mint, T.coral, T.gold, T.sky].map((c, i) => <span key={c} className="h-6 flex-1 max-w-[80px] f-mono text-[10px] flex items-center justify-center" style={{ background: c, color: T.background }}>{i + 1}</span>)}
          </div>
          <div className="flex flex-wrap gap-4 mt-4 text-[13px]">
            <Pct v={4.18} /> <Pct v={-0.21} /> <Pct v={0} /> <span className="num">1.250.000.000 ₫</span> <span className="num">742 tỷ</span> <span className="num">34.85</span>
          </div>
        </DSBlock>
        <DSBlock n="03 / KIỂU CHỮ" title="Ba họ chữ, ba nhiệm vụ" desc="Space Grotesk cho tiêu đề (500, tracking âm mạnh). Be Vietnam Pro cho nội dung — đủ dấu tiếng Việt. IBM Plex Mono cho số, mã, nhãn.">
          <div className="space-y-5">
            {[
              ['Display · 56/0.98 · −0.068em', <div className="f-head text-[44px] md:text-[56px] leading-[0.98] tracking-[-0.068em]">Thấy con sóng trước đám đông.</div>],
              ['H1 · 34 · −0.06em', <div className="f-head text-[34px] tracking-[-0.06em] leading-tight">Uptrend xác nhận</div>],
              ['H2 · 20 · −0.04em', <div className="f-head text-[20px] tracking-[-0.04em]">Kết luận của trưởng phân tích</div>],
              ['Body · 14/1.5 · Be Vietnam Pro', <p className="text-[14px] max-w-[60ch]">Độ rộng thị trường cải thiện: 62% cổ phiếu nằm trên MA50, dòng tiền lan tỏa chứ không dồn vào vài mã trụ.</p>],
              ['Small · 12.5 · muted', <p className="text-[12.5px] c-muted">Không phải khuyến nghị đầu tư. Dữ liệu trễ 15 phút với gói Free.</p>],
              ['Eyebrow · Mono 10 · 0.17em · lime-soft', <div className="eyebrow">01 / SECTOR ROTATION</div>],
              ['Numbers · Mono · tabular · right', <div className="num text-[22px] text-right max-w-[220px] leading-tight">34.85<br />128.40<br />1,284.36</div>],
            ].map(([k, el]) => (
              <div key={k} className="grid md:grid-cols-[200px_1fr] gap-2 items-baseline">
                <span className="f-mono text-[10px] c-subtle">{k}</span>
                {el}
              </div>
            ))}
          </div>
        </DSBlock>
        <DSBlock n="04 / NÚT" title="Hành động" desc="Primary lime chỉ dùng cho hành động chính của khối. Secondary: viền hairline, hover nền lime/10 chữ lime. Focus: viền lime 2px.">
          <div className="flex flex-wrap gap-2 items-center">
            <button className="btn btn-p">Nâng cấp Pro</button>
            <button className="btn btn-p"><Plus size={13} /> Ghi giao dịch</button>
            <button className="btn btn-s">Đặt cảnh báo</button>
            <button className="btn btn-s"><Star size={13} /> Watchlist</button>
            <button className="btn btn-g">Hủy</button>
            <button className="btn btn-p" disabled>Đang lưu…</button>
            <button className="btn btn-s" disabled><Lock size={12} /> Gói Pro</button>
            <button className="btn btn-s btn-sm">Nhỏ · 28px</button>
          </div>
          <div className="mt-4"><Segmented label="Demo" value={seg} onChange={setSeg} options={['3M', '6M', '1Y', { v: '5Y', l: '5Y', locked: true, lockNote: 'Gói Max' }]} /></div>
        </DSBlock>
        <DSBlock n="05 / Ô NHẬP" title="Nhập liệu" desc="Nền ink, viền --input, focus viền lime. Nhãn mono 10px viết hoa.">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 max-w-[900px]">
            <Field label="Mã cổ phiếu"><input className="hm-input" placeholder="SSI" /></Field>
            <Field label="Ngành"><select className="hm-input"><option>Chứng khoán</option><option>Thép & Vật liệu</option></select></Field>
            <Field label="Ngưỡng giá" hint="Đơn vị nghìn ₫"><input className="hm-input num text-right" defaultValue="33.20" /></Field>
            <Field label="Early tối thiểu · 60"><div className="h-[34px] flex items-center"><input type="range" defaultValue={60} /></div></Field>
          </div>
          <label className="flex items-center gap-2 mt-3 text-[13px] c-muted"><input type="checkbox" defaultChecked /> Nhận cảnh báo qua Email</label>
        </DSBlock>
        <DSBlock n="06 / PILL & NHÃN" title="Trạng thái" desc="Mono 10–11px, viền hairline cùng màu, nền 8%. Luôn có chữ — không bao giờ chỉ là chấm màu.">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">{Object.keys(VERDICTS).map((v) => <VerdictPill key={v} v={v} />)}</div>
            <div className="flex flex-wrap gap-1.5">{Object.keys(PHASES).map((p) => <PhasePill key={p} p={p} />)}</div>
            <div className="flex flex-wrap gap-1.5">{STAGES.map((s) => <StagePill key={s} s={s} size="sm" />)}</div>
            <div className="flex flex-wrap gap-1.5">{Object.entries(REGIMES).map(([k, c]) => <Pill key={k} color={c} solid>{k}</Pill>)}</div>
            <div className="flex flex-wrap gap-1.5">{Object.values(SENT).map((s) => <Pill key={s.label} size="sm" color={s.color}>{s.sign} {s.label}</Pill>)}<Pill size="sm" color="var(--sky)">VN30</Pill><Pill size="sm">HOSE</Pill></div>
          </div>
        </DSBlock>
        <DSBlock n="07 / PANEL" title="Khối nội dung" desc="Panel thường cho mọi khối; panel-glow (viền lime/25 + quầng rất nhẹ) chỉ một lần mỗi trang cho khối quan trọng nhất.">
          <div className="grid md:grid-cols-2 gap-3">
            <Panel eyebrow="03 / PANEL" title="Khối tiêu chuẩn" right={<Freshness state="realtime" small />}><p className="text-[13px] c-muted">Nền --panel, viền 1px --line, padding 16–20px, eyebrow + tiêu đề.</p></Panel>
            <Panel glow eyebrow="01 / PANEL-GLOW" title="Khối quan trọng nhất trang"><p className="text-[13px] c-muted">Ví dụ: Chế độ thị trường, RRG, Kết luận của trưởng phân tích.</p></Panel>
          </div>
        </DSBlock>
        <DSBlock n="08 / SCOREBAR & HEATSTRIP" title="Điểm 0–100" desc="10 ô vuông: lime ≥ 70, gold 45–69, coral < 45. Luôn hiện số bên cạnh.">
          <div className="flex flex-wrap gap-8 items-center">
            <ScoreBar value={92} size="lg" /> <ScoreBar value={58} /> <ScoreBar value={31} size="sm" />
            <HeatStrip scores={[92, 74, 88, 90, 81, 68]} />
            <HeatStrip scores={[38, 52, 41, 30, 47, 60]} />
          </div>
        </DSBlock>
        <DSBlock n="09 / LOCKED" title="Nội dung theo gói" desc="Làm mờ nội dung giả (••.••) — không bao giờ render số thật. Overlay nhẹ, eyebrow gói, một câu lợi ích cụ thể, một nút. Không tự bật popup.">
          <div className="grid md:grid-cols-[1.4fr_1fr] gap-3">
            <Locked benefit="Gói Pro hiện vùng mua, dừng lỗ, 2 mục tiêu và tỷ trọng gợi ý cho từng mã." />
            <div className="bd p-4 space-y-3">
              <div className="f-mono text-[10px] c-subtle">INLINE</div>
              <div className="flex justify-between items-center text-[13px]"><span className="c-muted">Vùng mua</span><Locked variant="inline" /></div>
              <div className="flex justify-between items-center text-[13px]"><span className="c-muted">Dừng lỗ</span><Locked variant="inline" /></div>
              <div className="f-mono text-[10px] c-subtle pt-2">SO SÁNH GÓI</div>
              <table className="tbl"><tbody>
                {[['Giá', 'quote'], ['Radar', 'radar'], ['Cảnh báo', 'alerts']].map(([k, f]) => (
                  <tr key={k}><td className="c-muted !py-2 text-[12px]">{k}</td>{['free', 'pro', 'max'].map((t) => <td key={t} className="!py-2 f-mono text-[10.5px]">{String(TIERS[t][f])}</td>)}</tr>
                ))}
              </tbody></table>
            </div>
          </div>
        </DSBlock>
        <DSBlock n="10 / ĐỘ TƯƠI DỮ LIỆU" title="Freshness & phiên" desc="Một badge ở topbar và trên từng khối. Phiên: 09:00–11:30, 13:00–14:30, ATC 14:30–14:45.">
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            {Object.keys(FRESH).map((f) => <Freshness key={f} state={f} />)}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-3 mt-4">
            {Object.keys(SESSIONS).map((s) => <SessionState key={s} state={s} />)}
          </div>
          <div className="flex items-center gap-3 mt-5">
            <span className="f-mono text-[10px] c-subtle">FLASH 400ms</span>
            <Flash value={demoV} className="num text-[22px] px-1">{fmtP(demoV)}</Flash>
            <button className="btn btn-s btn-sm" onClick={() => setDemoV((v) => +(v + 0.05).toFixed(2))}>+0.05</button>
            <button className="btn btn-s btn-sm" onClick={() => setDemoV((v) => +(v - 0.05).toFixed(2))}>{MINUS}0.05</button>
          </div>
        </DSBlock>
        <DSBlock n="11 / TRẠNG THÁI" title="Loading · Empty · Error" desc="Trang không bao giờ vỡ: một khối thiếu dữ liệu chỉ hiện skeleton và lời nhắn thử lại.">
          <div className="grid md:grid-cols-3 gap-3">
            <div className="bd p-4"><div className="f-mono text-[10px] c-subtle mb-3">LOADING</div><SkeletonBlock lines={5} /></div>
            <div className="bd"><div className="f-mono text-[10px] c-subtle p-4 pb-0">EMPTY</div><EmptyState title="Chưa có mã nào" desc="Thêm 3–5 mã dẫn dắt từ ngành Sóng mạnh." action={<button className="btn btn-s btn-sm">Mở Sóng ngành</button>} /></div>
            <div className="bd p-4"><div className="f-mono text-[10px] c-subtle mb-3">ERROR</div><ErrorState onRetry={() => {}} lines={4} /></div>
          </div>
        </DSBlock>
        <DSBlock n="12 / LƯỚI & KHOẢNG CÁCH" title="Mật độ terminal, có chỗ thở" desc="Lưới 12 cột, gap 12px, padding khối 16–24px. Breakpoint: 390 · 768 · 1024 · 1440.">
          <div className="grid grid-cols-12 gap-3">
            {Array.from({ length: 12 }).map((_, i) => <div key={i} className="h-10 flex items-center justify-center num text-[10px] c-subtle" style={{ background: mix(T.lime, 7), border: `1px dashed ${mix(T.lime, 25)}` }}>{i + 1}</div>)}
          </div>
          <div className="flex flex-wrap gap-2 mt-3 f-mono text-[10.5px] c-muted">
            {[4, 8, 12, 16, 20, 24, 32].map((v) => <span key={v} className="inline-flex items-center gap-1.5"><span className="bg-lime" style={{ width: v, height: 8 }} />{v}</span>)}
          </div>
        </DSBlock>
      </div>
    </>
  );
}

/* ==========================================================================
   8. LANDING PAGE (public) — Nav, Hero, MotionFilm, Chain, Features,
      Personas, Pricing, FAQ, CTA, Footer
   ========================================================================== */

/* ---- 8.1 Landing data ---- */
const LANDING_LINKS = [
  ['phim', 'Phim 30 giây'],
  ['phuong-phap', 'Phương pháp'],
  ['tinh-nang', 'Tính năng'],
  ['bang-gia', 'Bảng giá'],
  ['hoi-dap', 'Hỏi đáp'],
];
const PLANS = [
  {
    id: 'free',
    name: 'Free',
    price: { m: 0, y: 0 },
    desc: 'Cho người mới muốn có phương pháp, xem thị trường sau giờ làm.',
    cta: 'Bắt đầu miễn phí',
    feats: ['Giá trễ 15 phút', 'Bàn phân tích đầy đủ cho rổ VN30', 'Radar top 10 · cập nhật cuối ngày', 'Bản đồ sóng ngành (không đuôi)', '3 cảnh báo qua Email'],
  },
  {
    id: 'pro',
    name: 'Pro',
    price: { m: 20, y: 16 },
    desc: 'Cho swing trader theo dõi 30–100 mã mỗi tuần.',
    cta: 'Dùng thử Pro',
    popular: true,
    feats: ['Giá realtime', `Toàn bộ ${fmtInt(TOTAL_TICKERS)} mã trên Bàn phân tích`, 'Radar mua sớm mỗi 15 phút', 'Kế hoạch giao dịch: vùng mua, dừng lỗ, 2 mục tiêu', 'RRG với đuôi 4 tuần', '30 cảnh báo · Telegram & Push'],
  },
  {
    id: 'max',
    name: 'Max',
    price: { m: 100, y: 80 },
    desc: 'Cho nhà đầu tư bán chuyên cần tốc độ và kiểm chứng chiến lược.',
    cta: 'Nâng cấp Max',
    feats: ['Mọi thứ trong Pro', 'Radar mỗi 60 giây', 'RRG với đuôi 12 tuần', 'Backtest chiến lược', 'Dữ liệu intraday 1 phút', '200 cảnh báo · Zalo & Webhook'],
  },
  {
    id: 'team',
    name: 'Team',
    price: null,
    desc: 'Cho câu lạc bộ đầu tư, đội môi giới và quỹ nhỏ cần làm việc chung.',
    cta: 'Liên hệ tư vấn',
    feats: ['Watchlist & nhật ký luận điểm dùng chung', 'Tùy chỉnh trọng số sáu nhà phân tích', 'Kết nối nguồn dữ liệu riêng', 'Hỗ trợ ưu tiên trong giờ giao dịch'],
  },
];
const COMPARE = [
  ['Giá cổ phiếu', 'Trễ 15 phút', 'Realtime', 'Realtime'],
  ['Bàn phân tích chi tiết', 'Rổ VN30', `${fmtInt(TOTAL_TICKERS)} mã`, `${fmtInt(TOTAL_TICKERS)} mã`],
  ['Radar mua sớm', 'Top 10 · cuối ngày', 'Mỗi 15 phút', 'Mỗi 60 giây'],
  ['Kế hoạch giao dịch', false, true, true],
  ['Luận cứ chi tiết của 6 nhà phân tích', false, true, true],
  ['Đuôi RRG', false, '4 tuần', '12 tuần'],
  ['Backtest', false, false, true],
  ['Dữ liệu intraday', false, '5 phút', '1 phút'],
  ['Cảnh báo', '3', '30', '200'],
  ['Kênh cảnh báo', 'Email', '+ Telegram, Push', '+ Zalo, Webhook'],
];
const FAQS = [
  ['Horsemoon có đặt lệnh hay giữ tiền của tôi không?', 'Không. Horsemoon là công cụ phân tích: không kết nối tài khoản chứng khoán, không đặt lệnh, không giữ tiền. Bạn tự quyết định và tự đặt lệnh ở công ty chứng khoán của mình.'],
  ['Điểm hội tụ và kết luận được tính như thế nào?', 'Sáu nhà phân tích — Kỹ thuật, Cơ bản & Định giá, Dòng tiền, Vĩ mô & Ngành, Tin tức, Rủi ro — chấm điểm độc lập từ 0 đến 100. Trưởng phân tích cân trọng số, đo mức đồng thuận và chỉ ra bất đồng trước khi đưa ra một trong năm kết luận.'],
  ['Gói Free có giới hạn gì?', 'Giá trễ 15 phút, Bàn phân tích chi tiết cho 30 mã VN30, Radar top 10 cập nhật cuối ngày và 3 cảnh báo qua Email. Kế hoạch giao dịch và luận cứ chi tiết cần gói Pro.'],
  ['Dữ liệu lấy từ đâu và cập nhật bao lâu một lần?', 'Giá và khối lượng từ sàn HOSE, HNX, UPCOM; báo cáo tài chính từ công bố thông tin chính thức. Mỗi khối luôn hiện nhãn độ tươi — Realtime, Trễ, Dữ liệu đóng cửa — để bạn biết mình đang nhìn số liệu lúc nào.'],
  ['Tôi có thể huỷ gói bất cứ lúc nào không?', 'Có. Huỷ trong phần Cài đặt, gói vẫn dùng được đến hết kỳ đã thanh toán và tự chuyển về Free — watchlist, nhật ký và cảnh báo của bạn được giữ nguyên.'],
];
const PERSONAS = [
  { tag: 'NGƯỜI MỚI', time: '15 phút sau giờ làm', title: 'Muốn có phương pháp, không muốn đoán.', text: 'Mở Tổng quan, đọc chế độ thị trường và Market Brief, rồi xem 5 cơ hội có kế hoạch. Không cần nhìn bảng giá cả ngày.', icon: Clock },
  { tag: 'SWING TRADER', time: '30–100 mã', title: 'Theo dõi nhiều mã mà không rối.', text: 'Bàn phân tích lọc theo giai đoạn và điểm Early; cảnh báo báo khi mã vượt pivot hoặc ngành đổi pha.', icon: Target },
  { tag: 'BÁN CHUYÊN', time: 'Tốc độ & kiểm chứng', title: 'Cần dữ liệu nhanh và có thể kiểm tra lại.', text: 'Radar mỗi 60 giây, RRG 12 tuần, backtest chiến lược và Webhook để nối vào quy trình riêng.', icon: Zap },
];
const CHAIN = [
  { n: '01', k: 'Sóng ngành', t: 'Biết dòng tiền đang đi đâu', d: 'RRG cho thấy ngành nào vừa vào Khởi sóng hay đang Sóng mạnh — và ngành nào nên tránh.', page: 'sectors' },
  { n: '02', k: 'Cổ phiếu dẫn dắt', t: 'Chọn mã mạnh nhất trong ngành mạnh', d: 'Sáu nhà phân tích chấm điểm, trưởng phân tích đưa ra một kết luận kèm lý do.', page: 'desk' },
  { n: '03', k: 'Điểm mua', t: 'Mua ở chỗ rủi ro thấp nhất', d: 'Pivot, khối lượng xác nhận và vùng mua cụ thể — không đuổi giá.', page: 'stock' },
  { n: '04', k: 'Kỷ luật', t: 'Biết trước khi nào mình sai', d: 'Dừng lỗ, mục tiêu, R:R và tỷ trọng gợi ý theo chế độ thị trường.', page: 'stock' },
];

/* ---- 8.2 Small helpers ---- */
const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
const seg = (p, a, b) => clamp((p - a) / (b - a), 0, 1);
const scrollToId = (id) => document.getElementById(id)?.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'start' });

function Reveal({ children, className = '', delay = 0 }) {
  const ref = useRef(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setOn(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={cx('reveal', on && 'in', className)} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

function SectionHead({ eyebrow, title, desc, center }) {
  return (
    <Reveal className={cx('max-w-[760px]', center && 'mx-auto text-center')}>
      <div className="eyebrow">{eyebrow}</div>
      <h2 className="f-head mt-4 text-[34px] sm:text-[46px] xl:text-[56px] leading-[1.0] tracking-[-0.07em]">{title}</h2>
      {desc && <p className={cx('mt-4 c-muted text-[15px] leading-relaxed max-w-[58ch]', center && 'mx-auto')}>{desc}</p>}
    </Reveal>
  );
}

/* ---- 8.3 Motion film: 5 scenes × 6s, rendered as a pure function of time (scrubbable) ---- */
const SCENE_LEN = 6;
const FILM = [
  { id: 'noise', label: 'Thị trường', cap: ['1.612 mã. Hàng nghìn tín hiệu mỗi phút.', 'Phần lớn là tiếng ồn — Horsemoon giúp bạn nghe đúng nhịp.'] },
  { id: 'rrg', label: 'Sóng ngành', cap: ['Bước 1 · Mỗi ngành xoay vòng qua bốn pha, theo chiều kim đồng hồ.', 'Chứng khoán vừa vào Sóng mạnh — dòng tiền đang đến đây.'] },
  { id: 'desk', label: 'Bàn phân tích', cap: ['Bước 2 · Sáu nhà phân tích độc lập chấm điểm từng mã.', 'Trưởng phân tích hợp nhất: SSI — Mua sớm, điểm hội tụ 90.'] },
  { id: 'chart', label: 'Điểm mua', cap: ['Bước 3 · Chờ giá vượt pivot 33.20 với khối lượng xác nhận.', 'Breakout với khối lượng 1.81× — vùng mua 33.20–34.85.'] },
  { id: 'plan', label: 'Kỷ luật', cap: ['Bước 4 · Biết trước khi nào mình sai: dừng lỗ 32.20, R:R 1:2.49.', 'Sóng ngành → Cổ phiếu dẫn dắt → Điểm mua → Kỷ luật.'] },
];
const FILM_LEN = FILM.length * SCENE_LEN;
const FW = 1280;
const FH = 720;

function FilmTitle({ step, title, sub, p }) {
  const a = ease(seg(p, 0.02, 0.18));
  return (
    <g opacity={a} transform={`translate(0 ${(1 - a) * 10})`}>
      <text x="72" y="96" className="f-mono" fontSize="13" letterSpacing="3" fill={T.limeSoft}>{step}</text>
      <text x="72" y="146" fontFamily="Space Grotesk" fontWeight="500" fontSize="46" letterSpacing="-2.6" fill={T.foreground}>{title}</text>
      {sub && <text x="72" y="180" fontSize="17" fill={T.muted}>{sub}</text>}
    </g>
  );
}

function SceneNoise({ p, t }) {
  const tick = Math.floor(t * 7);
  const keep = [0, 5, 6, 8];
  const calm = ease(seg(p, 0.5, 0.78));
  const cells = [];
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 8; c++) {
      const i = r * 8 + c;
      const s = STOCKS[i];
      const h = hash(s.t + (p < 0.5 ? tick : 0));
      const isKeep = keep.includes(i);
      const v = isKeep && calm > 0.5 ? s.chg : ((h % 900) / 100 - 4.2);
      const col = isKeep && calm > 0.5 ? T.lime : v > 0 ? T.lime : v < -0.3 ? T.coral : T.gold;
      const flick = p < 0.5 ? 0.35 + (h % 60) / 100 : 1;
      const op = isKeep ? 1 : 1 - calm * 0.88;
      const x = 72 + c * 142;
      const y = 250 + r * 92;
      cells.push(
        <g key={i} opacity={op}>
          <rect x={x} y={y} width="130" height="78" fill={isKeep && calm > 0.5 ? mix(T.lime, 10) : T.panel} stroke={isKeep && calm > 0.5 ? mix(T.lime, 60) : T.line} />
          <text x={x + 12} y={y + 30} className="f-mono" fontSize="16" fill={T.foreground}>{s.t}</text>
          <text x={x + 12} y={y + 58} className="f-mono" fontSize="15" fill={col} opacity={flick}>{fmtPct(v)}</text>
        </g>,
      );
    }
  const a1 = 1 - seg(p, 0.42, 0.52);
  const a2 = seg(p, 0.55, 0.68);
  return (
    <g>
      <text x="72" y="96" className="f-mono" fontSize="13" letterSpacing="3" fill={T.limeSoft}>HORSEMOON · PHIM 30 GIÂY</text>
      <text x="72" y="160" fontFamily="Space Grotesk" fontWeight="500" fontSize="64" letterSpacing="-4" fill={T.foreground} opacity={a1 * ease(seg(p, 0.03, 0.15))}>Thị trường rất ồn.</text>
      <text x="72" y="160" fontFamily="Space Grotesk" fontWeight="500" fontSize="64" letterSpacing="-4" fill={T.lime} opacity={a2}>Hãy nghe đúng nhịp.</text>
      <text x="72" y="204" fontSize="18" fill={T.muted} opacity={a2}>Bốn mã còn sáng là bốn mã đủ điều kiện hôm nay.</text>
      {cells}
    </g>
  );
}

function SceneRRG({ p }) {
  const box = { x: 600, y: 120, w: 560, h: 490 };
  const D = 95.5;
  const span = 10;
  const sx = (v) => box.x + ((clamp(v, D, D + span) - D) / span) * box.w;
  const sy = (v) => box.y + (1 - (clamp(v, D, D + span) - D) / span) * box.h;
  const k = 12 * (1 - ease(seg(p, 0.12, 0.82)));
  const at = (s, kk) => {
    const k0 = Math.floor(kk);
    const k1 = Math.min(12, k0 + 1);
    const f = kk - k0;
    return [s.tail[k0][0] + (s.tail[k1][0] - s.tail[k0][0]) * f, s.tail[k0][1] + (s.tail[k1][1] - s.tail[k0][1]) * f];
  };
  const qa = ease(seg(p, 0, 0.14));
  const hi = ease(seg(p, 0.82, 0.95));
  const ck = at(SECTOR_MAP.ck, k);
  const top = [...SECTORS].sort((a, b) => b.score - a.score).slice(0, 4);
  return (
    <g>
      <FilmTitle p={p} step="BƯỚC 01 / SÓNG NGÀNH" title="Dòng tiền đang đi đâu?" sub="Relative Rotation Graph · 10 ngành · 12 tuần" />
      <g opacity={qa}>
        {[
          ['improving', box.x, box.y],
          ['leading', sx(100), box.y],
          ['weakening', sx(100), sy(100)],
          ['lagging', box.x, sy(100)],
        ].map(([ph, x, y]) => (
          <g key={ph}>
            <rect x={x} y={y} width={box.w / 2} height={box.h / 2} fill={PHASES[ph].hex} fillOpacity=".05" stroke={T.line} />
            <text x={x + 14} y={y + 26} className="f-mono" fontSize="12" letterSpacing="2" fill={PHASES[ph].hex}>{PHASES[ph].code}</text>
          </g>
        ))}
      </g>
      {SECTORS.map((s) => {
        const pts = [at(s, k)];
        for (let i = Math.ceil(k + 0.001); i <= Math.min(12, k + 5); i++) pts.push(s.tail[i]);
        const pos = pts[0];
        const ph = phaseOf(pos[0], pos[1]);
        const dim = hi > 0 && s.id !== 'ck' ? 1 - hi * 0.7 : 1;
        return (
          <g key={s.id} opacity={qa * dim}>
            {pts.slice(1).map((q, i) => (
              <line key={i} x1={sx(pts[i][0])} y1={sy(pts[i][1])} x2={sx(q[0])} y2={sy(q[1])} stroke={PHASES[ph].hex} strokeOpacity={0.7 - i * 0.12} strokeWidth="2" />
            ))}
            <rect x={sx(pos[0]) - 7} y={sy(pos[1]) - 7} width="14" height="14" fill={PHASES[ph].hex} />
            <text x={sx(pos[0]) + 12} y={sy(pos[1]) - 10} className="f-mono" fontSize="13" fill={T.foreground}>{s.short}</text>
          </g>
        );
      })}
      {hi > 0 && (
        <g opacity={hi}>
          <rect x={sx(ck[0]) - 16} y={sy(ck[1]) - 16} width="32" height="32" fill="none" stroke={T.lime} strokeWidth="2" />
          <rect x={sx(ck[0]) - 290} y={sy(ck[1]) + 30} width="270" height="56" fill={T.background} stroke={T.lime} />
          <text x={sx(ck[0]) - 276} y={sy(ck[1]) + 54} className="f-mono" fontSize="12" letterSpacing="2" fill={T.lime}>CHỨNG KHOÁN · SÓNG MẠNH</text>
          <text x={sx(ck[0]) - 276} y={sy(ck[1]) + 76} className="f-mono" fontSize="14" fill={T.foreground}>Điểm 88 · +6 tuần này</text>
        </g>
      )}
      <g opacity={ease(seg(p, 0.3, 0.5))}>
        <text x="72" y="300" className="f-mono" fontSize="12" letterSpacing="2" fill={T.subtle}>XẾP HẠNG TUẦN</text>
        {top.map((s, i) => (
          <g key={s.id} opacity={ease(seg(p, 0.32 + i * 0.06, 0.48 + i * 0.06))}>
            <text x="72" y={344 + i * 52} fontSize="20" fill={T.foreground}>{s.name}</text>
            <rect x="72" y={356 + i * 52} width={(s.score / 100) * 380} height="6" fill={scoreColor(s.score).includes('lime') ? T.lime : T.gold} />
            <text x="470" y={344 + i * 52} className="f-mono" fontSize="18" textAnchor="end" fill={T.lime}>{s.score}</text>
          </g>
        ))}
      </g>
    </g>
  );
}

function SceneDesk({ p }) {
  const ssi = STOCK_MAP.SSI;
  const cxr = 900;
  const cyr = 380;
  const R = 200;
  const eR = ease(seg(p, 0.2, 0.62));
  const ang = (i) => -Math.PI / 2 + (i * Math.PI * 2) / 6;
  const pt = (i, v) => [cxr + Math.cos(ang(i)) * R * (v / 100), cyr + Math.sin(ang(i)) * R * (v / 100)];
  const score = Math.round(90 * ease(seg(p, 0.3, 0.72)));
  const stamp = ease(seg(p, 0.74, 0.86));
  return (
    <g>
      <FilmTitle p={p} step="BƯỚC 02 / BÀN PHÂN TÍCH" title="Sáu góc nhìn, một kết luận." sub="SSI · CTCP Chứng khoán SSI · HOSE · VN30" />
      {ANALYSTS.map((a, i) => {
        const e = ease(seg(p, 0.06 + i * 0.06, 0.34 + i * 0.06));
        const v = ssi.analysts[i];
        const col = v >= 70 ? T.lime : T.gold;
        return (
          <g key={a.key} opacity={Math.min(1, e * 2)}>
            <text x="72" y={268 + i * 64} fontSize="19" fill={T.foreground}>{a.name}</text>
            <rect x="72" y={282 + i * 64} width="400" height="8" fill={`rgba(${T.hl},.08)`} />
            <rect x="72" y={282 + i * 64} width={400 * (v / 100) * e} height="8" fill={col} />
            <text x="520" y={290 + i * 64} className="f-mono" fontSize="20" textAnchor="end" fill={col}>{Math.round(v * e)}</text>
          </g>
        );
      })}
      {[25, 50, 75, 100].map((lv) => (
        <polygon key={lv} points={ANALYSTS.map((_, i) => pt(i, lv).join(',')).join(' ')} fill="none" stroke={`rgba(${T.hl},.1)`} opacity={ease(seg(p, 0.1, 0.25))} />
      ))}
      <polygon points={ssi.analysts.map((v, i) => pt(i, v * eR).join(',')).join(' ')} fill={T.lime} fillOpacity=".14" stroke={T.lime} strokeWidth="2.5" />
      <rect x={cxr - 62} y={cyr - 44} width="124" height="88" fill={T.background} stroke={mix(T.lime, 50)} />
      <text x={cxr} y={cyr + 14} textAnchor="middle" fontFamily="Space Grotesk" fontWeight="500" fontSize="54" letterSpacing="-3" fill={T.lime}>{score}</text>
      <text x={cxr} y={cyr + 34} textAnchor="middle" className="f-mono" fontSize="11" letterSpacing="2" fill={T.subtle}>HỘI TỤ</text>
      {stamp > 0 && (
        <g opacity={stamp} transform={`translate(${cxr + 120} ${cyr - 250}) scale(${1.25 - stamp * 0.25})`}>
          <rect x="0" y="0" width="180" height="56" fill={T.lime} />
          <text x="90" y="37" textAnchor="middle" fontFamily="Space Grotesk" fontWeight="500" fontSize="28" letterSpacing="-1" fill={T.background}>Mua sớm</text>
        </g>
      )}
    </g>
  );
}

function SceneChart({ p }) {
  const rows = useMemo(() => candlesFor(STOCK_MAP.SSI).slice(-70), []);
  const box = { x: 72, y: 230, w: 1060, h: 360 };
  const lo = Math.min(...rows.map((r) => r.l)) * 0.99;
  const hi = Math.max(...rows.map((r) => r.h)) * 1.01;
  const y = (v) => box.y + (1 - (v - lo) / (hi - lo)) * box.h;
  const step = box.w / rows.length;
  const shown = Math.ceil(rows.length * ease(seg(p, 0.02, 0.7)));
  const pv = ease(seg(p, 0.3, 0.5));
  const bo = ease(seg(p, 0.72, 0.84));
  const zone = ease(seg(p, 0.8, 0.94));
  const last = rows.length - 1;
  const xLast = box.x + last * step + step / 2;
  return (
    <g>
      <FilmTitle p={p} step="BƯỚC 03 / ĐIỂM MUA" title="Mua ở chỗ rủi ro thấp nhất." sub="Nền giá 31 phiên · pivot 33.20 · khối lượng xác nhận" />
      {zone > 0 && <rect x={xLast - step * 12} y={y(34.85)} width={step * 12 + 40} height={y(33.20) - y(34.85)} fill={T.lime} fillOpacity={0.12 * zone} />}
      <line x1={box.x} x2={box.x + box.w * pv} y1={y(33.20)} y2={y(33.20)} stroke={T.gold} strokeWidth="2" strokeDasharray="8 6" />
      {pv > 0.9 && <text x={box.x + box.w + 8} y={y(33.20) + 5} className="f-mono" fontSize="14" fill={T.gold}>33.20</text>}
      {rows.slice(0, shown).map((r, i) => {
        const up = r.c >= r.o;
        const col = up ? T.lime : T.coral;
        const x = box.x + i * step + step / 2;
        const isLast = i === last;
        return (
          <g key={i} opacity={isLast ? 0.4 + bo * 0.6 : 1}>
            <line x1={x} x2={x} y1={y(r.h)} y2={y(r.l)} stroke={col} strokeWidth="1.5" />
            <rect x={x - step * 0.32} y={y(Math.max(r.o, r.c))} width={step * 0.64} height={Math.max(2, Math.abs(y(r.o) - y(r.c)))} fill={up ? col : T.background} stroke={col} strokeWidth="1.5" />
            <rect x={x - step * 0.32} y={box.y + box.h + 70 - (r.v / 6e7) * 60} width={step * 0.64} height={(r.v / 6e7) * 60} fill={col} opacity={isLast ? 0.95 : 0.35} />
          </g>
        );
      })}
      {bo > 0 && (
        <g opacity={bo}>
          <rect x={xLast - 300} y={y(35.05) - 70} width="270" height="54" fill={T.background} stroke={T.lime} />
          <text x={xLast - 286} y={y(35.05) - 46} className="f-mono" fontSize="13" letterSpacing="2" fill={T.lime}>BREAKOUT · +4.18%</text>
          <text x={xLast - 286} y={y(35.05) - 26} className="f-mono" fontSize="13" fill={T.foreground}>Khối lượng 1.81× TB20</text>
          <line x1={xLast - 30} y1={y(35.05) - 43} x2={xLast - 6} y2={y(35.05) - 6} stroke={T.lime} />
        </g>
      )}
      {zone > 0 && <text x={xLast - step * 12} y={y(34.85) - 8} className="f-mono" fontSize="13" letterSpacing="2" fill={T.lime} opacity={zone}>VÙNG MUA 33.20–34.85</text>}
    </g>
  );
}

function ScenePlan({ p }) {
  const P = SSI_PLAN;
  const tiles = [
    ['VÙNG MUA', '33.20–34.85', T.lime],
    ['DỪNG LỖ', `32.20 · ${fmtPct(P.stopPct, 1)}`, T.coral],
    ['MỤC TIÊU 1', `41.45 · ${fmtPct(P.t1Pct, 1)}`, T.foreground],
    ['MỤC TIÊU 2', `45.45 · ${fmtPct(P.t2Pct, 1)}`, T.foreground],
    ['R:R', '1:2.49', T.mint],
    ['TỶ TRỌNG', '13% vốn', T.gold],
  ];
  const chainA = seg(p, 0.5, 0.82);
  const end = ease(seg(p, 0.86, 0.97));
  return (
    <g>
      <g opacity={1 - end}>
        <FilmTitle p={p} step="BƯỚC 04 / KỶ LUẬT" title="Biết trước khi nào mình sai." sub="Kế hoạch giao dịch SSI · tính lại mỗi khi giá đổi" />
        {tiles.map(([k, v, c], i) => {
          const e = ease(seg(p, 0.05 + i * 0.05, 0.22 + i * 0.05));
          const x = 72 + (i % 3) * 372;
          const yy = 240 + Math.floor(i / 3) * 132;
          return (
            <g key={k} opacity={e} transform={`translate(0 ${(1 - e) * 14})`}>
              <rect x={x} y={yy} width="356" height="116" fill={T.panel} stroke={T.line} />
              <text x={x + 20} y={yy + 34} className="f-mono" fontSize="12" letterSpacing="2" fill={T.subtle}>{k}</text>
              <text x={x + 20} y={yy + 84} className="f-mono" fontSize="32" fill={c}>{v}</text>
            </g>
          );
        })}
        {CHAIN.map((c, i) => {
          const on = chainA * 4 > i;
          const x = 72 + i * 280;
          return (
            <g key={c.n} opacity={on ? 1 : 0.25}>
              <text x={x} y="560" className="f-mono" fontSize="12" letterSpacing="2" fill={on ? T.lime : T.subtle}>{c.n}</text>
              <text x={x} y="592" fontFamily="Space Grotesk" fontWeight="500" fontSize="26" letterSpacing="-1.2" fill={on ? T.foreground : T.subtle}>{c.k}</text>
              {i < 3 && <text x={x + 236} y="592" fontSize="24" fill={on ? T.lime : T.subtle}>→</text>}
            </g>
          );
        })}
      </g>
      {end > 0 && (
        <g opacity={end}>
          <g transform={`translate(${FW / 2 - 186} ${FH / 2 - 54}) scale(1.25)`}>
            <circle cx="32" cy="32" r="31" fill={BRAND.lime} />
            <path d={HM_HORSE_PATH} fill={BRAND.ink} />
            <circle cx="34.6" cy="20.4" r="2" fill={BRAND.lime} />
          </g>
          <text x={FW / 2 - 92} y={FH / 2 + 4} fontFamily="Space Grotesk" fontWeight="600" fontSize="60" letterSpacing="-3.6" fill={T.foreground}>horse<tspan fill={T.lime}>moon</tspan></text>
          <text x={FW / 2} y={FH / 2 + 52} textAnchor="middle" fontSize="20" fill={T.muted}>Thấy con sóng trước đám đông.</text>
          <text x={FW / 2} y={FH / 2 + 92} textAnchor="middle" className="f-mono" fontSize="12" letterSpacing="1.5" fill={T.subtle}>KHÔNG PHẢI KHUYẾN NGHỊ ĐẦU TƯ</text>
        </g>
      )}
    </g>
  );
}

const fmtTime = (s) => `00:${String(Math.floor(s)).padStart(2, '0')}`;

function MotionFilm({ playSignal }) {
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [cc, setCc] = useState(true);
  const wrap = useRef(null);
  const tRef = useRef(0);
  const userPaused = useRef(false);
  tRef.current = t;
  useEffect(() => {
    if (!playing) return;
    let raf;
    let last = performance.now();
    const loop = (now) => {
      const nt = clamp(tRef.current + Math.max(0, now - last) / 1000, 0, FILM_LEN);
      last = now;
      setT(nt);
      if (nt >= FILM_LEN) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  useEffect(() => {
    // Auto-play whenever the film scrolls into view (restart if it already ended),
    // unless the viewer paused it themselves. Pause when it leaves the viewport.
    let inView = false;
    const update = (visibleNow) => {
      if (visibleNow === inView) return;
      inView = visibleNow;
      if (visibleNow && !userPaused.current) {
        if (tRef.current >= FILM_LEN) setT(0);
        setPlaying(true);
      }
      if (!visibleNow) setPlaying(false);
    };
    const measure = () => {
      const el = wrap.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vis = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
      update(vis / Math.min(r.height, window.innerHeight) >= 0.35);
    };
    const io = new IntersectionObserver(([e]) => update(e.intersectionRatio >= 0.35 || (e.isIntersecting && e.intersectionRect.height >= window.innerHeight * 0.35)), { threshold: [0, 0.35, 0.6] });
    io.observe(wrap.current);
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    measure();
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, []);
  useEffect(() => {
    if (!playSignal) return;
    userPaused.current = false;
    setT(0);
    setPlaying(true);
  }, [playSignal]);
  const si = clamp(Math.floor(t / SCENE_LEN), 0, FILM.length - 1);
  const p = t >= FILM_LEN ? 1 : (t - si * SCENE_LEN) / SCENE_LEN;
  const fade = Math.min(1, si === 0 ? 1 : p / 0.05, si === FILM.length - 1 ? 1 : (1 - p) / 0.05);
  const toggle = () => {
    if (t >= FILM_LEN) setT(0);
    userPaused.current = playing && t < FILM_LEN;
    setPlaying((x) => !x);
  };
  const seek = (v) => setT(clamp(v, 0, FILM_LEN - 0.01));
  const Scene = [SceneNoise, SceneRRG, SceneDesk, SceneChart, ScenePlan][si];
  const caption = FILM[si].cap[p < 0.5 ? 0 : 1];
  return (
    <div
      ref={wrap}
      tabIndex={0}
      role="region"
      aria-label="Phim giới thiệu Horsemoon, 30 giây. Phím cách để phát hoặc dừng, mũi tên để tua."
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'k') {
          e.preventDefault();
          toggle();
        }
        if (e.key === 'ArrowRight') seek(t + 3);
        if (e.key === 'ArrowLeft') seek(t - 3);
      }}
      className="relative bg-ink"
    >
      <div className="relative" style={{ aspectRatio: '16 / 9' }}>
        <svg viewBox={`0 0 ${FW} ${FH}`} className="absolute inset-0 w-full h-full" role="img" aria-label={`Cảnh ${si + 1}/5: ${FILM[si].label}. ${caption}`}>
          <defs>
            <pattern id="filmgrid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M40 0H0V40" fill="none" stroke={`rgba(${T.hl},.035)`} />
            </pattern>
            <radialGradient id="filmglow" cx="0.8" cy="0.1" r="0.7">
              <stop offset="0" stopColor={T.lime} stopOpacity=".07" />
              <stop offset="1" stopColor={T.lime} stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width={FW} height={FH} fill={T.background} />
          <rect width={FW} height={FH} fill="url(#filmgrid)" />
          <rect width={FW} height={FH} fill="url(#filmglow)" />
          <g opacity={fade}>
            <Scene p={p} t={t} />
          </g>
          <text x={FW - 72} y="96" textAnchor="end" className="f-mono" fontSize="13" letterSpacing="2" fill={T.subtle}>{String(si + 1).padStart(2, '0')} / 05</text>
        </svg>
        {cc && (
          <div className="absolute inset-x-0 bottom-3 sm:bottom-5 flex justify-center px-4 pointer-events-none" aria-live="polite">
            <span className="text-[12px] sm:text-[15px] px-3 py-1.5 text-center max-w-[90%]" style={{ background: `rgba(${T.bgRGB},.86)`, border: '1px solid var(--line)' }}>{caption}</span>
          </div>
        )}
        {!playing && (
          <button onClick={toggle} className="absolute inset-0 flex items-center justify-center group" aria-label={t >= FILM_LEN ? 'Xem lại phim' : 'Phát phim'} style={{ background: t === 0 || t >= FILM_LEN ? `rgba(${T.bgRGB},.45)` : 'transparent' }}>
            <span className="w-16 h-16 sm:w-20 sm:h-20 bg-limefill c-ink flex items-center justify-center transition-transform group-hover:scale-105">
              {t >= FILM_LEN ? <RotateCcw size={26} /> : <Play size={28} fill={T.background} />}
            </span>
          </button>
        )}
      </div>
      <div className="flex items-center gap-3 px-3 sm:px-4 h-12 bd-t bg-side">
        <button className="btn btn-g btn-sm !px-2" onClick={toggle} aria-label={playing ? 'Tạm dừng' : 'Phát'}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <span className="num text-[11px] c-muted shrink-0 whitespace-nowrap">{fmtTime(t)}<span className="hidden sm:inline"> / {fmtTime(FILM_LEN)}</span></span>
        <div className="flex-1 grid gap-[3px] min-w-0" style={{ gridTemplateColumns: `repeat(${FILM.length},minmax(0,1fr))` }}>
          {FILM.map((f, i) => {
            const fill = clamp((t - i * SCENE_LEN) / SCENE_LEN, 0, 1);
            return (
              <button key={f.id} onClick={() => { seek(i * SCENE_LEN + 0.3); userPaused.current = false; setPlaying(true); }} className="group text-left min-w-0" aria-label={`Chương ${i + 1}: ${f.label}`} aria-current={si === i ? 'step' : undefined}>
                <span className="block h-[5px] relative" style={{ background: `rgba(${T.hl},.12)` }}>
                  <span className="absolute inset-y-0 left-0 bg-lime" style={{ width: `${fill * 100}%` }} />
                </span>
                <span className={cx('hidden md:block f-mono text-[9.5px] mt-1 truncate', si === i ? 'c-lime' : 'c-subtle ghv-fg')}>{f.label}</span>
              </button>
            );
          })}
        </div>
        <button className={cx('btn btn-g btn-sm !px-2', cc && 'c-lime')} onClick={() => setCc((x) => !x)} aria-pressed={cc} aria-label="Phụ đề">
          <Captions size={16} />
        </button>
      </div>
      <details className="bd-t px-4 py-2 text-[12.5px] c-muted">
        <summary className="f-mono text-[10.5px] c-subtle cursor-pointer">Bản ghi lời thoại</summary>
        <ol className="mt-2 space-y-1 pb-2">
          {FILM.map((f, i) => (
            <li key={f.id}>
              <span className="num c-subtle mr-2">{fmtTime(i * SCENE_LEN)}</span>
              {f.cap.join(' ')}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

/* ---- 8.3b Hero 3D: trader at a desk with 3 monitors + MacBook (plain three.js) ---- */
const DESK_BEATS = [
  { key: 'rrg', short: 'RRG', cap: 'Nhìn RRG — Chứng khoán vừa vào Sóng mạnh' },
  { key: 'chart', short: 'Biểu đồ', cap: 'Soi biểu đồ SSI — giá vượt pivot 33.20, khối lượng 1.81×' },
  { key: 'desk', short: 'Bàn phân tích', cap: 'Đọc Bàn phân tích — hội tụ 90 · Mua sớm' },
  { key: 'mac', short: 'MacBook', cap: 'Chốt trên MacBook — thêm watchlist, đặt cảnh báo' },
];
const BEAT_LEN = 2.8;
const CV_MONO = "'IBM Plex Mono', ui-monospace, monospace";
const CV_HEAD = "500 1px 'Space Grotesk', sans-serif";

const rrgAt = (s, k) => {
  const k0 = Math.floor(clamp(k, 0, 12));
  const k1 = Math.min(12, k0 + 1);
  const f = k - k0;
  return [s.tail[k0][0] + (s.tail[k1][0] - s.tail[k0][0]) * f, s.tail[k0][1] + (s.tail[k1][1] - s.tail[k0][1]) * f];
};
const withAlpha = (hex, a) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
function cvHeader(ctx, w, left, right, s = 1) {
  ctx.fillStyle = T.panel2;
  ctx.fillRect(0, 0, w, 44 * s);
  ctx.font = `500 ${17 * s}px ${CV_MONO}`;
  ctx.fillStyle = T.limeSoft;
  ctx.textBaseline = 'middle';
  ctx.fillText(left, 18 * s, 23 * s);
  ctx.textAlign = 'right';
  ctx.fillStyle = T.subtle;
  ctx.fillText(right, w - 18 * s, 23 * s);
  ctx.textAlign = 'left';
  ctx.fillStyle = `rgba(${T.hl},.12)`;
  ctx.fillRect(0, 44 * s - 1, w, 1);
}

function paintRRG(ctx, w, h, t, f) {
  ctx.fillStyle = T.panel;
  ctx.fillRect(0, 0, w, h);
  cvHeader(ctx, w, 'RRG · SÓNG NGÀNH', 'TUẦN 45');
  const box = { x: 20, y: 60, w: w - 40, h: h - 76 };
  const sx = (v) => box.x + ((clamp(v, 95.5, 105.5) - 95.5) / 10) * box.w;
  const sy = (v) => box.y + (1 - (clamp(v, 95.5, 105.5) - 95.5) / 10) * box.h;
  const cx0 = sx(100);
  const cy0 = sy(100);
  [
    ['improving', box.x, box.y, cx0 - box.x, cy0 - box.y],
    ['leading', cx0, box.y, box.x + box.w - cx0, cy0 - box.y],
    ['weakening', cx0, cy0, box.x + box.w - cx0, box.y + box.h - cy0],
    ['lagging', box.x, cy0, cx0 - box.x, box.y + box.h - cy0],
  ].forEach(([ph, x, y, ww, hh]) => {
    ctx.fillStyle = withAlpha(PHASES[ph].hex, 0.07);
    ctx.fillRect(x, y, ww, hh);
    ctx.font = `500 13px ${CV_MONO}`;
    ctx.fillStyle = withAlpha(PHASES[ph].hex, 0.85);
    ctx.fillText(PHASES[ph].code, x + 10, y + 18);
  });
  ctx.strokeStyle = `rgba(${T.hl},.25)`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx0, box.y);
  ctx.lineTo(cx0, box.y + box.h);
  ctx.moveTo(box.x, cy0);
  ctx.lineTo(box.x + box.w, cy0);
  ctx.stroke();
  const k = 2.2 + 2.2 * Math.cos(t * 0.45);
  SECTORS.forEach((s) => {
    const pts = [rrgAt(s, k)];
    for (let i = Math.ceil(k + 0.001); i <= Math.min(12, k + 4); i++) pts.push(s.tail[i]);
    const [x, y] = pts[0];
    const ph = phaseOf(x, y);
    const col = PHASES[ph].hex;
    ctx.strokeStyle = withAlpha(col, 0.55);
    ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(sx(p[0]), sy(p[1])) : ctx.moveTo(sx(p[0]), sy(p[1]))));
    ctx.stroke();
    const hi = s.id === 'ck';
    const sz = hi ? 14 : 10;
    ctx.fillStyle = col;
    ctx.fillRect(sx(x) - sz / 2, sy(y) - sz / 2, sz, sz);
    ctx.font = `${hi ? 500 : 400} ${hi ? 16 : 13}px ${CV_MONO}`;
    ctx.fillStyle = hi ? T.lime : 'rgba(239,245,233,.8)';
    ctx.fillText(s.short, sx(x) + 10, sy(y) - 8);
    if (hi && f > 0.4) {
      ctx.strokeStyle = withAlpha(T.lime, f);
      ctx.lineWidth = 2;
      ctx.strokeRect(sx(x) - 14, sy(y) - 14, 28, 28);
    }
  });
}

function paintChart(ctx, w, h, t, f, live) {
  ctx.fillStyle = T.panel;
  ctx.fillRect(0, 0, w, h);
  const ssi = live.SSI || { p: 34.85, c: 4.18 };
  cvHeader(ctx, w, `SSI · HOSE`, `${fmtP(ssi.p)}  ${fmtPct(ssi.c)}`, 1.2);
  const rows = candlesFor(STOCK_MAP.SSI).slice(-64);
  const last = { ...rows[rows.length - 1], c: ssi.p, h: Math.max(rows[rows.length - 1].h, ssi.p) };
  const data = [...rows.slice(0, -1), last];
  const box = { x: 20, y: 72, w: w - 110, h: h - 170 };
  const lo = Math.min(...data.map((r) => r.l)) * 0.99;
  const hi = Math.max(...data.map((r) => r.h)) * 1.01;
  const y = (v) => box.y + (1 - (v - lo) / (hi - lo)) * box.h;
  const step = box.w / data.length;
  if (f > 0.05) {
    ctx.fillStyle = withAlpha(T.lime, 0.1 * f);
    ctx.fillRect(box.x + box.w - step * 14, y(34.85), step * 14, y(33.20) - y(34.85));
    ctx.font = `500 15px ${CV_MONO}`;
    ctx.fillStyle = withAlpha(T.lime, f);
    ctx.fillText('VÙNG MUA', box.x + box.w - step * 14 + 6, y(34.85) - 8);
  }
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = T.gold;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(box.x, y(33.20));
  ctx.lineTo(box.x + box.w, y(33.20));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = `500 15px ${CV_MONO}`;
  ctx.fillStyle = T.gold;
  ctx.fillText('33.20', box.x + box.w + 10, y(33.20) + 5);
  const ma = sma(data.map((r) => r.c), 20);
  ctx.strokeStyle = T.lime;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ma.forEach((v, i) => v != null && (ma[i - 1] == null ? ctx.moveTo(box.x + i * step + step / 2, y(v)) : ctx.lineTo(box.x + i * step + step / 2, y(v))));
  ctx.stroke();
  const vmax = Math.max(...data.map((r) => r.v));
  data.forEach((r, i) => {
    const up = r.c >= r.o;
    const col = up ? T.lime : T.coral;
    const x = box.x + i * step + step / 2;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y(r.h));
    ctx.lineTo(x, y(r.l));
    ctx.stroke();
    const top = y(Math.max(r.o, r.c));
    const bh = Math.max(2, Math.abs(y(r.o) - y(r.c)));
    if (up) {
      ctx.fillStyle = col;
      ctx.fillRect(x - step * 0.32, top, step * 0.64, bh);
    } else {
      ctx.fillStyle = T.panel;
      ctx.fillRect(x - step * 0.32, top, step * 0.64, bh);
      ctx.strokeRect(x - step * 0.32, top, step * 0.64, bh);
    }
    const vh = (r.v / vmax) * 56;
    ctx.fillStyle = withAlpha(col, i === data.length - 1 ? 0.95 : 0.35);
    ctx.fillRect(x - step * 0.32, h - 24 - vh, step * 0.64, vh);
  });
  const blink = 0.55 + 0.45 * Math.sin(t * 6);
  ctx.fillStyle = withAlpha(T.lime, blink);
  ctx.fillRect(box.x + box.w + 4, y(ssi.p) - 12, 80, 24);
  ctx.fillStyle = T.background;
  ctx.font = `500 15px ${CV_MONO}`;
  ctx.fillText(fmtP(ssi.p), box.x + box.w + 12, y(ssi.p) + 5);
}

function paintDesk(ctx, w, h, t, f) {
  ctx.fillStyle = T.panel;
  ctx.fillRect(0, 0, w, h);
  cvHeader(ctx, w, 'BÀN PHÂN TÍCH · SSI', 'HỘI TỤ');
  const s = STOCK_MAP.SSI;
  const g = 0.3 + 0.7 * ease(clamp(f, 0, 1));
  ANALYSTS.forEach((a, i) => {
    const v = s.analysts[i];
    const yy = 78 + i * 42;
    ctx.font = `14px ${CV_MONO}`;
    ctx.fillStyle = 'rgba(239,245,233,.78)';
    ctx.fillText(a.name.split(' ')[0], 20, yy);
    ctx.fillStyle = `rgba(${T.hl},.08)`;
    ctx.fillRect(20, yy + 9, 250, 8);
    ctx.fillStyle = v >= 70 ? T.lime : T.gold;
    ctx.fillRect(20, yy + 9, 250 * (v / 100) * g, 8);
    ctx.font = `500 15px ${CV_MONO}`;
    ctx.fillText(String(Math.round(v * g)), 282, yy + 17);
  });
  const cx = w - 150;
  const cy = h / 2 + 18;
  const R = 104;
  const ang = (i) => -Math.PI / 2 + (i * Math.PI * 2) / 6;
  ctx.strokeStyle = `rgba(${T.hl},.12)`;
  ctx.lineWidth = 1;
  [0.5, 1].forEach((lv) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(ang(i)) * R * lv, cy + Math.sin(ang(i)) * R * lv);
    ctx.closePath();
    ctx.stroke();
  });
  ctx.beginPath();
  s.analysts.forEach((v, i) => ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(ang(i)) * R * (v / 100) * g, cy + Math.sin(ang(i)) * R * (v / 100) * g));
  ctx.closePath();
  ctx.fillStyle = withAlpha(T.lime, 0.16);
  ctx.fill();
  ctx.strokeStyle = T.lime;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = T.background;
  ctx.fillRect(cx - 38, cy - 26, 76, 52);
  ctx.strokeStyle = withAlpha(T.lime, 0.5);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - 38, cy - 26, 76, 52);
  ctx.font = CV_HEAD.replace('1px', '36px');
  ctx.fillStyle = T.lime;
  ctx.textAlign = 'center';
  ctx.fillText(String(Math.round(90 * g)), cx, cy + 13);
  ctx.textAlign = 'left';
  if (f > 0.6) {
    const a = clamp((f - 0.6) / 0.3, 0, 1);
    ctx.fillStyle = withAlpha(T.lime, a);
    ctx.fillRect(w - 168, 58, 150, 38);
    ctx.font = CV_HEAD.replace('1px', '22px');
    ctx.fillStyle = withAlpha(T.background, a);
    ctx.fillText('Mua sớm', w - 152, 84);
  }
}

function paintMac(ctx, w, h, t, f, live) {
  ctx.fillStyle = T.background;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = T.sidebar;
  ctx.fillRect(0, 0, w, 36);
  ctx.font = CV_HEAD.replace('1px', '19px');
  ctx.fillStyle = T.foreground;
  ctx.fillText('horse', 16, 25);
  ctx.fillStyle = T.lime;
  ctx.fillText('moon', 16 + ctx.measureText('horse').width, 25);
  ctx.font = `13px ${CV_MONO}`;
  ctx.fillStyle = T.limeSoft;
  ctx.fillText('WATCHLIST', w - 104, 23);
  const rows = ['SSI', 'HPG', 'DCM', 'FPT', 'VCI', 'MWG'];
  rows.forEach((tk, i) => {
    const yy = 50 + i * 40;
    const lv = live[tk] || { p: STOCK_MAP[tk].price, c: STOCK_MAP[tk].chg };
    const hl = tk === 'SSI' && f > 0.3;
    if (hl) {
      ctx.fillStyle = withAlpha(T.lime, 0.12 * f);
      ctx.fillRect(0, yy, w, 40);
      ctx.fillStyle = T.lime;
      ctx.fillRect(0, yy, 3, 40);
    }
    ctx.font = `500 16px ${CV_MONO}`;
    ctx.fillStyle = hl ? T.lime : T.foreground;
    ctx.fillText(tk, 16, yy + 26);
    ctx.textAlign = 'right';
    ctx.fillStyle = T.foreground;
    ctx.fillText(fmtP(lv.p), w - 120, yy + 26);
    ctx.fillStyle = lv.c >= 0 ? T.lime : T.coral;
    ctx.fillText(fmtPct(lv.c), w - 16, yy + 26);
    ctx.textAlign = 'left';
    ctx.fillStyle = `rgba(${T.hl},.08)`;
    ctx.fillRect(0, yy + 39, w, 1);
  });
  if (f > 0.65) {
    const a = clamp((f - 0.65) / 0.3, 0, 1);
    ctx.fillStyle = withAlpha(T.popover, a);
    ctx.fillRect(16, h - 64, w - 32, 48);
    ctx.strokeStyle = withAlpha(T.lime, a);
    ctx.lineWidth = 2;
    ctx.strokeRect(16, h - 64, w - 32, 48);
    ctx.font = `500 15px ${CV_MONO}`;
    ctx.fillStyle = withAlpha(T.lime, a);
    ctx.fillText('✓ Đã đặt cảnh báo · SSI > 35.00', 30, h - 34);
  }
}

function buildDeskScene(container, getLive, onBeat) {
  const reduced = prefersReduced();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#eef1ea');
  scene.fog = new THREE.Fog('#eef1ea', 6, 14);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 40);
  const camBase = new THREE.Vector3(1.3, 1.78, 2.95);
  const camTarget = new THREE.Vector3(0.06, 0.98, -0.1);

  const disposables = [];
  const track = (o) => (disposables.push(o), o);
  const std = (c, r = 0.85, m = 0.05) => track(new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }));
  const box = (w, h, d, mat) => new THREE.Mesh(track(new THREE.BoxGeometry(w, h, d)), mat);
  const UP = new THREE.Vector3(0, 1, 0);
  const limb = (a, b, r, mat) => {
    const A = new THREE.Vector3(...a);
    const B = new THREE.Vector3(...b);
    const d = B.clone().sub(A);
    const m = new THREE.Mesh(track(new THREE.CapsuleGeometry(r, Math.max(0.001, d.length()), 6, 12)), mat);
    m.position.copy(A).add(B).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(UP, d.normalize());
    return m;
  };

  // Room — bright daylight studio
  const floor = new THREE.Mesh(track(new THREE.PlaneGeometry(16, 16)), std('#d9c7a6', 0.75, 0));
  floor.rotation.x = -Math.PI / 2;
  floor.userData.receiveOnly = true;
  scene.add(floor);
  for (let i = -16; i <= 16; i++) {
    const plank = box(0.004, 0.001, 16, track(new THREE.MeshBasicMaterial({ color: '#cbb894' })));
    plank.position.set(i * 0.24, 0.0015, 0);
    plank.userData.noShadow = true;
    scene.add(plank);
  }
  const rug = new THREE.Mesh(track(new THREE.PlaneGeometry(2.6, 2.0)), std('#c9d4c2', 1, 0));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, 0.004, 0.75);
  rug.userData.receiveOnly = true;
  scene.add(rug);
  const wall = new THREE.Mesh(track(new THREE.PlaneGeometry(16, 6)), std('#f1f3ec', 0.95, 0));
  wall.position.set(0, 3, -1.6);
  wall.userData.receiveOnly = true;
  scene.add(wall);
  const sideWall = new THREE.Mesh(track(new THREE.PlaneGeometry(10, 6)), std('#e9ede4', 0.95, 0));
  sideWall.rotation.y = -Math.PI / 2;
  sideWall.position.set(2.6, 3, 2);
  sideWall.userData.receiveOnly = true;
  scene.add(sideWall);
  // Window with light + slim blinds
  const sky = box(1.7, 1.45, 0.01, track(new THREE.MeshBasicMaterial({ color: '#f7fbf4' })));
  sky.position.set(-1.35, 1.95, -1.59);
  sky.userData.noShadow = true;
  scene.add(sky);
  const frameMat = std('#ffffff', 0.4, 0);
  [[-1.35, 2.69, 1.78, 0.04], [-1.35, 1.21, 1.78, 0.04]].forEach(([x, y, w, hh]) => {
    const f = box(w, hh, 0.05, frameMat);
    f.position.set(x, y, -1.57);
    scene.add(f);
  });
  [-2.22, -1.35, -0.48].forEach((x) => {
    const f = box(0.04, 1.5, 0.05, frameMat);
    f.position.set(x, 1.95, -1.57);
    scene.add(f);
  });
  for (let i = 0; i < 9; i++) {
    const slat = box(1.7, 0.012, 0.03, track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6, transparent: true, opacity: 0.55 })));
    slat.position.set(-1.35, 2.62 - i * 0.075, -1.55);
    slat.userData.noShadow = true;
    scene.add(slat);
  }
  // Floating shelf with books + small framed print
  const shelf = box(0.9, 0.03, 0.22, std('#c8a97e', 0.55, 0));
  shelf.position.set(1.45, 1.78, -1.48);
  scene.add(shelf);
  [['#a9c454', 0.05, 0.26], ['#1d2635', 0.06, 0.3], ['#e7e1d3', 0.045, 0.24], ['#ff7355', 0.05, 0.28], ['#8fe8bd', 0.04, 0.22]].forEach(([c, w, hh], i) => {
    const b = box(w, hh, 0.17, std(c, 0.8, 0));
    b.position.set(1.12 + i * 0.065, 1.795 + hh / 2, -1.48);
    if (i === 4) b.rotation.z = -0.25;
    scene.add(b);
  });
  const vase = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.04, 0.14, 18)), std('#f7f5ef', 0.4, 0));
  vase.position.set(1.7, 1.865, -1.48);
  scene.add(vase);
  const print = box(0.46, 0.6, 0.02, std('#ffffff', 0.5, 0));
  print.position.set(1.45, 2.45, -1.58);
  scene.add(print);
  const printArt = box(0.38, 0.5, 0.005, track(new THREE.MeshBasicMaterial({ color: T.background })));
  printArt.position.set(1.45, 2.45, -1.567);
  scene.add(printArt);
  const printMoon = new THREE.Mesh(track(new THREE.CircleGeometry(0.08, 32)), track(new THREE.MeshBasicMaterial({ color: T.lime })));
  printMoon.position.set(1.5, 2.55, -1.563);
  scene.add(printMoon);

  // Desk — light oak top, black steel frame
  const deskMat = std('#c9a87b', 0.55, 0);
  const desk = box(2.6, 0.045, 0.9, deskMat);
  desk.position.set(0, 0.737, 0.0);
  scene.add(desk);
  const steel = std('#26292a', 0.45, 0.6);
  [-1.2, 1.2].forEach((x) => {
    const legF = box(0.05, 0.715, 0.05, steel);
    legF.position.set(x, 0.357, 0.38);
    scene.add(legF);
    const legB = box(0.05, 0.715, 0.05, steel);
    legB.position.set(x, 0.357, -0.38);
    scene.add(legB);
    const foot = box(0.05, 0.03, 0.82, steel);
    foot.position.set(x, 0.015, 0);
    scene.add(foot);
  });
  const deskMatPad = box(0.9, 0.004, 0.36, std('#2b3330', 0.95, 0));
  deskMatPad.position.set(0.05, 0.761, 0.27);
  scene.add(deskMatPad);

  // Monitors
  const screens = [];
  const makeScreen = (cw, ch, painter) => {
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const tex = track(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const mat = track(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    return { canvas, ctx: canvas.getContext('2d'), tex, mat, painter, f: 0, last: -1 };
  };
  const monitor = (w, h, pos, rotY, scr) => {
    const g = new THREE.Group();
    const bezel = box(w + 0.03, h + 0.03, 0.03, std('#141718', 0.4, 0.3));
    g.add(bezel);
    const panel = new THREE.Mesh(track(new THREE.PlaneGeometry(w, h)), scr.mat);
    panel.position.z = 0.0155;
    g.add(panel);
    const neckH = pos[1] - 0.76;
    const neck = box(0.05, neckH, 0.03, std('#b9bec0', 0.3, 0.85));
    neck.position.set(0, -neckH / 2, -0.04);
    g.add(neck);
    const base = box(0.26, 0.012, 0.16, std('#b9bec0', 0.3, 0.85));
    base.position.set(0, -neckH + 0.006, -0.02);
    g.add(base);
    g.position.set(...pos);
    g.rotation.y = rotY;
    scene.add(g);
    const light = new THREE.PointLight('#cfe9c8', 0.6, 2.4, 2);
    const fwd = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY)).multiplyScalar(0.35);
    light.position.set(pos[0] + fwd.x, pos[1], pos[2] + fwd.z);
    scene.add(light);
    scr.light = light;
    scr.world = new THREE.Vector3(...pos);
    screens.push(scr);
  };
  monitor(0.78, 0.44, [-0.98, 1.14, -0.06], 0.52, makeScreen(640, 360, paintRRG));
  monitor(1.02, 0.574, [0, 1.2, -0.24], 0, makeScreen(896, 504, paintChart));
  monitor(0.78, 0.44, [0.98, 1.14, -0.06], -0.52, makeScreen(640, 360, paintDesk));

  // MacBook
  const mac = new THREE.Group();
  const alu = std('#c9ccd1', 0.3, 0.85);
  const macBase = box(0.34, 0.012, 0.23, alu);
  mac.add(macBase);
  const kb = box(0.28, 0.002, 0.1, std('#2a2d30', 0.6, 0.2));
  kb.position.set(0, 0.007, 0.02);
  mac.add(kb);
  const hinge = new THREE.Group();
  hinge.position.set(0, 0.006, -0.115);
  hinge.rotation.x = -0.32;
  const lid = box(0.34, 0.225, 0.008, alu);
  lid.position.set(0, 0.1125, 0);
  hinge.add(lid);
  const macScr = makeScreen(576, 360, paintMac);
  const macPanel = new THREE.Mesh(track(new THREE.PlaneGeometry(0.31, 0.194)), macScr.mat);
  macPanel.position.set(0, 0.1125, 0.0045);
  hinge.add(macPanel);
  mac.add(hinge);
  mac.position.set(0.66, 0.766, 0.1);
  mac.rotation.y = -0.42;
  scene.add(mac);
  const macLight = new THREE.PointLight('#cfe9c8', 0.3, 1.2, 2);
  macLight.position.set(0.55, 0.95, 0.25);
  scene.add(macLight);
  macScr.light = macLight;
  macScr.world = new THREE.Vector3(0.62, 0.88, 0.02);
  screens.push(macScr);

  // Desk props: keyboard, mouse, mug, plant, lamp, notebook
  const keyboard = box(0.42, 0.016, 0.13, std('#e9ebe6', 0.5, 0.1));
  keyboard.position.set(-0.06, 0.771, 0.27);
  scene.add(keyboard);
  const keys = box(0.39, 0.004, 0.105, std('#d6d9d3', 0.6, 0));
  keys.position.set(-0.06, 0.781, 0.27);
  scene.add(keys);
  const mouse = new THREE.Mesh(track(new THREE.SphereGeometry(0.035, 18, 12)), std('#eceee9', 0.4, 0.1));
  mouse.scale.set(0.9, 0.45, 1.5);
  mouse.position.set(0.3, 0.775, 0.3);
  scene.add(mouse);
  const mug = new THREE.Mesh(track(new THREE.CylinderGeometry(0.042, 0.038, 0.1, 24)), std('#ffffff', 0.35, 0));
  mug.position.set(-0.62, 0.81, 0.22);
  scene.add(mug);
  const mugBand = new THREE.Mesh(track(new THREE.CylinderGeometry(0.0425, 0.0425, 0.02, 24)), std(BRAND.lime, 0.5, 0));
  mugBand.position.set(-0.62, 0.83, 0.22);
  scene.add(mugBand);
  const handle = new THREE.Mesh(track(new THREE.TorusGeometry(0.025, 0.007, 8, 16)), std('#ffffff', 0.35, 0));
  handle.position.set(-0.665, 0.81, 0.22);
  handle.rotation.y = Math.PI / 2;
  scene.add(handle);
  const notebook = box(0.2, 0.014, 0.27, std('#1d2635', 0.8, 0));
  notebook.position.set(-0.86, 0.766, 0.2);
  notebook.rotation.y = 0.25;
  scene.add(notebook);
  const pen = new THREE.Mesh(track(new THREE.CylinderGeometry(0.004, 0.004, 0.14, 8)), std('#c9a35a', 0.3, 0.8));
  pen.rotation.set(Math.PI / 2, 0, 0.6);
  pen.position.set(-0.8, 0.776, 0.2);
  scene.add(pen);
  const pot = new THREE.Mesh(track(new THREE.CylinderGeometry(0.065, 0.05, 0.12, 20)), std('#c97b5a', 0.8, 0));
  pot.position.set(-1.12, 0.82, -0.05);
  scene.add(pot);
  const leafMat = std('#5f8f4e', 0.6, 0);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const leaf = new THREE.Mesh(track(new THREE.SphereGeometry(0.045, 12, 8)), leafMat);
    leaf.scale.set(0.45, 1.6, 0.18);
    const r = 0.04 + (i % 3) * 0.015;
    leaf.position.set(-1.12 + Math.cos(a) * r, 0.95 + (i % 3) * 0.03, -0.05 + Math.sin(a) * r);
    leaf.rotation.set(Math.sin(a) * 0.5, -a, -Math.cos(a) * 0.5);
    scene.add(leaf);
  }
  const lampMat = std('#26292a', 0.4, 0.6);
  scene.add(limb([1.12, 0.76, -0.25], [1.0, 1.25, -0.1], 0.012, lampMat));
  const lampBase = new THREE.Mesh(track(new THREE.CylinderGeometry(0.07, 0.08, 0.02, 24)), lampMat);
  lampBase.position.set(1.12, 0.77, -0.25);
  scene.add(lampBase);
  const lampHead = new THREE.Mesh(track(new THREE.ConeGeometry(0.07, 0.1, 24, 1, true)), lampMat);
  lampHead.position.set(0.94, 1.22, -0.04);
  lampHead.rotation.z = 0.9;
  scene.add(lampHead);
  const lampLight = new THREE.PointLight('#fff1d6', 0.6, 1.6, 2);
  lampLight.position.set(0.9, 1.12, 0.0);
  scene.add(lampLight);

  // Chair — black mesh task chair
  const chairMat = std('#2b2f2e', 0.85, 0.05);
  const seat = box(0.5, 0.07, 0.46, chairMat);
  seat.position.set(0, 0.47, 0.8);
  scene.add(seat);
  const back = box(0.44, 0.4, 0.04, track(new THREE.MeshStandardMaterial({ color: '#2b2f2e', roughness: 0.9, transparent: true, opacity: 0.88 })));
  back.position.set(0, 0.74, 1.05);
  back.rotation.x = -0.12;
  scene.add(back);
  const chairSpine = box(0.05, 0.3, 0.03, std('#26292a', 0.4, 0.6));
  chairSpine.position.set(0, 0.56, 1.06);
  scene.add(chairSpine);
  const post = new THREE.Mesh(track(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 16)), std('#9aa09c', 0.3, 0.9));
  post.position.set(0, 0.26, 0.8);
  scene.add(post);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    scene.add(limb([0, 0.07, 0.8], [Math.cos(a) * 0.3, 0.04, 0.8 + Math.sin(a) * 0.3], 0.018, lampMat));
    const wheel = new THREE.Mesh(track(new THREE.SphereGeometry(0.022, 10, 8)), lampMat);
    wheel.position.set(Math.cos(a) * 0.3, 0.022, 0.8 + Math.sin(a) * 0.3);
    scene.add(wheel);
  }

  // Character — vinyl-toy horse analyst in a cream suit (seen from behind)
  const vinyl = (c, r = 0.42) => track(new THREE.MeshPhysicalMaterial({ color: c, roughness: r, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.35 }));
  const fabric = (c, sheen = '#ffffff') => track(new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.82, metalness: 0, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color(sheen) }));
  const coat = vinyl('#232c29', 0.38);
  const muzzleMat = vinyl('#2f3a36', 0.35);
  const maneMat = vinyl(BRAND.lime, 0.5);
  const hoofMat = vinyl('#121615', 0.3);
  const suit = fabric('#e6dfcf');
  const suitDark = fabric('#d4ccb9');
  const shirt = std('#ffffff', 0.55, 0);
  const eyeMat = track(new THREE.MeshPhysicalMaterial({ color: '#0a0c0b', roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05 }));
  const glint = track(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const sph = (r, mat, seg = 32) => new THREE.Mesh(track(new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75))), mat);
  const body = new THREE.Group();
  scene.add(body);
  // legs: cream trousers ending in hooves
  [-1, 1].forEach((sd) => {
    scene.add(limb([sd * 0.1, 0.56, 0.8], [sd * 0.12, 0.55, 0.38], 0.068, suit));
    scene.add(limb([sd * 0.12, 0.53, 0.38], [sd * 0.13, 0.13, 0.4], 0.056, suit));
    const hoof = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.072, 0.1, 28)), hoofMat);
    hoof.position.set(sd * 0.13, 0.05, 0.39);
    scene.add(hoof);
  });
  // tail — lime, flowing out between seat and chair back
  const tailPts = [[0, 0.6, 0.98], [0.02, 0.56, 1.1], [0.06, 0.46, 1.18], [0.09, 0.34, 1.2], [0.1, 0.24, 1.17]];
  tailPts.forEach((p, i) => {
    const s = sph(0.07 - i * 0.008, maneMat, 24);
    s.scale.set(0.9, 1.25, 0.9);
    s.position.set(...p);
    scene.add(s);
  });
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.56, 0.78);
  body.add(torsoPivot);
  // rounded jacket body (lathe): chubby toy proportions
  const prof = [[0.0, 0.0], [0.14, 0.0], [0.152, 0.05], [0.145, 0.16], [0.152, 0.27], [0.16, 0.36], [0.152, 0.43], [0.115, 0.48], [0.065, 0.5], [0.0, 0.505]].map(([r, y]) => new THREE.Vector2(r, y));
  const torso = new THREE.Mesh(track(new THREE.LatheGeometry(prof, 48)), suit);
  torso.scale.set(1.24, 1, 0.86);
  torso.rotation.x = -0.08;
  torsoPivot.add(torso);
  const seam = box(0.004, 0.38, 0.004, suitDark);
  seam.position.set(0, 0.22, 0.132);
  seam.rotation.x = -0.08;
  torsoPivot.add(seam);
  [-1, 1].forEach((sd) => {
    const pad = sph(0.07, suit, 32);
    pad.scale.set(1.05, 0.8, 1);
    pad.position.set(sd * 0.17, 0.42, -0.01);
    torsoPivot.add(pad);
  });
  // shirt collar + lapel collar
  const shirtCollar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.075, 0.085, 0.05, 32, 1, true)), shirt);
  shirtCollar.material.side = THREE.DoubleSide;
  shirtCollar.position.set(0, 0.52, -0.03);
  torsoPivot.add(shirtCollar);
  const jacketCollar = new THREE.Mesh(track(new THREE.TorusGeometry(0.095, 0.022, 12, 32, Math.PI * 1.2)), suitDark);
  jacketCollar.position.set(0, 0.5, -0.03);
  jacketCollar.rotation.set(Math.PI / 2 + 0.2, 0, Math.PI * 0.9 + Math.PI);
  torsoPivot.add(jacketCollar);
  // arms: sleeves, cuffs, hoof-hands (one on keyboard, one on mouse)
  const L = (p) => [p[0], p[1] - 0.56, p[2] - 0.78];
  [
    [[-0.205, 0.98, 0.77], [-0.27, 0.85, 0.53], [-0.13, 0.8, 0.31]],
    [[0.205, 0.98, 0.77], [0.3, 0.85, 0.55], [0.3, 0.805, 0.32]],
  ].forEach(([sh, el, ha]) => {
    torsoPivot.add(limb(L(sh), L(el), 0.054, suit));
    const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    const wrist = lerp(ha, el, 0.24);
    const cuff = lerp(ha, el, 0.13);
    torsoPivot.add(limb(L(el), L(wrist), 0.047, suit));
    torsoPivot.add(limb(L(wrist), L(cuff), 0.04, shirt));
    const hand = sph(0.05, coat, 28);
    hand.scale.set(1, 0.72, 1.15);
    hand.position.set(...L(lerp(ha, el, 0.05)));
    torsoPivot.add(hand);
    const hoofTip = sph(0.042, hoofMat, 24);
    hoofTip.scale.set(1.05, 0.6, 0.9);
    hoofTip.position.set(...L([ha[0], ha[1] - 0.006, ha[2] - 0.035]));
    torsoPivot.add(hoofTip);
  });
  // long horse neck + neck mane
  torsoPivot.add(limb([0, 0.48, -0.02], [0, 0.66, -0.08], 0.075, coat));
  for (let i = 0; i < 4; i++) {
    const tuft = sph(0.05, maneMat, 28);
    tuft.scale.set(0.55, 1.35, 0.5);
    tuft.position.set(0.035, 0.5 + i * 0.045, 0.05 - i * 0.03);
    tuft.rotation.set(0.55 - i * 0.1, 0, -0.55);
    torsoPivot.add(tuft);
  }
  // head
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.67, -0.08);
  headPivot.scale.setScalar(1.22);
  torsoPivot.add(headPivot);
  const cranium = sph(0.135, coat, 48);
  cranium.scale.set(0.95, 1, 1.08);
  cranium.position.set(0, 0.12, 0.0);
  headPivot.add(cranium);
  const cheek = [-1, 1].map((sd) => {
    const c = sph(0.07, coat, 32);
    c.position.set(sd * 0.06, 0.07, -0.06);
    headPivot.add(c);
    return c;
  });
  const muzzle = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.085, 0.13, 12, 32)), coat);
  muzzle.rotation.x = Math.PI / 2 + 0.28;
  muzzle.scale.set(1.0, 1, 0.92);
  muzzle.position.set(0, 0.06, -0.15);
  headPivot.add(muzzle);
  const snout = sph(0.088, muzzleMat, 40);
  snout.scale.set(1.08, 0.88, 1);
  snout.position.set(0, 0.015, -0.245);
  headPivot.add(snout);
  [-1, 1].forEach((sd) => {
    const nostril = sph(0.014, hoofMat, 16);
    nostril.scale.set(1, 1.4, 0.6);
    nostril.position.set(sd * 0.036, 0.035, -0.325);
    headPivot.add(nostril);
    // glossy eyes on the sides
    const eye = sph(0.026, eyeMat, 24);
    eye.position.set(sd * 0.11, 0.15, -0.075);
    headPivot.add(eye);
    const gl = sph(0.007, glint, 10);
    gl.position.set(sd * 0.125, 0.16, -0.088);
    headPivot.add(gl);
    // ears with lime-soft inner
    const ear = new THREE.Group();
    ear.position.set(sd * 0.07, 0.235, 0.01);
    ear.rotation.set(-0.12, 0, -sd * 0.28);
    const outer = sph(0.05, coat, 28);
    outer.scale.set(0.62, 1.55, 0.42);
    outer.position.y = 0.06;
    ear.add(outer);
    const inner = sph(0.036, vinyl('#a9c454', 0.5), 24);
    inner.scale.set(0.5, 1.35, 0.25);
    inner.position.set(0, 0.06, -0.012);
    ear.add(inner);
    headPivot.add(ear);
  });
  // mane: flame-like lime crest from forelock over the crown down the back of the head
  const crest = [
    [0, 0.26, -0.07, -0.5, 0.075],
    [0, 0.275, -0.01, -0.15, 0.085],
    [0, 0.265, 0.05, 0.25, 0.085],
    [0, 0.23, 0.1, 0.6, 0.08],
    [0, 0.18, 0.135, 0.95, 0.075],
    [0, 0.12, 0.15, 1.2, 0.068],
    [0, 0.06, 0.15, 1.4, 0.06],
  ];
  crest.forEach(([x, y, z, rx, r], i) => {
    const tuft = sph(r * 0.75, maneMat, 28);
    tuft.scale.set(0.62, 1.5, 0.55);
    tuft.position.set(x + 0.03 + (i % 2) * 0.012, y + 0.005, z);
    tuft.rotation.set(rx, 0, -0.5 - (i % 2) * 0.12);
    headPivot.add(tuft);
  });
  const forelock = sph(0.045, maneMat, 24);
  forelock.scale.set(0.7, 1.3, 0.5);
  forelock.position.set(-0.02, 0.25, -0.1);
  forelock.rotation.set(-0.7, 0, 0.35);
  headPivot.add(forelock);
  // small lime pocket-square-style accent on the left cuff: smart watch
  const watch = limb(L([-0.17, 0.815, 0.37]), L([-0.185, 0.818, 0.39]), 0.05, vinyl(BRAND.lime, 0.4));
  watch.scale.set(1, 0.35, 1);
  torsoPivot.add(watch);

  // Lights — soft daylight from the window + warm bounce
  scene.add(new THREE.HemisphereLight('#ffffff', '#d9c7a6', 1.15));
  const sun = new THREE.DirectionalLight('#fff3df', 2.4);
  sun.position.set(-2.6, 3.8, -0.6);
  sun.target.position.set(0, 0.8, 0.4);
  scene.add(sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -2.2;
  sun.shadow.camera.right = 2.2;
  sun.shadow.camera.top = 2.2;
  sun.shadow.camera.bottom = -1.2;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 9;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 5;
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#eef4ff', 0.7);
  fill.position.set(2.4, 2.6, 3.4);
  scene.add(fill);
  const rim = new THREE.DirectionalLight('#f4ffd0', 0.6);
  rim.position.set(-1.0, 2.2, -2.4);
  scene.add(rim);
  scene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.noShadow) return;
    o.receiveShadow = true;
    o.castShadow = !o.userData.receiveOnly && o.material && !o.material.isMeshBasicMaterial;
  });

  // Head look targets (world)
  const headWorld = new THREE.Vector3(0, 1.38, 0.68);
  const looks = screens.map((s) => {
    const d = s.world.clone().sub(headWorld);
    return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
  });

  // State
  let w = 1;
  let h = 1;
  const resize = () => {
    const r = container.getBoundingClientRect();
    w = Math.max(1, r.width);
    h = Math.max(1, r.height);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const narrow = camera.aspect < 1.05;
    camera.fov = narrow ? 38 : 34;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  let visible = true;
  const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.05 });
  io.observe(container);
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const onMove = (e) => {
    const r = container.getBoundingClientRect();
    pointer.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
  };
  const onLeave = () => {
    pointer.tx = 0;
    pointer.ty = 0;
  };
  container.addEventListener('pointermove', onMove);
  container.addEventListener('pointerleave', onLeave);

  let loopT = 0;
  let beat = -1;
  let yaw = 0;
  let pitch = 0;
  let raf = 0;
  let last = performance.now();
  let fontsReady = false;
  document.fonts?.ready?.then(() => (fontsReady = true));
  const v = new THREE.Vector3();

  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (!visible || document.hidden) return;
    loopT += dt; // beats always auto-play; with reduced motion only the camera stays still
    const t = now / 1000;
    const bi = Math.floor(loopT / BEAT_LEN) % DESK_BEATS.length;
    if (bi !== beat) {
      beat = bi;
      onBeat(bi);
    }
    const look = looks[bi];
    const k = 1 - Math.exp(-dt * 4.2);
    yaw += (look.yaw - yaw) * k;
    pitch += (look.pitch - pitch) * k;
    headPivot.rotation.set(pitch * 0.85 + Math.sin(t * 1.7) * 0.015, yaw * 0.82, Math.sin(t * 0.9) * 0.02, 'YXZ');
    torsoPivot.rotation.y = yaw * 0.16;
    torso.scale.y = 1 + Math.sin(t * 1.7) * 0.012;
    // screens
    const live = getLive();
    screens.forEach((s, i) => {
      const target = i === bi ? 1 : 0;
      s.f += (target - s.f) * (1 - Math.exp(-dt * 3.2));
      const lum = 0.62 + 0.38 * s.f;
      s.mat.color.setScalar(lum);
      s.light.intensity = (i === 3 ? 0.08 : 0.12) + s.f * (i === 3 ? 0.35 : 0.6);
      const rate = i === bi ? 1 / 24 : 1 / 4;
      if (t - s.last > rate || !fontsReady) {
        s.last = t;
        s.painter(s.ctx, s.canvas.width, s.canvas.height, t, s.f, live);
        s.tex.needsUpdate = true;
      }
    });
    // camera
    pointer.x += (pointer.tx - pointer.x) * (1 - Math.exp(-dt * 2.5));
    pointer.y += (pointer.ty - pointer.y) * (1 - Math.exp(-dt * 2.5));
    const sway = reduced ? 0 : Math.sin(t * 0.25) * 0.08;
    const dist = camera.aspect < 1.05 ? 1.04 : 1;
    v.copy(camBase).multiplyScalar(dist);
    const par = reduced ? 0 : 1;
    camera.position.set(v.x + sway + pointer.x * 0.28 * par, v.y - pointer.y * 0.14 * par, v.z);
    camera.lookAt(camTarget);
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(frame);

  return {
    setBeat: (i) => {
      loopT = i * BEAT_LEN + 0.02;
    },
    dispose: () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerleave', onLeave);
      disposables.forEach((d) => d.dispose && d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

function TraderDesk3D() {
  const { live } = useApp();
  const mount = useRef(null);
  const api = useRef(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  const [beat, setBeat] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!mount.current) return;
    try {
      api.current = buildDeskScene(mount.current, () => liveRef.current, setBeat);
    } catch (e) {
      setFailed(true);
    }
    return () => api.current?.dispose();
  }, []);
  if (failed) return <HeroCard />;
  return (
    <div className="hm-panel relative overflow-hidden view-in">
      <div className="flex items-center justify-between px-4 h-10 bd-b relative z-[1] bg-panel">
        <span className="f-mono text-[10px] tracking-[0.15em] c-subtle whitespace-nowrap">PHIÊN 07/11 · 14:12<span className="hidden sm:inline"> · BÀN LÀM VIỆC</span></span>
        <Freshness state="realtime" small />
      </div>
      <div
        ref={mount}
        className="relative h-[320px] sm:h-[400px] xl:h-[460px] cursor-crosshair"
        role="img"
        aria-label="Minh hoạ 3D: chú ngựa Horsemoon mặc vest ngồi trước ba màn hình và một MacBook, lần lượt nhìn bản đồ sóng ngành, biểu đồ nến SSI, Bàn phân tích và watchlist."
      />
      <div className="absolute left-3 bottom-3 sm:left-4 sm:bottom-4 z-[1] pointer-events-none max-w-[calc(100%-24px)]">
        <p key={beat} className="view-in text-[12px] sm:text-[13px] px-3 py-2 bd" style={{ background: `rgba(${T.bgRGB},.86)`, backdropFilter: 'blur(6px)' }} aria-live="polite">
          <span className="num c-lime mr-2">{String(beat + 1).padStart(2, '0')}/04</span>
          {DESK_BEATS[beat].cap}
        </p>
      </div>
    </div>
  );
}

/* ---- 8.4 Sections ---- */
function LandingNav({ onPlay }) {
  const { go } = useApp();
  const [open, setOpen] = useState(false);
  const { p: scrollP, y } = useScrollProgress();
  const scrolled = y > 12;
  const [active, setActive] = useState(null);
  useEffect(() => {
    const els = LANDING_LINKS.map(([id]) => document.getElementById(id)).filter(Boolean);
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis.length) setActive(vis[0].target.id);
      },
      { rootMargin: '-35% 0px -55% 0px' },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  const activeId = y < 200 ? null : active;
  const nav = (id) => {
    setOpen(false);
    scrollToId(id);
  };
  return (
    <header
      className="sticky top-0 z-40"
      style={{
        background: scrolled ? `rgba(${T.bgRGB},.86)` : `rgba(${T.bgRGB},0)`,
        backdropFilter: scrolled ? 'blur(10px)' : 'none',
        borderBottom: `1px solid ${scrolled ? 'var(--line)' : 'transparent'}`,
        transition: 'background-color .3s ease, border-bottom-color .3s ease',
      }}
    >
      <div className="max-w-[1320px] mx-auto px-5 md:px-8 flex items-center gap-3 md:gap-6" style={{ height: scrolled ? 54 : 64, transition: 'height .25s ease' }}>
        <button onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Horsemoon — về đầu trang"><Logo /></button>
        <nav aria-label="Mục trang" className="hidden lg:flex items-center gap-1 ml-6">
          {LANDING_LINKS.map(([id, l]) => (
            <button key={id} onClick={() => nav(id)} aria-current={activeId === id ? 'location' : undefined} className={cx('px-3 h-9 text-[13px] transition-colors hv-lime', activeId === id ? 'c-lime' : 'c-muted')}>
              {l}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
          <button className="btn btn-g hidden sm:inline-flex" onClick={() => go('overview')}>Đăng nhập</button>
          <button className="btn btn-p" onClick={() => go('overview')}><span className="sm:hidden">Bắt đầu</span><span className="hidden sm:inline">Bắt đầu miễn phí</span> <ArrowRight size={13} /></button>
          <button className="btn btn-s !px-2.5 lg:hidden" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Menu">{open ? <X size={16} /> : <Menu size={16} />}</button>
        </div>
      </div>
      {open && (
        <nav className="lg:hidden bd-t bg-side px-5 py-3 view-in" aria-label="Mục trang">
          {LANDING_LINKS.map(([id, l]) => (
            <button key={id} onClick={() => nav(id)} aria-current={activeId === id ? 'location' : undefined} className={cx('w-full text-left h-11 bd-b last:border-0 text-[14px]', activeId === id && 'c-lime')}>{l}</button>
          ))}
          <button className="btn btn-s w-full mt-3" onClick={() => { setOpen(false); onPlay(); }}><Play size={13} /> Xem phim 30 giây</button>
        </nav>
      )}
      <ScrollProgress value={scrollP} />
    </header>
  );
}

function MarketTape() {
  const { live } = useApp();
  const items = [...INDICES.map((ix) => ({ k: ix.id, v: fmtIdx(ix.value), c: ix.chg })), ...STOCKS.slice(0, 18).map((s) => ({ k: s.t, v: fmtP(live[s.t].p), c: live[s.t].c }))];
  const row = (dup) =>
    items.map((it) => (
      <span key={it.k + dup} className="inline-flex items-center gap-2 px-5 bd-r h-10" aria-hidden={dup ? true : undefined}>
        <span className="f-mono text-[11.5px] c-muted">{it.k}</span>
        <span className="num text-[12px]">{it.v}</span>
        <Pct v={it.c} className="text-[11.5px]" />
      </span>
    ));
  return (
    <div className="bd-t bd-b overflow-hidden bg-side" role="marquee" aria-label="Bảng giá chạy">
      <div className="marquee inline-flex whitespace-nowrap">
        {row(0)}
        {row(1)}
      </div>
    </div>
  );
}

function HeroCard() {
  const { live, go } = useApp();
  const picks = ['SSI', 'DCM', 'HPG'].map((t) => STOCK_MAP[t]);
  return (
    <div className="hm-panel view-in">
      <div className="flex items-center justify-between px-4 h-10 bd-b">
        <span className="f-mono text-[10px] tracking-[0.15em] c-subtle">BẢN XEM TRƯỚC · 07/11 · 14:12</span>
        <Freshness state="realtime" small />
      </div>
      <div className="p-4 grid grid-cols-2 gap-px" style={{ background: 'var(--line)' }}>
        <div className="bg-panel p-3">
          <div className="f-mono text-[10px] c-subtle">VNINDEX</div>
          <div className="num text-[22px] mt-1">{fmtIdx(1284.36)}</div>
          <Pct v={0.92} className="text-[11.5px]" />
        </div>
        <div className="bg-panel p-3">
          <div className="f-mono text-[10px] c-subtle">CHẾ ĐỘ THỊ TRƯỜNG</div>
          <div className="f-head text-[19px] c-lime mt-1 leading-tight">Uptrend xác nhận</div>
          <div className="h-1.5 bg-panel2 mt-2"><div className="h-full bg-lime" style={{ width: '85%' }} /></div>
          <div className="num text-[10px] c-subtle mt-1">Tỷ trọng 85%</div>
        </div>
      </div>
      <div className="px-4 pb-2">
        <div className="f-mono text-[10px] c-subtle tracking-[0.12em] mb-1">CƠ HỘI CÓ KẾ HOẠCH</div>
        {picks.map((s) => (
          <button key={s.t} onClick={() => go('stock', s.t)} className="w-full grid grid-cols-[52px_1fr_auto_auto] items-center gap-3 h-11 bd-b last:border-0 text-left row-h">
            <span className="f-mono text-[13px]">{s.t}</span>
            <span><VerdictPill v={s.verdict} size="sm" /></span>
            <ScoreBar value={s.conv} size="sm" label={`Hội tụ ${s.t}`} />
            <Pct v={live[s.t].c} className="text-[11.5px] w-[56px] text-right" />
          </button>
        ))}
      </div>
      <div className="px-4 h-10 bd-t flex items-center justify-between">
        <Disclaimer />
        <span className="f-mono text-[10px] c-subtle">Dữ liệu minh hoạ</span>
      </div>
    </div>
  );
}

function PricingSection() {
  const { go, setTier } = useApp();
  const [annual, setAnnual] = useState(true);
  const pick = (id) => {
    if (id === 'team') return scrollToId('lien-he');
    setTier(id);
    go('overview');
  };
  return (
    <section id="bang-gia" className="scroll-mt-20 max-w-[1320px] mx-auto px-5 md:px-8 py-20 md:py-28">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <SectionHead eyebrow="05 / BẢNG GIÁ" title="Bắt đầu miễn phí, trả tiền khi cần tốc độ." desc="Gói Free đủ để học phương pháp. Nâng cấp khi bạn cần dữ liệu realtime, kế hoạch giao dịch cho mọi mã và cảnh báo qua nhiều kênh." />
        <Reveal>
          <div className="flex items-center gap-3">
            <Segmented label="Chu kỳ thanh toán" value={annual ? 'y' : 'm'} onChange={(v) => setAnnual(v === 'y')} options={[{ v: 'm', l: 'Theo tháng' }, { v: 'y', l: 'Theo năm' }]} />
            <Pill size="sm" color="var(--lime)">−20%</Pill>
          </div>
        </Reveal>
      </div>
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-12">
        {PLANS.map((pl, i) => (
          <Reveal key={pl.id} delay={i * 70} className="h-full">
            <article className={cx('h-full flex flex-col p-5 md:p-6 relative', pl.popular ? 'bg-panel' : 'hm-panel')} style={pl.popular ? { border: '1px solid rgba(var(--lime-rgb),.55)', boxShadow: 'inset 0 3px 0 var(--lime)' } : undefined} aria-label={`Gói ${pl.name}`}>
              <div className="flex items-center justify-between">
                <h3 className="f-head text-[26px] tracking-[-0.05em]">{pl.name}</h3>
                {pl.popular && <Pill size="sm" solid color="var(--lime)">Phổ biến nhất</Pill>}
              </div>
              <p className="text-[13px] c-muted mt-2 min-h-[40px] leading-relaxed">{pl.desc}</p>
              <div className="mt-6 flex items-baseline gap-2">
                {pl.price ? (
                  <>
                    <span className="f-head text-[48px] leading-none tracking-[-0.06em]">{pl.price.m === 0 ? '0₫' : `$${annual ? pl.price.y : pl.price.m}`}</span>
                    {pl.price.m > 0 && <span className="f-mono text-[11px] c-subtle">/ tháng</span>}
                  </>
                ) : (
                  <span className="f-head text-[48px] leading-none tracking-[-0.06em]">Liên hệ</span>
                )}
              </div>
              <div className="f-mono text-[10.5px] c-subtle mt-2 h-4">
                {pl.price && pl.price.m > 0 ? (annual ? `$${pl.price.y * 12} / năm · tiết kiệm $${(pl.price.m - pl.price.y) * 12}` : 'Thanh toán hằng tháng, huỷ bất cứ lúc nào') : pl.price ? 'Không cần thẻ' : 'Báo giá theo số thành viên'}
              </div>
              <ul className="mt-6 space-y-2.5 flex-1">
                {pl.feats.map((f) => (
                  <li key={f} className="flex gap-2.5 text-[13px]">
                    <Check size={14} className="c-lime shrink-0 mt-[3px]" aria-hidden />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <button className={cx('btn w-full mt-7 !h-11', pl.popular ? 'btn-p' : 'btn-s')} onClick={() => pick(pl.id)}>
                {pl.cta} <ArrowRight size={13} />
              </button>
            </article>
          </Reveal>
        ))}
      </div>
      <Reveal className="mt-10">
        <div className="hm-panel overflow-x-auto scroll-thin">
          <table className="tbl">
            <caption className="sr-only">So sánh các gói</caption>
            <thead>
              <tr>
                <th className="!py-4">So sánh chi tiết</th>
                <th>Free</th>
                <th className="c-lime">Pro</th>
                <th>Max</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE.map(([k, ...v]) => (
                <tr key={k} className="row-h">
                  <td className="c-muted">{k}</td>
                  {v.map((x, i) => (
                    <td key={i} className="f-mono text-[12px]">
                      {x === true ? <Check size={15} className="c-lime" aria-label="Có" /> : x === false ? <span className="c-subtle" aria-label="Không">—</span> : x}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="f-mono text-[10.5px] c-subtle mt-3">Giá chưa gồm VAT. Thanh toán bằng thẻ quốc tế hoặc chuyển khoản. Horsemoon không thu phí giao dịch và không nhận hoa hồng từ công ty chứng khoán.</p>
      </Reveal>
    </section>
  );
}

function FaqSection() {
  const [open, setOpen] = useState(0);
  return (
    <section id="hoi-dap" className="scroll-mt-20 max-w-[1320px] mx-auto px-5 md:px-8 py-20 md:py-28 grid lg:grid-cols-[0.8fr_1.2fr] gap-10">
      <SectionHead eyebrow="06 / HỎI ĐÁP" title="Trước khi bạn bắt đầu." desc="Không thấy câu hỏi của bạn? Gửi cho chúng tôi — phản hồi trong một ngày làm việc." />
      <Reveal>
        <div className="bd-t">
          {FAQS.map(([q, a], i) => {
            const on = open === i;
            return (
              <div key={q} className="bd-b">
                <button className="w-full flex items-center justify-between gap-4 py-5 text-left" aria-expanded={on} aria-controls={`faq-${i}`} onClick={() => setOpen(on ? -1 : i)}>
                  <span className="flex gap-4">
                    <span className="num text-[11px] c-subtle pt-1">{String(i + 1).padStart(2, '0')}</span>
                    <span className={cx('text-[16px] md:text-[17px]', on && 'c-lime')}>{q}</span>
                  </span>
                  {on ? <Minus size={16} className="c-lime shrink-0" /> : <Plus size={16} className="c-muted shrink-0" />}
                </button>
                {on && (
                  <p id={`faq-${i}`} className="pl-[38px] pb-5 text-[14px] c-muted leading-relaxed max-w-[64ch] view-in">{a}</p>
                )}
              </div>
            );
          })}
        </div>
      </Reveal>
    </section>
  );
}

function Landing() {
  const { go } = useApp();
  const [playSignal, setPlaySignal] = useState(0);
  const play = () => {
    scrollToId('phim');
    setTimeout(() => setPlaySignal((x) => x + 1), prefersReduced() ? 0 : 450);
  };
  const ssi = STOCK_MAP.SSI;
  const radarTop = [...STOCKS].sort((a, b) => b.early - a.early).slice(0, 5);
  return (
    <div className="relative z-[2]">
      <LandingNav onPlay={play} />

      {/* HERO */}
      <section className="relative max-w-[1320px] mx-auto px-5 md:px-8 pt-12 md:pt-20 pb-16 md:pb-24 grid xl:grid-cols-[1fr_1.05fr] gap-12 xl:gap-12 items-center">
        <div>
          <div className="eyebrow view-in">HORSEMOON · PHÂN TÍCH CỔ PHIẾU VIỆT NAM</div>
          <h1 className="f-head mt-6 text-[48px] sm:text-[72px] xl:text-[80px] leading-[0.95] tracking-[-0.075em] view-in">
            Đọc thị trường <span className="c-lime">trước khi</span> nó chạy.
          </h1>
          <p className="mt-7 c-muted text-[16px] md:text-[18px] leading-relaxed max-w-[54ch] view-in">
            Một chuỗi kỷ luật cho nhà đầu tư cá nhân: <span className="c-fg">sóng ngành → cổ phiếu dẫn dắt → điểm mua → kỷ luật</span>. Sáu nhà phân tích chấm điểm, một kết luận rõ ràng, kèm lý do.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3 view-in">
            <button className="btn btn-p !h-12 !px-5 !text-[13px]" onClick={() => go('overview')}>Bắt đầu miễn phí <ArrowRight size={14} /></button>
            <button className="btn btn-s !h-12 !px-5 !text-[13px]" onClick={play}><Play size={14} /> Xem phim 30 giây</button>
          </div>
          <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 f-mono text-[11px] c-subtle">
            <span className="inline-flex items-center gap-1.5"><Check size={12} className="c-lime" /> Miễn phí để bắt đầu · không cần thẻ</span>
            <span className="inline-flex items-center gap-1.5"><ShieldCheck size={12} className="c-lime" /> Không đặt lệnh, không giữ tiền</span>
          </div>
        </div>
        <TraderDesk3D />
      </section>

      <MarketTape />

      {/* STATS */}
      <section className="max-w-[1320px] mx-auto px-5 md:px-8 py-14 grid grid-cols-2 lg:grid-cols-4 gap-px" aria-label="Con số">
        {[
          [fmtInt(TOTAL_TICKERS), 'mã được quét mỗi phiên trên HOSE, HNX, UPCOM'],
          ['6', 'nhà phân tích độc lập cho mỗi mã'],
          ['10', 'nhóm ngành theo dõi trên bản đồ sóng'],
          ['0', 'lệnh được đặt thay bạn — bạn luôn quyết định'],
        ].map(([n, l], i) => (
          <Reveal key={l} delay={i * 80} className="py-5 pr-6 bd-t">
            <div className="f-head text-[44px] md:text-[56px] leading-none tracking-[-0.06em] c-lime">{n}</div>
            <p className="text-[13px] c-muted mt-3 max-w-[26ch]">{l}</p>
          </Reveal>
        ))}
      </section>

      {/* FILM */}
      <section id="phim" className="scroll-mt-20 max-w-[1320px] mx-auto px-5 md:px-8 py-14 md:py-20">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
          <SectionHead eyebrow="01 / PHIM GIỚI THIỆU" title="Ba mươi giây, bốn bước." desc="Cách Horsemoon đi từ một thị trường ồn ào tới một kế hoạch giao dịch cụ thể — với ví dụ thật của SSI phiên 07/11." />
          <Reveal className="f-mono text-[11px] c-subtle">Phím cách: phát / dừng · ← → tua 3 giây</Reveal>
        </div>
        <Reveal>
          <div className="hm-panel hm-glow p-1.5 sm:p-2">
            <MotionFilm playSignal={playSignal} />
          </div>
        </Reveal>
      </section>

      {/* CHAIN */}
      <section id="phuong-phap" className="scroll-mt-20 max-w-[1320px] mx-auto px-5 md:px-8 py-20 md:py-28">
        <SectionHead eyebrow="02 / PHƯƠNG PHÁP" title="Một chuỗi, không phải một chỉ báo." desc="Mỗi quyết định đi qua đủ bốn bước. Bỏ một bước, Horsemoon sẽ nói rõ vì sao chưa nên hành động." />
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 mt-12 bd" style={{ background: 'var(--line)', gap: 1 }}>
          {CHAIN.map((c, i) => (
            <Reveal key={c.n} delay={i * 90} className="bg-ink h-full">
              <button onClick={() => go(c.page, c.page === 'stock' ? 'SSI' : null)} className="group text-left p-6 md:p-7 h-full w-full flex flex-col hv-limebg transition-colors">
                <div className="flex items-center justify-between">
                  <span className="num text-[12px] c-lime">{c.n}</span>
                  <ArrowUpRight size={16} className="c-subtle ghv-lime transition-colors" />
                </div>
                <div className="f-head text-[30px] tracking-[-0.06em] mt-10">{c.k}</div>
                <div className="text-[14px] mt-2">{c.t}</div>
                <p className="text-[13px] c-muted mt-3 leading-relaxed">{c.d}</p>
              </button>
            </Reveal>
          ))}
        </div>
      </section>

      {/* FEATURES */}
      <section id="tinh-nang" className="scroll-mt-20 max-w-[1320px] mx-auto px-5 md:px-8 py-20 md:py-28 bd-t">
        <SectionHead eyebrow="03 / TÍNH NĂNG" title="Mọi thứ cần cho một quyết định, trên một màn hình." desc="Thiết kế như một tờ báo tài chính: dày thông tin nhưng dễ quét, mỗi con số đều có lý do đi kèm." />
        <div className="grid grid-cols-12 gap-3 mt-12">
          <Reveal className="col-span-12 lg:col-span-7 lg:row-span-2">
            <Panel className="h-full" eyebrow="SÓNG NGÀNH" title="Bản đồ xoay vòng ngành" right={<Pill size="sm" color="var(--lime)">RRG</Pill>}>
              <p className="text-[13px] c-muted mb-3 max-w-[56ch]">Mười ngành trên hai trục RS-Ratio và RS-Momentum. Đuôi cho thấy hướng xoay — ngành vừa sang Khởi sóng thường là nơi cơ hội xuất hiện sớm nhất.</p>
              <RRGChart sectors={SECTORS} tail={4} selected="ck" />
            </Panel>
          </Reveal>
          <Reveal className="col-span-12 md:col-span-6 lg:col-span-5" delay={80}>
            <Panel className="h-full" eyebrow="BÀN PHÂN TÍCH" title="Sáu điểm số, một kết luận">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="f-head text-[40px] leading-none tracking-[-0.06em]">SSI</div>
                  <div className="f-mono text-[10.5px] c-subtle mt-1">HOSE · Chứng khoán</div>
                </div>
                <div className="text-right">
                  <VerdictPill v="early" />
                  <div className="mt-2"><ScoreBar value={ssi.conv} label="Điểm hội tụ" /></div>
                </div>
              </div>
              <div className="mt-5 space-y-2">
                {ANALYSTS.map((a, i) => (
                  <div key={a.key} className="grid grid-cols-[1fr_auto] items-center gap-3">
                    <span className="text-[12.5px] c-muted">{a.name}</span>
                    <ScoreBar value={ssi.analysts[i]} size="sm" label={a.name} />
                  </div>
                ))}
              </div>
            </Panel>
          </Reveal>
          <Reveal className="col-span-12 md:col-span-6 lg:col-span-5" delay={140}>
            <Panel className="h-full" eyebrow="RADAR MUA SỚM" title="Gần pivot, chưa ai để ý">
              <table className="tbl">
                <thead><tr><th>Mã</th><th className="r">Cách pivot</th><th className="r">KL</th><th>Early</th></tr></thead>
                <tbody>
                  {radarTop.map((s) => (
                    <tr key={s.t}>
                      <td className="f-mono">{s.t}</td>
                      <td className="r"><Pct v={(s.price / s.pivot - 1) * 100} /></td>
                      <td className="r num c-muted">{s.volX.toFixed(2)}×</td>
                      <td><ScoreBar value={s.early} size="sm" label={`Early ${s.t}`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </Reveal>
          <Reveal className="col-span-12 md:col-span-6 lg:col-span-4">
            <Panel className="h-full" eyebrow="CHIẾN LƯỢC CHỈ SỐ" title="Thị trường cho phép bao nhiêu?">
              <div className="f-head text-[28px] c-lime tracking-[-0.05em]">Uptrend xác nhận</div>
              <div className="h-2.5 bg-panel2 bd mt-3"><div className="h-full bg-lime" style={{ width: '85%' }} /></div>
              <div className="flex justify-between num text-[11px] c-muted mt-1.5"><span>Tỷ trọng cổ phiếu</span><span className="c-lime">85%</span></div>
              <ul className="mt-4 space-y-1.5 text-[12.5px]">
                {[['Chứng khoán', 30], ['Thép & Vật liệu', 20], ['Hóa chất & Phân bón', 15], ['Công nghệ', 15], ['Tiền mặt', 20]].map(([k, v]) => (
                  <li key={k} className="flex justify-between"><span className="c-muted">{k}</span><span className="num">{v}%</span></li>
                ))}
              </ul>
            </Panel>
          </Reveal>
          <Reveal className="col-span-12 md:col-span-6 lg:col-span-4" delay={80}>
            <Panel className="h-full" eyebrow="KẾ HOẠCH GIAO DỊCH" title="Mua ở đâu, sai thì thoát ở đâu">
              <div className="grid grid-cols-2 gap-px bd" style={{ background: 'var(--line)' }}>
                {[['Vùng mua', '33.20–34.85', 'var(--lime)'], ['Dừng lỗ', '32.20', 'var(--coral)'], ['Mục tiêu 1', '41.45', 'var(--foreground)'], ['R:R', '1:2.49', 'var(--mint)']].map(([k, v, c]) => (
                  <div key={k} className="bg-panel p-3">
                    <div className="f-mono text-[9.5px] c-subtle uppercase tracking-[0.1em]">{k}</div>
                    <div className="num text-[17px] mt-1" style={{ color: c }}>{v}</div>
                  </div>
                ))}
              </div>
              <p className="text-[12.5px] c-muted mt-3 leading-relaxed">Luận điểm sai nếu đóng cửa dưới 32.20 — biết trước điều đó là một nửa của kỷ luật.</p>
            </Panel>
          </Reveal>
          <Reveal className="col-span-12 lg:col-span-4" delay={140}>
            <Panel className="h-full" eyebrow="CẢNH BÁO TÍN HIỆU" title="Để tín hiệu tìm bạn">
              <ul className="space-y-2.5">
                {NOTIFS.map((n) => (
                  <li key={n.title} className="flex gap-3">
                    <span className="w-[3px] shrink-0" style={{ background: `var(--${n.tone})` }} aria-hidden />
                    <span className="min-w-0">
                      <span className="text-[13px] block">{n.title}</span>
                      <span className="text-[11.5px] c-muted">{n.body}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-1.5 mt-4">
                {ALL_CHANNELS.map((c) => <Pill key={c} size="sm">{c}</Pill>)}
              </div>
            </Panel>
          </Reveal>
        </div>
      </section>

      {/* PERSONAS */}
      <section className="max-w-[1320px] mx-auto px-5 md:px-8 py-20 md:py-28 bd-t">
        <SectionHead eyebrow="04 / DÀNH CHO AI" title="Bình tĩnh, kỷ luật, đủ nhanh." />
        <div className="grid md:grid-cols-3 gap-3 mt-12">
          {PERSONAS.map((x, i) => {
            const Icon = x.icon;
            return (
              <Reveal key={x.tag} delay={i * 90} className="h-full">
                <article className="hm-panel p-6 h-full flex flex-col">
                  <div className="flex items-center justify-between">
                    <span className="eyebrow">{x.tag}</span>
                    <Icon size={16} className="c-lime" aria-hidden />
                  </div>
                  <h3 className="f-head text-[24px] tracking-[-0.05em] mt-8 leading-tight">{x.title}</h3>
                  <p className="text-[13.5px] c-muted mt-3 leading-relaxed flex-1">{x.text}</p>
                  <div className="f-mono text-[11px] c-lime mt-6 pt-4 bd-t">{x.time}</div>
                </article>
              </Reveal>
            );
          })}
        </div>
      </section>

      <div className="bd-t"><PricingSection /></div>
      <div className="bd-t"><FaqSection /></div>

      {/* CTA */}
      <section id="lien-he" className="scroll-mt-20 max-w-[1320px] mx-auto px-5 md:px-8 pb-20">
        <Reveal>
          <div className="relative overflow-hidden p-8 sm:p-14 lg:p-20" style={{ background: BRAND.coral, color: BRAND.ink }}>
            <div aria-hidden className="absolute -right-24 -top-24 w-[420px] h-[420px]" style={{ border: '1px solid rgba(7,17,13,.18)', boxShadow: '0 0 0 70px rgba(7,17,13,.035), 0 0 0 140px rgba(7,17,13,.035)' }} />
            <div aria-hidden className="absolute right-[18%] bottom-10 w-20 h-20" style={{ background: BRAND.lime }} />
            <div className="relative f-mono text-[10px] tracking-[0.17em]" style={{ color: 'rgba(7,17,13,.7)' }}>HORSEMOON / BẮT ĐẦU</div>
            <h2 className="relative f-head mt-6 text-[40px] sm:text-[64px] xl:text-[84px] leading-[0.98] tracking-[-0.075em] max-w-[14ch]">Đừng chỉ theo dõi nhịp thị trường.</h2>
            <p className="relative mt-5 text-[16px] max-w-[44ch]" style={{ color: 'rgba(7,17,13,.8)' }}>Bắt nhịp nó — với một phương pháp bạn hiểu và một kế hoạch bạn tin.</p>
            <div className="relative mt-9 flex flex-wrap items-center gap-4">
              <button className="btn !h-12 !px-5 !text-[13px]" style={{ background: BRAND.ink, color: BRAND.paper }} onClick={() => go('overview')}>Tạo tài khoản miễn phí <ArrowUpRight size={14} style={{ color: BRAND.lime }} /></button>
              <span className="f-mono text-[11px]" style={{ color: 'rgba(7,17,13,.7)' }}>Miễn phí để bắt đầu · Không cần thẻ</span>
            </div>
          </div>
        </Reveal>
      </section>

      {/* FOOTER */}
      <footer className="bd-t">
        <div className="max-w-[1320px] mx-auto px-5 md:px-8 py-12 grid md:grid-cols-[1.4fr_1fr_1fr_1fr] gap-8">
          <div>
            <Logo />
            <p className="text-[13px] c-muted mt-4 max-w-[36ch] leading-relaxed">Terminal phân tích cổ phiếu Việt Nam theo chuỗi sóng ngành → cổ phiếu dẫn dắt → điểm mua → kỷ luật.</p>
          </div>
          {[
            ['Sản phẩm', [['Tổng quan', () => go('overview')], ['Sóng ngành', () => go('sectors')], ['Bàn phân tích', () => go('desk')], ['Bảng giá', () => scrollToId('bang-gia')]]],
            ['Tài nguyên', [['Phim giới thiệu', () => scrollToId('phim')], ['Phương pháp', () => scrollToId('phuong-phap')], ['Hỏi đáp', () => scrollToId('hoi-dap')], ['Design System', () => go('design')]]],
            ['Pháp lý', [['Điều khoản sử dụng', null], ['Chính sách bảo mật', null], ['Miễn trừ trách nhiệm', null]]],
          ].map(([h, ls]) => (
            <div key={h}>
              <div className="f-mono text-[10px] tracking-[0.15em] c-subtle uppercase">{h}</div>
              <ul className="mt-4 space-y-2.5">
                {ls.map(([l, fn]) => (
                  <li key={l}><button onClick={fn || undefined} className="text-[13px] c-muted hv-lime transition-colors">{l}</button></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="max-w-[1320px] mx-auto px-5 md:px-8 py-5 bd-t flex flex-col md:flex-row gap-2 justify-between f-mono text-[10.5px] c-subtle">
          <span>Không phải khuyến nghị đầu tư. Horsemoon là công cụ phân tích — không phải công ty chứng khoán, không đặt lệnh, không giữ tiền.</span>
          <span>© 2026 Horsemoon</span>
        </div>
      </footer>
    </div>
  );
}

/* ==========================================================================
   APP SHELL
   ========================================================================== */
function AppShell() {
  const [tier, setTier] = useState('free');
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('hm-theme') || 'dark';
    } catch {
      return 'dark';
    }
  });
  Object.assign(T, theme === 'light' ? T_LIGHT : T_DARK);
  useEffect(() => {
    try {
      localStorage.setItem('hm-theme', theme);
    } catch {}
    document.querySelector("meta[name='theme-color']")?.setAttribute('content', T.background);
  }, [theme]);
  const toggleTheme = useCallback(() => setTheme((x) => (x === 'light' ? 'dark' : 'light')), []);
  const [fresh, setFresh] = useState('realtime');
  const [route, setRoute] = useState({ page: 'landing', param: null });
  const [loading, setLoading] = useState(false);
  const [palette, setPalette] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [watch, setWatch] = useState(['SSI', 'HPG', 'DCM', 'FPT']);
  const [newsError, setNewsError] = useState(false);
  const [aiThreads, setAiThreads] = useState(AI_THREADS_INIT);
  const [aiUsed, setAiUsed] = useState(3);
  const [agents, setAgents] = useState(AGENTS_INIT);
  const [agentRuns, setAgentRuns] = useState(RUNS_INIT);
  const [tick, setTick] = useState(0);
  const [secs, setSecs] = useState(14 * 3600 + 12 * 60 + 3);
  const [live, setLive] = useState(() => Object.fromEntries(STOCKS.map((s) => [s.t, { p: s.price, c: s.chg }])));
  const mainRef = useRef(null);
  useBrandHead();

  const freshEff = fresh === 'realtime' && tier === 'free' ? 'delayed15' : fresh;
  const session = fresh === 'closed' ? 'closed' : 'live';
  const streaming = freshEff === 'realtime';

  // Simulated real-time feed (Pro: 3s, Max: 1.5s). Free / delayed / closed → frozen.
  useEffect(() => {
    if (!streaming) return;
    const iv = setInterval(() => {
      setTick((t) => t + 1);
      setSecs((s) => s + (tier === 'max' ? 2 : 3));
      setLive((prev) => {
        const next = { ...prev };
        for (let k = 0; k < 7; k++) {
          const s = STOCKS[Math.floor(Math.random() * STOCKS.length)];
          const ref = s.price / (1 + s.chg / 100);
          const tickSz = prev[s.t].p >= 50 ? 0.1 : 0.05;
          const p = clamp(+(prev[s.t].p + (Math.random() < 0.5 ? -tickSz : tickSz)).toFixed(2), +(ref * 0.93).toFixed(2), +(ref * 1.07).toFixed(2));
          next[s.t] = { p, c: (p / ref - 1) * 100 };
        }
        return next;
      });
    }, tier === 'max' ? 1500 : 3000);
    return () => clearInterval(iv);
  }, [streaming, tier]);

  const go = useCallback((page, param = null) => {
    setRoute({ page, param });
    setLoading(true);
    setTimeout(() => setLoading(false), 280);
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, []);
  const toggleWatch = useCallback((t) => setWatch((w) => (w.includes(t) ? w.filter((x) => x !== t) : [...w, t])), []);

  useEffect(() => {
    const k = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const clock = useMemo(() => {
    if (fresh === 'closed') return '14:46:03 · 06/11';
    const s = freshEff === 'delayed15' ? secs - 900 : freshEff === 'delayed' ? secs - 120 : secs;
    const hh = String(Math.floor(s / 3600)).padStart(2, '0');
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }, [secs, fresh, freshEff]);

  const ctx = { tier, setTier, fresh, setFresh, freshEff, session, page: route.page, param: route.param, go, live, watch, toggleWatch, newsError, setNewsError, openPalette: () => setPalette(true), clock, tick, theme, setTheme, toggleTheme, aiThreads, setAiThreads, aiUsed, setAiUsed, agents, setAgents, agentRuns, setAgentRuns };

  const pages = { overview: Overview, sectors: SectorWaves, desk: AnalysisDesk, stock: StockDetail, watchlist: Watchlist, design: DesignSystem, ai: AIChat, agents: AgentsPage, compare: ComparePage, strategy: StrategyPage, macro: MacroPage, radar: RadarPage, screener: CustomScreener, 'scr-perf': PerfPage, 'scr-acc': AccPage, 'scr-bounce': BouncePage, board: BoardPage, portfolio: PortfolioPage, journal: JournalPage, alerts: AlertsPage, settings: SettingsPage };
  const Page = pages[route.page];

  return (
    <AppCtx.Provider value={ctx}>
      <div className="hm" data-theme={theme}>
        <style>{GLOBAL_CSS}</style>
        <div className="grain" aria-hidden />
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] btn btn-p">Bỏ qua tới nội dung</a>
        {route.page === 'landing' ? (
          <Landing />
        ) : (
        <>
        <Sidebar />
        <div className="md:pl-[232px] relative z-[2]">
          <Topbar />
          {fresh === 'down' && (
            <div role="alert" className="px-4 md:px-6 py-2 bd-b flex items-center gap-2 text-[12.5px]" style={{ background: mix(T.coral, 8) }}>
              <AlertTriangle size={13} className="c-coral" />
              <span>Nguồn giá đang bảo trì — số liệu hiển thị là giá gần nhất lúc 14:09. Phân tích và kế hoạch vẫn dùng được.</span>
            </div>
          )}
          <main id="main" ref={mainRef} tabIndex={-1} className="px-4 md:px-6 xl:px-8 pt-6 md:pt-9 pb-[88px] md:pb-8 max-w-[1520px] mx-auto">
            <div key={route.page + (route.param || '')} className="view-in">{loading ? <PageSkeleton /> : Page ? <Page /> : <Placeholder id={route.page} />}</div>
            <Footer />
          </main>
        </div>
        <MobileTabBar onMore={() => setDrawer(true)} />
        <Drawer open={drawer} onClose={() => setDrawer(false)} />
        </>
        )}
        <CommandPalette open={palette} onClose={() => setPalette(false)} />
      </div>
    </AppCtx.Provider>
  );
}

export default function HorseMoon() {
  return <AppShell />;
}
