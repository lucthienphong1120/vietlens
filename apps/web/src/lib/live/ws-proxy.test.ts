import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { attachWsProxy } from './ws-proxy.mjs'

const servers: Server[] = []
const sockets: Socket[] = []
afterEach(async () => {
  for (const s of sockets.splice(0)) s.destroy() // upgraded sockets keep server.close() waiting
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))))
})

const listen = (s: Server) =>
  new Promise<number>((r) => {
    servers.push(s)
    s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port))
  })

/** Fake gateway: answers 101, records the request, then echoes raw bytes. */
async function fakeGateway() {
  const seen: IncomingMessage[] = []
  const gw = createServer((_, res) => res.end('http'))
  gw.on('upgrade', (req, sock: Socket) => {
    seen.push(req)
    sockets.push(sock)
    sock.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
    )
    sock.on('data', (d) => sock.write(d))
  })
  return { port: await listen(gw), seen }
}

async function front(target: string, trustedProxies?: string[]) {
  const web = createServer((_, res) => res.end('page'))
  attachWsProxy(web, { target, trustedProxies })
  return listen(web)
}

/** Sends a raw upgrade request; resolves with the response head and the socket. */
function upgrade(port: number, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ head: string; sock: Socket }>((resolve, reject) => {
    const sock = connect(port, '127.0.0.1', () => {
      const h = {
        Host: `127.0.0.1:${port}`,
        Upgrade: 'websocket',
        Connection: 'Upgrade',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        ...headers,
      }
      sock.write(
        `GET ${path} HTTP/1.1\r\n` +
          Object.entries(h)
            .map(([k, v]) => `${k}: ${v}`)
            .join('\r\n') +
          '\r\n\r\n',
      )
    })
    let buf = ''
    const onData = (d: Buffer) => {
      buf += d.toString('latin1')
      const end = buf.indexOf('\r\n\r\n')
      if (end >= 0) {
        sock.off('data', onData)
        resolve({ head: buf.slice(0, end), sock })
      }
    }
    sock.on('data', onData)
    sock.on('error', reject)
    sock.on('close', () => resolve({ head: buf, sock }))
  })
}

describe('attachWsProxy', () => {
  it('pipes /ws to the gateway without cookies and echoes frames both ways', async () => {
    const gw = await fakeGateway()
    const port = await front(`http://127.0.0.1:${gw.port}`)
    const { head, sock } = await upgrade(port, '/ws', {
      Origin: `http://127.0.0.1:${port}`,
      Cookie: 'better-auth.session_token=secret',
      Authorization: 'Bearer x',
      'X-Forwarded-For': '203.0.113.9',
      'X-Evil': 'drop-me',
    })
    expect(head).toMatch(/^HTTP\/1\.1 101/)
    expect(gw.seen[0].url).toBe('/ws')
    expect(gw.seen[0].headers.cookie).toBeUndefined()
    expect(gw.seen[0].headers.authorization).toBeUndefined()
    expect(gw.seen[0].headers['x-evil']).toBeUndefined()
    expect(gw.seen[0].headers['x-forwarded-for']).toBe('127.0.0.1')
    expect(gw.seen[0].headers['sec-websocket-key']).toBe('dGhlIHNhbXBsZSBub25jZQ==')
    const echoed = await new Promise<string>((r) => {
      sock.once('data', (d) => r(d.toString()))
      sock.write('ping-bytes')
    })
    expect(echoed).toBe('ping-bytes')
    sock.destroy()
  })

  it('passes on the address a trusted proxy appended last, never one the browser chose', async () => {
    const gw = await fakeGateway()
    const target = `http://127.0.0.1:${gw.port}`
    const cases: [string[] | undefined, string | undefined, string][] = [
      [['127.0.0.1'], '203.0.113.9', '203.0.113.9'],
      [['127.0.0.1'], '1.2.3.4, 203.0.113.9', '203.0.113.9'],
      [['127.0.0.1'], undefined, '127.0.0.1'],
      [['127.0.0.1'], 'not-an-ip', '127.0.0.1'],
      [['10.0.0.1'], '203.0.113.9', '127.0.0.1'],
      [undefined, '203.0.113.9', '127.0.0.1'],
    ]
    for (const [trusted, xff, want] of cases) {
      const port = await front(target, trusted)
      const { head, sock } = await upgrade(port, '/ws', xff ? { 'X-Forwarded-For': xff } : {})
      expect(head).toMatch(/^HTTP\/1\.1 101/)
      expect(gw.seen.at(-1)!.headers['x-forwarded-for']).toBe(want)
      sock.destroy()
    }
  })

  it('rejects a cross-origin upgrade', async () => {
    const gw = await fakeGateway()
    const port = await front(`http://127.0.0.1:${gw.port}`)
    const { head, sock } = await upgrade(port, '/ws', { Origin: 'https://evil.example' })
    expect(head).toMatch(/^HTTP\/1\.1 403/)
    expect(gw.seen).toHaveLength(0)
    sock.destroy()
  })

  it('ignores other upgrade paths and query tricks', async () => {
    const gw = await fakeGateway()
    const port = await front(`http://127.0.0.1:${gw.port}`)
    for (const path of ['/other', '/ws/../internal/v1/board', '/wsx']) {
      const { head, sock } = await upgrade(port, path)
      expect(head).not.toMatch(/^HTTP\/1\.1 101/)
      sock.destroy()
    }
    expect(gw.seen).toHaveLength(0)
  })

  // Review R1: a refused upgrade must close the tunnel, so a pipelined second
  // request can never reach other gateway routes.
  it('closes after a refused upgrade instead of tunnelling', async () => {
    const hits: string[] = []
    const gw = createServer((req, res) => {
      hits.push(req.url ?? '')
      res.end('gateway route')
    })
    gw.on('upgrade', (req, sock: Socket) => {
      hits.push('upgrade ' + req.url)
      sockets.push(sock)
      // keep-alive 400, like coder/websocket on a missing Sec-WebSocket-Version
      sock.write('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n')
    })
    const port = await front(`http://127.0.0.1:${await listen(gw)}`)
    const { head, sock } = await upgrade(port, '/ws')
    expect(head).toMatch(/^HTTP\/1\.1 400/)
    const closed = new Promise<string>((r) => {
      let rest = ''
      sock.on('data', (d) => (rest += d.toString()))
      sock.on('close', () => r(rest))
    })
    sock.write('GET /internal/v1/board HTTP/1.1\r\nHost: x\r\n\r\n')
    expect(await closed).not.toContain('gateway route')
    expect(hits).toEqual(['upgrade /ws'])
  })

  it('answers 502 when the gateway is unreachable', async () => {
    const port = await front('http://127.0.0.1:1')
    const { head, sock } = await upgrade(port, '/ws')
    expect(head).toMatch(/^HTTP\/1\.1 502/)
    sock.destroy()
  })
})
