/**
 * Price-board model (prototype §7.8.5) over real data: rows come from the gateway
 * board (`/internal/v1/board`, đồng and shares) and live hub quotes merge on top.
 * The book (bid/ask) is null when the tier has no `price_board.depth`.
 */
import type { BoardWire, QuoteUpdate } from '../../lib/live/wire'

export interface BookLevel {
  /** Thousand đồng. */
  p: number
  /** Shares. */
  v: number
}
export interface BoardRow {
  symbol: string
  exchange: string
  ts: string
  ref: number
  ceil: number
  floor: number
  /** Matched price in thousand đồng; null before the first trade. */
  p: number | null
  /** % change vs reference. */
  c: number
  /** Change vs reference, thousand đồng. */
  d: number
  /** Best bid first; null = locked for this tier. */
  bids: BookLevel[] | null
  /** Best ask first; null = locked for this tier. */
  asks: BookLevel[] | null
  /** Last matched volume (shares). */
  last: number
  vol: number
  hi: number | null
  lo: number | null
  /** Foreign buy / sell volume (shares). */
  fb: number
  fs: number
}

const k = (v: number | undefined) => (v ?? 0) / 1000
const orNull = (v: number | undefined) => (v ? v / 1000 : null)
const levels = (ls: number[][] | null | undefined) =>
  ls ? ls.map(([p, v]) => ({ p: p / 1000, v })) : null

export function boardRowFromWire(w: BoardWire): BoardRow {
  return {
    symbol: w.s,
    exchange: w.x,
    ts: w.t ?? '',
    ref: k(w.ref),
    ceil: k(w.ceil),
    floor: k(w.floor),
    p: orNull(w.p),
    c: w.p ? (w.pct ?? 0) : 0,
    d: w.p ? k(w.ch) : 0,
    bids: levels(w.bid),
    asks: levels(w.ask),
    last: w.lv ?? 0,
    vol: w.v ?? 0,
    hi: orNull(w.h),
    lo: orNull(w.l),
    fb: w.fb ?? 0,
    fs: w.fs ?? 0,
  }
}

/** Applies a hub quote (possibly partial) to a row; returns a new row. */
export function mergeLive(row: BoardRow, q: QuoteUpdate): BoardRow {
  const next = boardRowFromWire({
    ...toWire(row),
    ...q,
    s: row.symbol,
    x: row.exchange as BoardWire['x'],
  })
  if (!q.bid) next.bids = row.bids
  if (!q.ask) next.asks = row.asks
  return next
}

function toWire(r: BoardRow): BoardWire {
  const m = (v: number | null) => Math.round((v ?? 0) * 1000)
  return {
    s: r.symbol,
    x: r.exchange as BoardWire['x'],
    t: r.ts,
    ref: m(r.ref),
    ceil: m(r.ceil),
    floor: m(r.floor),
    p: m(r.p),
    pct: r.c,
    ch: m(r.d),
    lv: r.last,
    v: r.vol,
    h: m(r.hi),
    l: m(r.lo),
    fb: r.fb,
    fs: r.fs,
  }
}

/** Book levels on the board: HOSE 3, HNX/UPCOM 10 (DNSE top_price). */
export const depthOf = (exchange: string) => (exchange === 'HOSE' ? 3 : 10)

/** Vietnamese board convention: ceiling mint, floor sky, reference gold, up lime, down coral. */
export const pxColor = (v: number | null, b: Pick<BoardRow, 'ceil' | 'floor' | 'ref'>) =>
  v == null || !b.ref
    ? 'var(--muted-foreground)'
    : b.ceil && v >= b.ceil
      ? 'var(--mint)'
      : b.floor && v <= b.floor
        ? 'var(--sky)'
        : v > b.ref
          ? 'var(--lime)'
          : v < b.ref
            ? 'var(--coral)'
            : 'var(--gold)'
