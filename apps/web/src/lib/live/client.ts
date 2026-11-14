/**
 * Browser client for the gateway WS hub, reached through the same-origin `/ws`
 * proxy (docs/13 D2). One per tab, owned by HmProvider.
 *  - auth first: a 60 s token from the `getLiveToken` server function, fresh per connect
 *  - symbols are reference-counted across components; the hub hears only the union
 *  - reconnect with backoff and resubscribe; the hub then resends the latest values
 */
import type { HelloMsg, IndexWire, QuoteUpdate, ServerMsg, StatusMsg } from './wire'

export interface SocketLike {
  readyState: number
  send(data: string): void
  close(code?: number): void
  onopen: (() => void) | null
  onmessage: ((e: { data: string }) => void) | null
  onclose: ((e: { code: number }) => void) | null
  onerror: (() => void) | null
}

export interface LiveClientOptions {
  url: string
  getToken: () => Promise<string>
  socket?: (url: string) => SocketLike
  /** Delay before reconnect attempt n (0-based), ms. */
  backoff?: (attempt: number) => number
}

type Events = {
  quote: QuoteUpdate
  index: IndexWire
  status: StatusMsg
  hello: HelloMsg
}

const OPEN = 1
const norm = (s: string) => s.trim().toUpperCase()
export const defaultBackoff = (n: number) =>
  Math.min(30_000, 1000 * 2 ** n) * (0.75 + Math.random() * 0.5)

export class LiveClient {
  readonly quotes = new Map<string, QuoteUpdate>()
  readonly indices = new Map<string, IndexWire>()
  hello: HelloMsg | null = null
  status: StatusMsg | null = null

  private refs = new Map<string, number>()
  private indexRefs = 0
  private ws: SocketLike | null = null
  private authed = false
  private running = false
  private attempt = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private listeners: { [K in keyof Events]: Set<(v: Events[K]) => void> } = {
    quote: new Set(),
    index: new Set(),
    status: new Set(),
    hello: new Set(),
  }

  constructor(private readonly opts: LiveClientOptions) {}

  on<K extends keyof Events>(event: K, fn: (v: Events[K]) => void): () => void {
    this.listeners[event].add(fn)
    return () => this.listeners[event].delete(fn)
  }

  private emit<K extends keyof Events>(event: K, v: Events[K]) {
    for (const fn of this.listeners[event]) fn(v)
  }

  start() {
    if (this.running) return
    this.running = true
    void this.connect()
  }

  stop() {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const ws = this.ws
    this.ws = null
    this.authed = false
    ws?.close(1000)
  }

  /** Watch symbols; returns the release function (idempotent). */
  subscribe(symbols: string[]): () => void {
    const list = [...new Set(symbols.map(norm).filter(Boolean))]
    const added: string[] = []
    for (const s of list) {
      const n = this.refs.get(s) ?? 0
      this.refs.set(s, n + 1)
      if (n === 0) added.push(s)
    }
    if (added.length) this.send({ op: 'sub', symbols: added })
    let released = false
    return () => {
      if (released) return
      released = true
      const dropped: string[] = []
      for (const s of list) {
        const n = (this.refs.get(s) ?? 1) - 1
        if (n <= 0) {
          this.refs.delete(s)
          dropped.push(s)
        } else this.refs.set(s, n)
      }
      if (dropped.length) this.send({ op: 'unsub', symbols: dropped })
    }
  }

  subscribeIndices(): () => void {
    if (this.indexRefs++ === 0) this.send({ op: 'sub', symbols: [], indices: true })
    let released = false
    return () => {
      if (released) return
      released = true
      if (--this.indexRefs === 0) this.send({ op: 'unsub', symbols: [], indices: true })
    }
  }

  private send(msg: object) {
    if (this.authed && this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg))
  }

  private schedule() {
    if (!this.running || this.timer) return
    const delay = (this.opts.backoff ?? defaultBackoff)(this.attempt++)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.connect()
    }, delay)
  }

  private down() {
    const st: StatusMsg = {
      type: 'status',
      session: this.status?.session ?? 'closed',
      freshness: 'down',
      asOf: this.status?.asOf ?? '',
    }
    this.status = st
    this.emit('status', st)
  }

  private async connect() {
    if (!this.running || this.ws) return
    let token: string
    try {
      token = await this.opts.getToken()
    } catch (e) {
      console.warn('live: could not get a hub token', e)
      this.down()
      this.schedule()
      return
    }
    if (!this.running || this.ws) return
    const make = this.opts.socket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike)
    const ws = make(this.opts.url)
    this.ws = ws
    ws.onopen = () => ws.send(JSON.stringify({ op: 'auth', token }))
    ws.onmessage = (e) => {
      let msg: ServerMsg
      try {
        msg = JSON.parse(e.data) as ServerMsg
      } catch {
        return
      }
      this.handle(msg)
    }
    ws.onerror = () => {}
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.authed = false
      if (this.running) {
        this.down()
        this.schedule()
      }
    }
  }

  private handle(msg: ServerMsg) {
    switch (msg.type) {
      case 'hello': {
        this.hello = msg
        this.authed = true
        this.attempt = 0
        const symbols = [...this.refs.keys()]
        if (symbols.length || this.indexRefs > 0)
          this.send({ op: 'sub', symbols, ...(this.indexRefs > 0 && { indices: true }) })
        this.emit('hello', msg)
        break
      }
      case 'status':
        this.status = msg
        this.emit('status', msg)
        break
      case 'quote': {
        const s = norm(msg.d.s)
        const merged = { ...this.quotes.get(s), ...msg.d, s }
        this.quotes.set(s, merged)
        this.emit('quote', merged)
        break
      }
      case 'index': {
        const merged = { ...this.indices.get(msg.d.c), ...msg.d }
        this.indices.set(msg.d.c, merged)
        this.emit('index', merged)
        break
      }
      case 'error':
        // unauthorized: the hub closes and onclose reconnects with a fresh token;
        // sub_cap: symbols past the per-tab cap get no live updates.
        console.warn('live: hub error', msg.code)
        break
    }
  }
}
