// Same-origin WebSocket proxy: browser → web `/ws` → gateway `/ws` (docs/13 D2).
// Plain .mjs so server.mjs (production, srvx) can import it without a build step;
// dev uses Vite's own `server.proxy['/ws']`.
//
// It forwards only the WebSocket handshake headers, drops cookies/credentials
// (the hub authenticates in-band with a one-time token), rewrites the client IP
// and refuses cross-origin upgrades.
import { connect, isIP } from 'node:net'

const ALLOW = new Set([
  'upgrade',
  'connection',
  'sec-websocket-key',
  'sec-websocket-version',
  'sec-websocket-protocol',
  'sec-websocket-extensions',
  'origin',
])

function reply(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/**
 * The browser's address: the TCP peer, or what a trusted reverse proxy appended last to
 * X-Forwarded-For. Without this every visitor behind nginx shares the hub's per-IP limit.
 */
function clientIp(req, socket, trusted) {
  const peer = (socket.remoteAddress ?? '').replace(/^::ffff:/, '')
  if (!trusted.includes(peer)) return peer
  const last = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .at(-1)
    .trim()
  return isIP(last) ? last : peer
}

/**
 * @param {import('node:http').Server} server
 * @param {{ target: string, path?: string, trustedProxies?: string[] }} opts target = gateway base
 *   URL (http://host:port); trustedProxies = peers whose X-Forwarded-For is believed (default none)
 */
export function attachWsProxy(server, { target, path = '/ws', trustedProxies = [] }) {
  const t = new URL(target)
  const port = Number(t.port || 80)
  server.on('upgrade', (req, socket, head) => {
    let url
    try {
      url = new URL(req.url ?? '', 'http://local')
    } catch {
      return reply(socket, 400, 'Bad Request')
    }
    if (url.pathname !== path || url.search) {
      // Leave other upgrade handlers (e.g. Vite HMR) alone; with none, close cleanly.
      if (server.listenerCount('upgrade') <= 1) reply(socket, 404, 'Not Found')
      return
    }
    const origin = req.headers.origin
    if (origin) {
      let host
      try {
        host = new URL(origin).host
      } catch {
        host = ''
      }
      if (host !== req.headers.host) return reply(socket, 403, 'Forbidden')
    }

    const upstream = connect(port, t.hostname)
    let open = false
    upstream.once('connect', () => {
      open = true
      const lines = [`GET ${path} HTTP/1.1`, `Host: ${t.host}`]
      for (const [k, v] of Object.entries(req.headers)) {
        if (!ALLOW.has(k) || v === undefined) continue
        for (const one of Array.isArray(v) ? v : [v]) lines.push(`${k}: ${one}`)
      }
      lines.push(`x-forwarded-for: ${clientIp(req, socket, trustedProxies)}`)
      upstream.write(lines.join('\r\n') + '\r\n\r\n')
      // Tunnel only after the gateway accepted the upgrade. Any other answer is relayed
      // and both sides close, so nothing pipelined after a refused upgrade reaches the gateway.
      let buf = Buffer.alloc(0)
      const onHead = (chunk) => {
        buf = Buffer.concat([buf, chunk])
        const end = buf.indexOf('\r\n\r\n')
        if (end < 0) {
          if (buf.length > 16 << 10) upstream.destroy()
          return
        }
        upstream.off('data', onHead)
        if (!/^HTTP\/1\.[01] 101 /.test(buf.toString('latin1', 0, 16))) {
          socket.end(buf)
          upstream.destroy()
          return
        }
        socket.write(buf)
        if (head?.length) upstream.write(head)
        socket.pipe(upstream).pipe(socket)
      }
      upstream.on('data', onHead)
    })
    upstream.on('error', (err) => {
      console.error('ws proxy: gateway', err.code ?? err.message)
      if (!open) reply(socket, 502, 'Bad Gateway')
      else socket.destroy()
    })
    socket.on('error', () => upstream.destroy())
    socket.on('close', () => upstream.destroy())
    upstream.on('close', () => open && socket.destroy())
  })
}
