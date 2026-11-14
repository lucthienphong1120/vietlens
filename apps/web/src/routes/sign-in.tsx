import { createFileRoute } from '@tanstack/react-router'
import { AuthPage } from '../features/auth/AuthPage'
import { getAuthOptions } from '../lib/auth-options'
export const Route = createFileRoute('/sign-in')({
  validateSearch: (s: Record<string, unknown>): { error?: string } =>
    typeof s.error === 'string' ? { error: s.error } : {},
  loader: () => getAuthOptions(),
  component: function Login() {
    const { google } = Route.useLoaderData()
    const { error } = Route.useSearch()
    return <AuthPage register={false} google={google} failed={Boolean(error)} />
  },
})
