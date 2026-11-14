/**
 * Biểu đồ: any symbol on TradingView Lightweight Charts (Apache 2.0, attribution kept).
 * 1H comes from hourly bars (4H built from them), 1D/1W/1M from daily bars; open to every tier.
 * Overlays SMA20/50, BB(20,2), SAR(0.02,0.2); panes RSI(14), MCDX. Colours: presets plus
 * per-element overrides saved in this browser. The library touches `window`, so it is
 * imported inside useEffect.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { RotateCcw, Search, Settings2 } from 'lucide-react'
import { EmptyState, PageTitle, Panel, Skeleton, Switch, Input } from '../../components/ui'
import { cx } from '../../lib/format'
import { useT } from '../../lib/i18n'
import { getBars, searchSymbols } from '../../lib/market/api'
import { bollinger, mcdx, parabolicSar } from '../../lib/market/indicators'
import { rsi, sma } from '../../lib/market/synthetic'
import type { Bar, SymbolHit } from '../../lib/market/types'
import {
  COLOR_LABELS,
  PRESETS,
  loadColors,
  saveColors,
  type ChartColors,
  type PresetId,
  type SavedColors,
} from './chart-theme'
import { TFS, barTime, isHourly, resample, type TF } from './timeframes'

type Ind = 'sma' | 'bb' | 'sar' | 'rsi' | 'mcdx'
const INDS: { k: Ind; l: string }[] = [
  { k: 'sma', l: 'SMA 20/50' },
  { k: 'bb', l: 'BB (20, 2)' },
  { k: 'sar', l: 'SAR' },
  { k: 'rsi', l: 'RSI (14)' },
  { k: 'mcdx', l: 'MCDX' },
]

type Intra = { status: 'idle' | 'loading' | 'ready' | 'error'; bars: Bar[] }

export function ChartPage({
  symbol,
  bars: daily,
  tf,
}: {
  symbol: string
  bars: Bar[] | null
  tf: TF
}) {
  const t = useT()
  const navigate = useNavigate()
  const [on, setOn] = useState<Record<Ind, boolean>>({
    sma: true,
    bb: true,
    sar: false,
    rsi: true,
    mcdx: true,
  })
  const [theme, setTheme] = useState<SavedColors>({
    preset: 'tradingview',
    colors: PRESETS.tradingview.colors,
  })
  // localStorage only exists in the browser: read after mount so SSR markup matches
  useEffect(() => setTheme(loadColors()), [])
  const updateTheme = (v: SavedColors) => {
    setTheme(v)
    saveColors(v)
  }
  // dragging a colour picker fires on every move: rebuild the chart only once it settles
  const [chartTheme, setChartTheme] = useState(theme)
  useEffect(() => {
    const id = setTimeout(() => setChartTheme(theme), 150)
    return () => clearTimeout(id)
  }, [theme])

  const [intra, setIntra] = useState<Intra>({ status: 'idle', bars: [] })
  const intraday = isHourly(tf)
  useEffect(() => {
    if (!intraday || intra.status !== 'idle') return
    setIntra({ status: 'loading', bars: [] })
    getBars({ data: { symbol, tf: '1H' } })
      .then((r) => setIntra({ status: 'ready', bars: r.data }))
      .catch((e) => {
        console.warn(`chart: 1H bars ${symbol} failed`, e)
        setIntra({ status: 'error', bars: [] })
      })
  }, [intraday, intra.status, symbol])

  const shown = useMemo(
    () => resample(intraday ? intra.bars : (daily ?? []), tf),
    [tf, intraday, intra.bars, daily],
  )

  const setTf = (v: TF) => {
    // picking an hourly timeframe again after a failed load retries it
    if (isHourly(v) && intra.status === 'error') setIntra({ status: 'idle', bars: [] })
    navigate({ to: '/dashboard/chart', search: { symbol, tf: v }, replace: true })
  }

  const box = useRef<HTMLDivElement>(null)
  const range = useRef<{ from: number; to: number } | null>(null)
  // a new timeframe starts at its latest bars
  useEffect(() => {
    range.current = null
  }, [tf])

  useEffect(() => {
    if (!box.current || !shown.length) return
    const bars = shown
    const col = chartTheme.colors
    let dispose = () => {}
    let alive = true
    import('lightweight-charts').then((lw) => {
      if (!alive || !box.current) return
      const chart = lw.createChart(box.current, {
        autoSize: true,
        layout: {
          background: { color: col.bg },
          textColor: col.text,
          panes: { separatorColor: col.grid },
        },
        grid: { vertLines: { color: col.grid }, horzLines: { color: col.grid } },
        rightPriceScale: { borderVisible: false },
        timeScale: { borderVisible: false, timeVisible: intraday, secondsVisible: false },
      })
      // business-day strings for daily, VN-shifted unix seconds for intraday
      const time = bars.map(barTime) as never[]
      const c = bars.map((b) => b.c)
      const line = (vals: (number | null)[]) =>
        vals.flatMap((v, i) => (v == null ? [] : [{ time: time[i], value: v }]))
      const addLine = (vals: (number | null)[], color: string, pane = 0, opts = {}) =>
        chart
          .addSeries(
            lw.LineSeries,
            { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, ...opts },
            pane,
          )
          .setData(line(vals))

      chart
        .addSeries(lw.CandlestickSeries, {
          upColor: col.up,
          downColor: col.down,
          wickUpColor: col.up,
          wickDownColor: col.down,
          borderVisible: false,
        })
        .setData(
          bars.map((b, i) => ({ time: time[i], open: b.o, high: b.h, low: b.l, close: b.c })),
        )
      const vol = chart.addSeries(lw.HistogramSeries, {
        priceScaleId: 'vol',
        priceFormat: { type: 'volume' },
        lastValueVisible: false,
        priceLineVisible: false,
      })
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } })
      vol.setData(
        bars.map((b, i) => ({
          time: time[i],
          value: b.v,
          color: (b.c >= b.o ? col.up : col.down) + '66',
        })),
      )

      if (on.sma) {
        addLine(sma(c, 20), col.sma20)
        addLine(sma(c, 50), col.sma50)
      }
      if (on.bb) {
        const b = bollinger(c)
        addLine(b.upper, col.bb, 0, { lineStyle: lw.LineStyle.Dashed })
        addLine(b.mid, col.bb)
        addLine(b.lower, col.bb, 0, { lineStyle: lw.LineStyle.Dashed })
      }
      if (on.sar) {
        addLine(
          parabolicSar(
            bars.map((b) => b.h),
            bars.map((b) => b.l),
          ),
          col.sar,
          0,
          { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 },
        )
      }
      let pane = 1
      if (on.rsi) {
        const s = chart.addSeries(
          lw.LineSeries,
          { color: col.rsi, lineWidth: 1, priceLineVisible: false },
          pane++,
        )
        s.setData(line(rsi(c, 14)))
        for (const lvl of [70, 30])
          s.createPriceLine({
            price: lvl,
            color: col.text + '55',
            lineStyle: lw.LineStyle.Dashed,
            axisLabelVisible: false,
          })
      }
      if (on.mcdx) {
        const p = pane++
        const m = mcdx(c)
        const hist = (vals: (number | null)[], color: string) =>
          chart
            .addSeries(
              lw.HistogramSeries,
              { color, priceLineVisible: false, lastValueVisible: false },
              p,
            )
            .setData(line(vals))
        hist(m.retail, col.retail)
        hist(m.hot, col.hot)
        hist(m.banker, col.banker)
      }
      // stretch factors survive autoSize resizes (fixed heights get reset): main 4 : sub-pane 1
      chart.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 4))
      // a rebuild (indicator or colour change) keeps the user's zoom/scroll
      chart
        .timeScale()
        .setVisibleLogicalRange(
          range.current ?? { from: Math.max(0, bars.length - 180), to: bars.length + 3 },
        )
      dispose = () => {
        range.current = chart.timeScale().getVisibleLogicalRange()
        chart.remove()
      }
    })
    return () => {
      alive = false
      dispose()
    }
  }, [shown, on, chartTheme, tf])

  const loading = intraday && (intra.status === 'idle' || intra.status === 'loading')

  return (
    <div>
      <PageTitle
        eyebrow={t('CƠ HỘI · BIỂU ĐỒ')}
        title={symbol}
        desc={t('Biểu đồ nến với SMA, Bollinger Bands, Parabolic SAR, RSI và MCDX.')}
        right={<SymbolPicker tf={tf} />}
      />
      <Panel noPad>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--border)] px-3 py-2">
          <div
            role="toolbar"
            aria-label={t('Khung thời gian')}
            className="flex items-center gap-0.5"
          >
            {TFS.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={tf === v}
                onClick={() => setTf(v)}
                className={cx(
                  'f-mono px-2 py-1 text-[12px]',
                  tf === v
                    ? 'c-lime bg-[rgba(var(--hl),.08)]'
                    : 'c-muted hover:text-[var(--foreground)]',
                )}
              >
                {v}
              </button>
            ))}
          </div>
          <span className="h-5 w-px bg-[var(--border)]" aria-hidden />
          <div className="flex flex-wrap items-center gap-4">
            {INDS.map((i) => (
              <label key={i.k} className="flex items-center gap-2 text-[13px]">
                <Switch
                  on={on[i.k]}
                  label={i.l}
                  onChange={(v) => setOn((o) => ({ ...o, [i.k]: v }))}
                />
                {i.l}
              </label>
            ))}
          </div>
          <div className="ml-auto">
            <ColorSettings value={theme} onChange={updateTheme} />
          </div>
        </div>
        {loading ? (
          <div className="p-5">
            <Skeleton className="h-[600px] w-full" />
          </div>
        ) : shown.length ? (
          <div
            ref={box}
            className="w-full"
            style={{ height: 640 }}
            aria-label={t('Biểu đồ') + ' ' + symbol + ' ' + tf}
          />
        ) : (
          <div className="p-5">
            <EmptyState
              kind="bars"
              title={
                intraday && intra.status === 'error'
                  ? t('Không tải được nến giờ. Bấm lại khung thời gian để thử lại.')
                  : t('Chưa có dữ liệu giá cho mã này')
              }
            />
          </div>
        )}
        {on.mcdx && shown.length ? (
          <p className="px-4 pb-3 pt-2 text-[12px] c-muted">
            {t('MCDX: đỏ = Banker (cá mập), vàng = Hot money, xanh = Retail (nhỏ lẻ).')}
          </p>
        ) : null}
      </Panel>
    </div>
  )
}

/** ⚙ panel: pick a preset, then override any single colour. */
function ColorSettings({
  value,
  onChange,
}: {
  value: SavedColors
  onChange: (v: SavedColors) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const pick = (p: PresetId) => onChange({ preset: p, colors: { ...PRESETS[p].colors } })
  const set = (k: keyof ChartColors, v: string) =>
    onChange({ ...value, colors: { ...value.colors, [k]: v } })

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={t('Màu biểu đồ')}
        title={t('Màu biểu đồ')}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 px-2 py-1 text-[12px] c-muted hover:text-[var(--foreground)]"
      >
        <Settings2 className="h-4 w-4" aria-hidden />
        {t('Màu')}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t('Màu biểu đồ')}
          className="hm-panel absolute right-0 z-30 mt-1 w-[300px] p-4"
        >
          <div className="eyebrow">{t('Bộ màu')}</div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {(Object.keys(PRESETS) as PresetId[]).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={value.preset === p}
                onClick={() => pick(p)}
                className={cx(
                  'bd flex items-center gap-2 px-2 py-1.5 text-left text-[12px]',
                  value.preset === p && 'c-lime',
                )}
                style={value.preset === p ? { borderColor: 'var(--lime)' } : undefined}
              >
                <span className="flex" aria-hidden>
                  {(['bg', 'up', 'down'] as const).map((k) => (
                    <span
                      key={k}
                      className="h-3 w-3"
                      style={{ background: PRESETS[p].colors[k] }}
                    />
                  ))}
                </span>
                {t(PRESETS[p].label)}
              </button>
            ))}
          </div>
          <div className="eyebrow mt-4 flex items-center justify-between">
            {t('Tuỳ chỉnh')}
            <button
              type="button"
              onClick={() => pick(value.preset)}
              className="flex items-center gap-1 normal-case c-muted hover:text-[var(--foreground)]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden />
              {t('Về mặc định')}
            </button>
          </div>
          <div className="mt-2 grid max-h-[300px] grid-cols-1 gap-1 overflow-y-auto">
            {(Object.keys(COLOR_LABELS) as (keyof ChartColors)[]).map((k) => (
              <label key={k} className="flex items-center justify-between gap-3 text-[12px]">
                <span>{t(COLOR_LABELS[k])}</span>
                <span className="flex items-center gap-2">
                  <span className="f-mono c-muted">{value.colors[k]}</span>
                  <input
                    type="color"
                    value={value.colors[k]}
                    onChange={(e) => set(k, e.target.value)}
                    className="h-6 w-8 cursor-pointer border-0 bg-transparent p-0"
                  />
                </span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SymbolPicker({ tf }: { tf: TF }) {
  const t = useT()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SymbolHit[]>([])
  useEffect(() => {
    const n = q.trim()
    if (!n) return setHits([])
    let alive = true
    const id = setTimeout(() => {
      searchSymbols({ data: { q: n, limit: 8 } })
        .then((r) => alive && setHits(r))
        .catch(() => alive && setHits([]))
    }, 120)
    return () => {
      alive = false
      clearTimeout(id)
    }
  }, [q])
  const go = (s: string) => {
    setQ('')
    navigate({ to: '/dashboard/chart', search: { symbol: s.toUpperCase(), tf } })
  }
  return (
    <div className="relative w-[260px]">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 c-muted" />
      <Input
        className="w-full pl-9"
        placeholder={t('Nhập mã, ví dụ FPT')}
        aria-label={t('Tìm mã')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (hits[0] || /^[A-Za-z0-9]{3,10}$/.test(q.trim())))
            go(hits[0]?.symbol ?? q.trim())
        }}
      />
      {hits.length > 0 && (
        <ul className="hm-panel absolute right-0 z-20 mt-1 w-full">
          {hits.map((h) => (
            <li key={h.symbol}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-[rgba(var(--hl),.06)]"
                onClick={() => go(h.symbol)}
              >
                <span className="f-mono w-12 c-lime">{h.symbol}</span>
                <span className="truncate c-muted">{h.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
