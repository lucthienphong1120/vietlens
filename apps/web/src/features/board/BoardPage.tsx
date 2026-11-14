/**
 * Bảng giá (prototype §7.8.5 `BoardPage`) on real data: rows from the gateway board
 * (mkt.quotes_snapshot via `getBoard`, shaped by tier), live updates from the WS hub
 * (`useLiveQuotes`). Max sees the book (HOSE 3 levels, HNX/UPCOM 10); Pro sees live
 * prices without it; Free sees 15-minute-delayed prices. "Yên tĩnh" (default) colours
 * only the matched-price columns and flashes on real changes; "Đầy đủ" applies the
 * Vietnamese board colour convention everywhere.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Search, Star } from 'lucide-react'
import {
  EmptyState,
  ErrorState,
  Flash,
  Freshness,
  Locked,
  PageTitle,
  Panel,
  Pct,
  Segmented,
  Tabs,
  Input,
} from '../../components/ui'
import { SESSIONS, freshnessLabel } from '../../lib/domain'
import { MINUS, cx, fmtIdx, fmtInt, fmtP, fmtPct, norm } from '../../lib/format'
import { useHm } from '../../lib/hm-state'
import { useI18n } from '../../lib/i18n'
import { getBoard } from '../../lib/live/api'
import { useLiveClient, useLiveIndices, useLiveQuotes } from '../../lib/live/hooks'
import type { BoardPage as BoardData } from '../../lib/live/live.server'
import { vnDay, type IndexWire } from '../../lib/live/wire'
import {
  boardRowFromWire,
  depthOf,
  mergeLive,
  pxColor,
  type BoardRow,
  type BookLevel,
} from './board'

type Tab = 'vn30' | 'HOSE' | 'HNX' | 'UPCOM' | 'watch'
type Sort = 'az' | 'chg' | 'vol'
type Tone = 'quiet' | 'full'

const BOARD_TABS: { v: Tab; l: string }[] = [
  { v: 'vn30', l: 'VN30' },
  { v: 'HOSE', l: 'HOSE' },
  { v: 'HNX', l: 'HNX' },
  { v: 'UPCOM', l: 'UPCOM' },
  { v: 'watch', l: 'Watchlist' },
]
const INDEX_LABEL: Record<string, string> = {
  VNINDEX: 'VN-Index',
  VN30: 'VN30',
  HNXINDEX: 'HNX-Index',
  HNX30: 'HNX30',
  UPCOMINDEX: 'UPCoM',
}

const MATCH_BG = { background: 'var(--panel-2)' }
const fmtVol = (v: number) => (v ? fmtInt(v / 10) : '')

function queryFor(tab: Tab, watch: string[]) {
  if (tab === 'vn30') return { basket: 'vn30' as const }
  if (tab === 'watch') return watch.length ? { symbols: watch.slice(0, 200) } : null
  return { exchange: tab }
}

export function BoardPage({ initial }: { initial: BoardData }) {
  const { t, lang } = useI18n()
  const { tier, watch, toggleWatch, session } = useHm()
  const client = useLiveClient()
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>('vn30')
  const [data, setData] = useState<BoardData | null>(initial)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [q, setQ] = useState('')
  const [tone, setTone] = useState<Tone>('quiet')
  const [sort, setSort] = useState<Sort>('az')

  // VN30 comes from the loader; other tabs load on demand (tier is applied on the server).
  const watchKey = watch.join(',')
  const shown = useRef('vn30|' + watchKey) // board currently on screen
  useEffect(() => {
    if (tab === 'vn30' && reload === 0) {
      setData(initial)
      setFailed(false)
      shown.current = `vn30|${watchKey}`
      return
    }
    const query = queryFor(tab, watchKey ? watchKey.split(',') : [])
    if (!query) {
      setData({ ...initial, rows: [] })
      return
    }
    // Same board again (Free's minute refresh, retry): keep the rows on screen and
    // swap them only on success. A different tab shows the loading row.
    const key = `${tab}|${watchKey}`
    const refresh = shown.current === key
    let alive = true
    if (!refresh) {
      shown.current = '' // nothing on screen until this board arrives
      setData(null)
      setFailed(false)
    }
    getBoard({ data: query })
      .then((d) => {
        if (!alive) return
        shown.current = key
        setData(d)
        setFailed(false)
      })
      .catch((e) => {
        if (!alive) return
        if (refresh) console.warn('board refresh failed; keeping the last rows', e)
        else setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [tab, watchKey, reload, initial])

  // Tiers without push (Free) re-read the delayed board every minute while the market is open.
  const sessionLive = SESSIONS[session].live
  useEffect(() => {
    if (!sessionLive || !client || client.hello?.live !== false) return
    const iv = setInterval(() => setReload((r) => r + 1), 60_000)
    return () => clearInterval(iv)
  }, [sessionLive, client, client?.hello?.live])

  const base = useMemo(() => (data?.rows ?? []).map(boardRowFromWire), [data])
  const live = useLiveQuotes(useMemo(() => base.map((r) => r.symbol), [base]))
  const liveIdx = useLiveIndices()
  const n = norm(q.trim())
  const rows = base
    .map((r) => (live[r.symbol] ? mergeLive(r, live[r.symbol]) : r))
    .filter((r) => !n || norm(r.symbol).includes(n))
  rows.sort((a, b) =>
    sort === 'az' ? a.symbol.localeCompare(b.symbol) : sort === 'chg' ? b.c - a.c : b.vol - a.vol,
  )
  const indices: IndexWire[] = (data?.indices ?? initial.indices).map((ix) => ({
    ...ix,
    ...liveIdx[ix.c],
  }))

  // The book is shown only for tiers with price_board.depth (the gateway decides and strips it otherwise).
  const hasBook = (data ?? initial).depth
  const depth = tab === 'HNX' || tab === 'UPCOM' ? 10 : 3
  const quiet = tone === 'quiet'
  const pc = (v: number | null, b: BoardRow) => (quiet ? 'var(--foreground)' : pxColor(v, b))
  const vc = quiet ? 'var(--muted-foreground)' : 'var(--foreground)'
  const up = rows.filter((r) => r.c > 0).length
  const dn = rows.filter((r) => r.c < 0).length
  const meta = data?.meta ?? initial.meta
  const closedAt = vnDay(meta.asOf) || undefined
  const open = (symbol: string) =>
    void navigate({ to: '/dashboard/stocks/$symbol', params: { symbol: symbol.toLowerCase() } })
  const cell = (key: string, v: ReactNode, color: string, extra?: string) => (
    <td key={key} className={cx('r num !py-2', extra)} style={{ color }}>
      {v}
    </td>
  )
  const book = (levels: BookLevel[] | null, side: 'b' | 'a', r: BoardRow) => {
    const n = Math.min(depth, depthOf(r.exchange))
    const ls = Array.from({ length: depth }, (_, i) => (i < n ? levels?.[i] : undefined))
    const ordered = side === 'b' ? ls.slice().reverse() : ls
    return ordered.flatMap((x, i) => [
      cell(side + 'p' + i, x ? fmtP(x.p) : '', x ? pc(x.p, r) : vc),
      cell(side + 'v' + i, x ? fmtVol(x.v) : '', vc),
    ])
  }
  const bookHead = (side: 'b' | 'a') => {
    const ks = Array.from({ length: depth }, (_, i) => i + 1)
    const ordered = side === 'b' ? ks.slice().reverse() : ks
    return ordered.flatMap((k, i) => [
      <th key={side + 'hp' + k} className="r">
        {i === 0
          ? `${side === 'b' ? t('Mua') : t('Bán')} ${t('G{k}').replace('{k}', String(k))}`
          : t('G{k}').replace('{k}', String(k))}
      </th>,
      <th key={side + 'hv' + k} className="r">
        {t('KL{k}').replace('{k}', String(k))}
      </th>,
    ])
  }
  const cols = 3 + (hasBook ? depth * 4 : 0) + 3 + 5

  return (
    <>
      <PageTitle
        eyebrow="Bảng giá"
        title={t('Bảng giá yên tĩnh.')}
        desc={t(
          'Chế độ Yên tĩnh chỉ tô màu cột giá khớp và nháy nhẹ khi giá đổi, đủ để theo dõi mà không bị cuốn vào từng tick. Chuyển sang Đầy đủ khi bạn cần đọc sổ lệnh.',
        )}
        right={
          <>
            <Freshness state={meta.freshness} closedAt={closedAt} />
            {tier === 'free' && <span className="f-mono text-micro c-subtle">· Pro: realtime</span>}
          </>
        }
      />
      {indices.length > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {indices.map((ix) => (
            <div key={ix.c} className="hm-panel flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="f-mono text-micro c-subtle">{INDEX_LABEL[ix.c] ?? ix.c}</div>
                <div className="num mt-0.5 text-[17px]">{ix.v ? fmtIdx(ix.v) : '—'}</div>
              </div>
              <div className="text-right">
                <Pct v={ix.pct ?? 0} className="text-[13px]" />
                <div className="f-mono mt-0.5 text-micro c-subtle">
                  {ix.tval ? `${fmtInt(Math.round(ix.tval / 1e9))}${t(' tỷ')}` : ''}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <Panel noPad>
        <div className="flex flex-wrap items-end gap-3 px-4 pt-3 md:px-5">
          <div className="min-w-[280px] flex-1">
            <Tabs<Tab> label={t('Sàn giao dịch')} tabs={BOARD_TABS} value={tab} onChange={setTab} />
          </div>
          <div className="relative w-[160px] pb-2">
            <Search size={13} className="absolute left-2.5 top-[9px] c-subtle" aria-hidden />
            <Input
              className="!h-8 !pl-8 text-[12px]"
              placeholder={t('Lọc mã')}
              value={q}
              onChange={(e) => setQ(e.target.value.toUpperCase())}
              aria-label={t('Lọc mã')}
            />
          </div>
          <div className="pb-2">
            <Segmented<Sort>
              size="sm"
              label={t('Sắp xếp')}
              value={sort}
              onChange={setSort}
              options={[
                { v: 'az', l: 'A–Z' },
                { v: 'chg', l: t('% thay đổi') },
                { v: 'vol', l: t('Khối lượng') },
              ]}
            />
          </div>
          <div className="pb-2">
            <Segmented<Tone>
              size="sm"
              label={t('Màu')}
              value={tone}
              onChange={setTone}
              options={[
                { v: 'quiet', l: t('Yên tĩnh') },
                { v: 'full', l: t('Đầy đủ') },
              ]}
            />
          </div>
        </div>
        {!hasBook && base.length > 0 && (
          <div className="bd-t flex flex-wrap items-center gap-3 px-4 py-2 text-micro c-subtle md:px-5">
            <span>{t('Dư mua/bán theo bước giá (3 bước HOSE, 10 bước HNX/UPCOM)')}</span>
            <Locked plan="max" variant="inline" />
          </div>
        )}
        <div className="scroll-thin bd-t overflow-auto" style={{ maxHeight: 620 }}>
          {failed ? (
            <ErrorState
              text={t('Chưa tải được bảng giá')}
              onRetry={() => setReload((r) => r + 1)}
            />
          ) : (
            <table className="tbl sticky-h text-[13px]">
              <thead>
                <tr>
                  <th className="left-0 z-[3] !sticky">{t('Mã')}</th>
                  <th className="r">{t('TC')}</th>
                  <th className="r">{t('Trần')}</th>
                  <th className="r">{t('Sàn')}</th>
                  {hasBook && bookHead('b')}
                  <th className="r" style={MATCH_BG}>
                    {t('Khớp')}
                  </th>
                  <th className="r" style={MATCH_BG}>
                    {t('KL')}
                  </th>
                  <th className="r" style={MATCH_BG}>
                    +/−
                  </th>
                  {hasBook && bookHead('a')}
                  <th className="r">{t('Tổng KL')}</th>
                  <th className="r">{t('Cao')}</th>
                  <th className="r">{t('Thấp')}</th>
                  <th className="r">{t('NN mua')}</th>
                  <th className="r">{t('NN bán')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const starred = watch.includes(r.symbol)
                  return (
                    <tr
                      key={r.symbol}
                      className="row-h cursor-pointer"
                      tabIndex={0}
                      onClick={() => open(r.symbol)}
                      onKeyDown={(e) => e.key === 'Enter' && open(r.symbol)}
                      aria-label={`${r.symbol} ${t('giá')} ${fmtP(r.p)}, ${fmtPct(r.c)}`}
                    >
                      <td className="bg-panel left-0 z-[1] !sticky !py-2">
                        <span className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleWatch(r.symbol)
                            }}
                            aria-label={
                              starred
                                ? t('Bỏ {s} khỏi watchlist').replace('{s}', r.symbol)
                                : t('Thêm {s} vào watchlist').replace('{s}', r.symbol)
                            }
                            aria-pressed={starred}
                            className="hv-lime"
                            style={{ color: starred ? 'var(--lime)' : 'var(--subtle)' }}
                          >
                            <Star size={12} fill={starred ? 'currentColor' : 'none'} aria-hidden />
                          </button>
                          <span
                            className="f-mono font-medium"
                            style={{ color: quiet ? 'var(--foreground)' : pxColor(r.p, r) }}
                          >
                            {r.symbol}
                          </span>
                        </span>
                      </td>
                      {cell(
                        'ref',
                        r.ref ? fmtP(r.ref) : '—',
                        quiet ? 'var(--muted-foreground)' : 'var(--gold)',
                      )}
                      {cell(
                        'ceil',
                        r.ceil ? fmtP(r.ceil) : '—',
                        quiet ? 'var(--muted-foreground)' : 'var(--mint)',
                      )}
                      {cell(
                        'floor',
                        r.floor ? fmtP(r.floor) : '—',
                        quiet ? 'var(--muted-foreground)' : 'var(--sky)',
                      )}
                      {hasBook && book(r.bids, 'b', r)}
                      <td className="r num !py-2" style={{ ...MATCH_BG, color: pxColor(r.p, r) }}>
                        <Flash value={r.p ?? 0} className="px-1">
                          {fmtP(r.p)}
                        </Flash>
                      </td>
                      <td className="r num !py-2" style={{ ...MATCH_BG, color: vc }}>
                        {fmtVol(r.last)}
                      </td>
                      <td className="r num !py-2" style={{ ...MATCH_BG, color: pxColor(r.p, r) }}>
                        {r.p == null
                          ? ''
                          : `${r.d > 0 ? '+' : r.d < 0 ? MINUS : ''}${Math.abs(r.d).toFixed(2)}`}
                      </td>
                      {hasBook && book(r.asks, 'a', r)}
                      {cell('vol', fmtVol(r.vol), 'var(--foreground)')}
                      {cell('hi', fmtP(r.hi), pc(r.hi, r))}
                      {cell('lo', fmtP(r.lo), pc(r.lo, r))}
                      {cell('fb', fmtVol(r.fb), 'var(--muted-foreground)')}
                      {cell('fs', fmtVol(r.fs), 'var(--muted-foreground)')}
                    </tr>
                  )
                })}
                {data === null && (
                  <tr>
                    <td colSpan={cols} className="!py-6 text-center text-micro c-subtle">
                      {t('Đang tải bảng giá…')}
                    </td>
                  </tr>
                )}
                {data !== null && !rows.length && (
                  <tr>
                    <td colSpan={cols}>
                      <EmptyState
                        title={tab === 'watch' ? t('Watchlist đang trống') : t('Không có mã nào')}
                        desc={
                          tab === 'watch'
                            ? t('Bấm ngôi sao ở bất kỳ bảng nào để thêm mã.')
                            : t('Thử xoá ô lọc mã.')
                        }
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
        <div className="f-mono bd-t flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-micro c-subtle md:px-5">
          <span>
            {rows.length} {t('mã')} ·{' '}
            <span className="c-lime">
              {up} {t('tăng')}
            </span>{' '}
            ·{' '}
            <span className="c-coral">
              {dn} {t('giảm')}
            </span>
          </span>
          <span>
            <span className="c-gold">■</span> {t('Tham chiếu')}
          </span>
          <span>
            <span className="c-mint">■</span> {t('Trần')}
          </span>
          <span>
            <span className="c-sky">■</span> {t('Sàn')}
          </span>
          <span className="ml-auto">
            {t('KL đơn vị 10 cp · Giá nghìn ₫')} · {t('Nguồn DNSE')} ·{' '}
            {t(freshnessLabel(meta.freshness, { closedAt, en: lang === 'en' }))}
          </span>
        </div>
      </Panel>
    </>
  )
}
