/** Chart colour presets and the viewer's saved choice (localStorage; per browser). */

export interface ChartColors {
  up: string
  down: string
  bg: string
  grid: string
  text: string
  sma20: string
  sma50: string
  bb: string
  sar: string
  rsi: string
  banker: string
  hot: string
  retail: string
}

export const COLOR_LABELS: Record<keyof ChartColors, string> = {
  up: 'Nến tăng',
  down: 'Nến giảm',
  bg: 'Nền',
  grid: 'Lưới',
  text: 'Chữ',
  sma20: 'SMA 20',
  sma50: 'SMA 50',
  bb: 'Bollinger Bands',
  sar: 'Parabolic SAR',
  rsi: 'RSI',
  banker: 'MCDX Banker',
  hot: 'MCDX Hot money',
  retail: 'MCDX Retail',
}

export type PresetId = 'tradingview' | 'horsemoon' | 'vnboard' | 'mono'

export const PRESETS: Record<PresetId, { label: string; colors: ChartColors }> = {
  tradingview: {
    label: 'TradingView',
    colors: {
      up: '#26a69a',
      down: '#ef5350',
      bg: '#ffffff',
      grid: '#f0f3fa',
      text: '#131722',
      sma20: '#2962ff',
      sma50: '#ff6d00',
      bb: '#2196f3',
      sar: '#131722',
      rsi: '#7e57c2',
      banker: '#ef5350',
      hot: '#fbc02d',
      retail: '#26a69a',
    },
  },
  horsemoon: {
    label: 'Horsemoon',
    colors: {
      up: '#8fe8bd',
      down: '#ff7355',
      bg: '#0e1210',
      grid: '#1c231f',
      text: '#eff5e9',
      sma20: '#c8f169',
      sma50: '#6fc3ff',
      bb: '#f6c76d',
      sar: '#eff5e9',
      rsi: '#b49cff',
      banker: '#ff7355',
      hot: '#f6c76d',
      retail: '#8fe8bd',
    },
  },
  vnboard: {
    label: 'Bảng giá VN',
    colors: {
      up: '#00c853',
      down: '#ff1744',
      bg: '#0b0b0f',
      grid: '#1d1d26',
      text: '#e0e0e0',
      sma20: '#ffd600',
      sma50: '#00b8d4',
      bb: '#d500f9',
      sar: '#ffffff',
      rsi: '#ffd600',
      banker: '#ff1744',
      hot: '#ffd600',
      retail: '#00c853',
    },
  },
  mono: {
    label: 'Đơn sắc',
    colors: {
      up: '#2b2b2b',
      down: '#9e9e9e',
      bg: '#ffffff',
      grid: '#eeeeee',
      text: '#1a1a1a',
      sma20: '#555555',
      sma50: '#999999',
      bb: '#bdbdbd',
      sar: '#1a1a1a',
      rsi: '#424242',
      banker: '#212121',
      hot: '#757575',
      retail: '#e0e0e0',
    },
  },
}

export interface SavedColors {
  preset: PresetId
  colors: ChartColors
}

const KEY = 'hm-chart-colors'
const HEX = /^#[0-9a-f]{6}$/i
const DEFAULT: PresetId = 'tradingview'

/** Saved preset + overrides; anything invalid falls back to the preset's value. */
export function loadColors(): SavedColors {
  let raw: unknown = null
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    raw = null
  }
  const r = (raw && typeof raw === 'object' ? raw : {}) as {
    preset?: unknown
    colors?: Record<string, unknown>
  }
  const preset =
    typeof r.preset === 'string' && r.preset in PRESETS ? (r.preset as PresetId) : DEFAULT
  const colors = { ...PRESETS[preset].colors }
  for (const k of Object.keys(colors) as (keyof ChartColors)[]) {
    const v = r.colors?.[k]
    if (typeof v === 'string' && HEX.test(v)) colors[k] = v
  }
  return { preset, colors }
}

export function saveColors(v: SavedColors) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v))
  } catch {
    // private window / blocked storage: the choice just isn't remembered
  }
}
