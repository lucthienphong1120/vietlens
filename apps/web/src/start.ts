import { createCsrfMiddleware, createStart } from '@tanstack/react-start'

// Same-origin check for state-changing requests. GET/HEAD/OPTIONS are page
// loads; /api/auth/* keeps Better Auth's own Origin check.
export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({
      filter: (ctx) => {
        const { method } = ctx.request
        if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false
        return !new URL(ctx.request.url).pathname.startsWith('/api/auth/')
      },
    }),
  ],
}))
