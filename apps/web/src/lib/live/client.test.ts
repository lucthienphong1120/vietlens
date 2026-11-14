import { describe, expect, it, vi } from 'vitest'
import { LiveClient, type SocketLike } from './client'

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = []
  readyState = 0
  sent: any[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
  }
  send(s: string) {
    this.sent.push(JSON.parse(s))
  }
  close(code = 1000) {
    this.readyState = 3
    this.onclose?.({ code })
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  push(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
  ops() {
    return this.sent.map((m) => m.op)
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

function make(opts: Partial<ConstructorParameters<typeof LiveClient>[0]> = {}) {
  FakeSocket.all = []
  let n = 0
  const client = new LiveClient({
    url: 'ws://test/ws',
    getToken: async () => `tok${++n}`,
    socket: (url) => new FakeSocket(url),
    backoff: () => 5,
    ...opts,
  })
  return client
}

describe('LiveClient', () => {
  it('sends auth before any subscription', async () => {
    const c = make()
    c.subscribe(['HPG', 'hpg', 'VCB'])
    c.start()
    await flush()
    const s = FakeSocket.all[0]
    s.open()
    await flush()
    expect(s.sent[0]).toEqual({ op: 'auth', token: 'tok1' })
    s.push({ type: 'hello', tier: 'pro', live: true, depth: false })
    await flush()
    expect(s.ops()).toEqual(['auth', 'sub'])
    expect(s.sent[1].symbols.sort()).toEqual(['HPG', 'VCB'])
  })

  it('refcounts symbols and unsubscribes only the last holder', async () => {
    const c = make()
    c.start()
    await flush()
    const s = FakeSocket.all[0]
    s.open()
    await flush()
    s.push({ type: 'hello', tier: 'max', live: true, depth: true })
    const a = c.subscribe(['HPG'])
    const b = c.subscribe(['HPG', 'FPT'])
    a()
    expect(s.sent.filter((m) => m.op === 'unsub')).toEqual([])
    b()
    const unsub = s.sent.filter((m) => m.op === 'unsub').flatMap((m) => m.symbols)
    expect(unsub.sort()).toEqual(['FPT', 'HPG'])
  })

  it('applies quotes, indices and status and notifies listeners', async () => {
    const c = make()
    const seen = vi.fn()
    c.on('quote', seen)
    const status = vi.fn()
    c.on('status', status)
    c.start()
    await flush()
    const s = FakeSocket.all[0]
    s.open()
    await flush()
    s.push({ type: 'hello', tier: 'pro', live: true, depth: false })
    s.push({
      type: 'status',
      session: 'morning',
      freshness: 'realtime',
      asOf: '2026-11-09T02:00:00Z',
    })
    s.push({ type: 'quote', d: { s: 'HPG', p: 21300, pct: 0.47 } })
    s.push({ type: 'index', d: { c: 'VNINDEX', v: 1725.36, ch: -15.37, pct: -0.88 } })
    expect(c.quotes.get('HPG')?.p).toBe(21300)
    expect(c.indices.get('VNINDEX')?.v).toBe(1725.36)
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ s: 'HPG' }))
    expect(status).toHaveBeenCalledWith(expect.objectContaining({ freshness: 'realtime' }))
    expect(c.hello?.live).toBe(true)
  })

  it('reconnects with a fresh token and resubscribes', async () => {
    const c = make()
    c.subscribe(['HPG'])
    c.subscribeIndices()
    c.start()
    await flush()
    const first = FakeSocket.all[0]
    first.open()
    await flush()
    first.push({ type: 'hello', tier: 'pro', live: true, depth: false })
    first.close(1006)
    await new Promise((r) => setTimeout(r, 20))
    const second = FakeSocket.all[1]
    expect(second).toBeDefined()
    second.open()
    await flush()
    expect(second.sent[0]).toEqual({ op: 'auth', token: 'tok2' })
    second.push({ type: 'hello', tier: 'pro', live: true, depth: false })
    expect(second.sent[1]).toEqual({ op: 'sub', symbols: ['HPG'], indices: true })
  })

  it('stop() closes and does not reconnect', async () => {
    const c = make()
    c.start()
    await flush()
    FakeSocket.all[0].open()
    c.stop()
    await new Promise((r) => setTimeout(r, 20))
    expect(FakeSocket.all).toHaveLength(1)
  })

  it('backs off when the token cannot be fetched', async () => {
    const c = make({
      getToken: async () => {
        throw new Error('no session')
      },
    })
    const status = vi.fn()
    c.on('status', status)
    c.start()
    await new Promise((r) => setTimeout(r, 20))
    expect(FakeSocket.all).toHaveLength(0)
    expect(status).toHaveBeenCalledWith(expect.objectContaining({ freshness: 'down' }))
    c.stop()
  })
})
