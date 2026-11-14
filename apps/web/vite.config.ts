import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  // `@/…` imports (shadcn components) resolve from tsconfig `paths`.
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    react(),
    {
      // Font files are content-hashed: cache them in dev too, or every reload re-fetches
      // them and the fallback font shows for a moment.
      name: 'hm-font-cache',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.startsWith('/assets/') && req.url.includes('.woff2')) {
            const setHeader = res.setHeader.bind(res)
            res.setHeader = (k, v) =>
              setHeader(
                k,
                k.toLowerCase() === 'cache-control' ? 'public, max-age=31536000, immutable' : v,
              )
            res.setHeader('Cache-Control', '')
          }
          next()
        })
      },
    },
  ],
  server: {
    port: 3000,
    // Same-origin WS hub (docs/13 D2); production does the same in server.mjs (lib/live/ws-proxy.mjs).
    proxy: {
      '/ws': {
        target: process.env.HM_GATEWAY_URL ?? 'http://localhost:8081',
        ws: true,
        configure: (proxy) =>
          proxy.on('proxyReqWs', (req) => {
            req.removeHeader('cookie') // the hub authenticates in-band, never with the session cookie
          }),
      },
    },
  },
})
