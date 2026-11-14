/**
 * Realtime wire shapes (packages/contracts bff.openapi.yaml `BoardQuote`, `BoardIndex`):
 * the gateway board and the WS hub send the same short-key JSON, in đồng and shares.
 */
import type { components } from '@horsemoon/contracts/gateway'
import type { Freshness, SessionKey, Tier } from '../domain'

type Schemas = components['schemas']
/** A full quote; hub updates may carry only some fields. */
export type QuoteWire = Schemas['BoardQuote']
export type QuoteUpdate = Partial<QuoteWire> & { s: string }
export type BoardWire = Partial<Schemas['BoardRow']> & Pick<Schemas['BoardRow'], 's' | 'x'>
export type IndexWire = Partial<Schemas['BoardIndex']> & { c: string }

export interface HelloMsg {
  type: 'hello'
  tier: Tier
  /** False for tiers without realtime quotes: the hub sends status only. */
  live: boolean
  /** price_board.depth: quotes carry bid/ask. */
  depth: boolean
}
export interface StatusMsg {
  type: 'status'
  session: SessionKey
  freshness: Freshness
  asOf: string
}
export type ServerMsg =
  | HelloMsg
  | StatusMsg
  | { type: 'quote'; d: QuoteUpdate }
  | { type: 'index'; d: IndexWire }
  | { type: 'error'; code: string; cap?: number }

export interface BoardView {
  rows: BoardWire[]
  indices: IndexWire[]
  /** The tier sees the book (price_board.depth). */
  depth: boolean
}

/** dd/mm of a market timestamp in Vietnam time ('' when unknown). */
export function vnDay(iso: string | undefined): string {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000) return ''
  const vn = new Date(d.getTime() + 7 * 3600e3)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}`
}

/** The UI's live price: thousand đồng and percent. Null-safe for quotes before the first trade. */
export function toLive(q: QuoteUpdate): { p: number; c: number } | null {
  if (!q.p) return null
  return { p: q.p / 1000, c: q.pct ?? 0 }
}
