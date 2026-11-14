import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const stocks = JSON.parse(
  await readFile(new URL('../src/data/stocks.json', import.meta.url), 'utf8'),
)
const news = JSON.parse(await readFile(new URL('../src/data/news.json', import.meta.url), 'utf8'))
const routes = [
  '/',
  '/sign-in',
  '/sign-up',
  '/forgot-password',
  '/reset-password',
  '/dashboard',
  ...[
    'analysis',
    'sectors',
    'radar',
    'strategy',
    'news',
    'watchlist',
    'portfolio',
    'journal',
    'settings',
    'macro',
    'screener',
    'screener/performance',
    'screener/accumulation',
    'screener/pullback',
    'screener/custom',
    'price-board',
    'alerts',
    'ask-ai',
    'agents',
    'compare',
    'factor-lab',
    'hieu-suat-tin-hieu',
  ].map((p) => '/dashboard/' + p),
  ...stocks.map((s) => '/dashboard/stocks/' + s.symbol.toLowerCase()),
  ...news.map((n) => '/dashboard/news/' + n.slug),
]
const base = process.env.BASE_URL || 'http://localhost:3000'
for (const path of routes) {
  const r = await fetch(base + path)
  assert.equal(r.status, 200, path)
  assert((await r.text()).includes('Horsemoon'), path)
}
for (const path of ['/missing', '/dashboard/stocks/invalid', '/dashboard/news/invalid'])
  assert.equal((await fetch(base + path)).status, 404, path)
console.log(`${routes.length} routes return HTTP 200; invalid routes return 404.`)
