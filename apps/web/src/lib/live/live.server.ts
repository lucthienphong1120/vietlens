import { gatewayClient, type GatewayCtx } from '../market/gateway'
import type { Meta } from '../market/types'
import type { BoardView } from './wire'

/** Marker the client-bundle check looks for; this module must stay server-only. */
export const __HM_SERVER_ONLY__ = true

export type BoardQuery =
  { basket: 'vn30' } | { exchange: 'HOSE' | 'HNX' | 'UPCOM' } | { symbols: string[] }

export function boardPath(q: BoardQuery): string {
  const p = new URLSearchParams()
  if ('basket' in q) p.set('basket', q.basket)
  else if ('exchange' in q) p.set('exchange', q.exchange)
  else p.set('symbols', q.symbols.join(','))
  return `/internal/v1/board?${p}`
}

export type BoardPage = BoardView & { meta: Meta }

/** Loads one board for the caller's tier. Errors are logged here and rethrown generic (SSR-safe). */
export async function loadBoard(
  q: BoardQuery,
  ctx: GatewayCtx,
  client = gatewayClient(),
): Promise<BoardPage> {
  try {
    const res = await client.json<BoardView>(boardPath(q), ctx)
    if (!res) throw new Error('board: 404')
    const { rows, indices, depth } = res.data
    return { rows, indices, depth: !!depth, meta: res.meta as Meta }
  } catch (e) {
    console.error('board load failed', e)
    throw new Error('Bảng giá tạm thời không tải được')
  }
}
