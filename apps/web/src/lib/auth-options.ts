import { createServerFn } from '@tanstack/react-start'

/** Which sign-in providers the server has credentials for. */
export const getAuthOptions = createServerFn({ method: 'GET' }).handler(async () => ({
  google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
}))
