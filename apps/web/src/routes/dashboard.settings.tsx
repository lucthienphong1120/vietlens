import { createFileRoute } from '@tanstack/react-router'
import { SettingsPage } from '../features/workspace/SettingsPage'
export const Route = createFileRoute('/dashboard/settings')({
  head: () => ({ meta: [{ title: 'Cài đặt · Horsemoon' }] }),
  component: SettingsPage,
})
