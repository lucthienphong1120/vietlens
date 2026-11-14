import { createFileRoute } from '@tanstack/react-router'
import { JournalPage } from '../features/workspace/JournalPage'
import { SYMBOL_RE } from '../lib/workspace'
export const Route = createFileRoute('/dashboard/journal')({
  head: () => ({ meta: [{ title: 'Nhật ký luận điểm · Horsemoon' }] }),
  validateSearch: (search: Record<string, unknown>): { symbol?: string } => ({
    symbol:
      typeof search.symbol === 'string' && SYMBOL_RE.test(search.symbol.toUpperCase())
        ? search.symbol.toUpperCase()
        : undefined,
  }),
  component: JournalPage,
})
