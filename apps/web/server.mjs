import { serve } from 'srvx'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import app from './dist/server/server.js'
import { attachWsProxy } from './src/lib/live/ws-proxy.mjs'
const root = resolve('dist/client')
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}
const server = serve({
  port: Number(process.env.PORT || 3000),
  hostname: process.env.HOST || '127.0.0.1',
  fetch: async (request) => {
    let path
    try {
      path = decodeURIComponent(new URL(request.url).pathname)
    } catch {
      return new Response('Bad request', { status: 400 })
    }
    if (path.startsWith('/assets/') || path === '/favicon.svg' || path === '/sw.js') {
      if (!['GET', 'HEAD'].includes(request.method))
        return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
      const file = resolve(root, '.' + path)
      if (!file.startsWith(root + '/')) return new Response('Forbidden', { status: 403 })
      try {
        const body = await readFile(file)
        return new Response(request.method === 'HEAD' ? null : body, {
          headers: {
            'content-type': types[extname(file)] || 'application/octet-stream',
            'content-length': String(body.byteLength),
            'cache-control': path === '/sw.js' ? 'no-cache' : 'public, max-age=3600',
            'x-content-type-options': 'nosniff',
          },
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    }
    return app.fetch(request)
  },
})
// Same-origin WebSocket hub: /ws → gateway /ws (docs/13 D2).
await server.ready()
attachWsProxy(server.node.server, {
  target: process.env.HM_GATEWAY_URL || 'http://localhost:8081',
  // Same list and default as Better Auth (src/server/auth.server.ts).
  trustedProxies: (process.env.TRUSTED_PROXIES ?? '127.0.0.1,::1').split(',').map((s) => s.trim()),
})
