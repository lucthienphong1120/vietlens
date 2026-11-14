import { createFileRoute, notFound } from '@tanstack/react-router'
import { DesignSystemPage } from '../features/design-system/DesignSystemPage'
import { FLAGS } from '../lib/hm-state'
import { PLAN_STAGES } from '../lib/domain'
import { getStockPlan } from '../lib/market/api'
import { market } from '../lib/market/source'
import { snapshotRows } from '../lib/market/snapshot'

/** Internal page (09 §1): only on dev/staging, reached from the avatar menu. */
export const Route = createFileRoute('/dashboard/design-system')({
  beforeLoad: () => {
    if (!import.meta.env.DEV && !FLAGS.demoTierSwitch) throw notFound()
  },
  // Sample data for the chart gallery: a symbol whose stage carries a trade plan.
  loader: async () => {
    const sample =
      snapshotRows.find((r) => (PLAN_STAGES as readonly string[]).includes(r.stage)) ??
      snapshotRows[0]
    const [overview, bars, stock, plan] = await Promise.all([
      market.overview(),
      market.bars(sample.symbol),
      market.stock(sample.symbol, { tier: 'max' }),
      getStockPlan({ data: { symbol: sample.symbol } }),
    ])
    return {
      overview: overview.data,
      asOf: overview.meta.asOf,
      bars: bars.data,
      stock: stock ? { ...stock.data, plan } : null,
    }
  },
  head: () => ({
    meta: [{ title: 'Design System · Horsemoon' }, { name: 'robots', content: 'noindex' }],
  }),
  component: DesignSystemPage,
})
