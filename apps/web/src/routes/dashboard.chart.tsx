import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ChartPage } from '../features/chart/ChartPage'
import { TFS, type TF } from '../features/chart/timeframes'
import { getBars } from '../lib/market/api'

const search = z.object({
  symbol: z
    .string()
    .regex(/^[A-Za-z0-9]{3,10}$/)
    .transform((s) => s.toUpperCase())
    .catch('HPG')
    .default('HPG'),
  tf: z
    .enum(TFS as [TF, ...TF[]])
    .catch('1D')
    .default('1D'),
})

export const Route = createFileRoute('/dashboard/chart')({
  validateSearch: search,
  loaderDeps: ({ search }) => ({ symbol: search.symbol }),
  loader: async ({ deps }) => ({
    symbol: deps.symbol,
    bars: await getBars({ data: { symbol: deps.symbol, tf: '1D' } }).catch(() => null),
  }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.symbol ?? ''} · Biểu đồ · Horsemoon` }],
  }),
  component: () => {
    const d = Route.useLoaderData()
    const { tf } = Route.useSearch()
    return <ChartPage key={d.symbol} symbol={d.symbol} bars={d.bars?.data ?? null} tf={tf} />
  },
})
