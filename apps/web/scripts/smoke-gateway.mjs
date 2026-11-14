#!/usr/bin/env node
// Gateway-mode smoke (T19). Needs web (HM_MARKET_SOURCE=gateway)
// and, unless --expect-down, the Gateway + seeded/ingested Postgres.
//   node apps/web/scripts/smoke-gateway.mjs [--expect-down]   WEB_URL defaults to :3000
const base = process.env.WEB_URL ?? 'http://localhost:3000'
const down = process.argv.includes('--expect-down')
// Latest ingested HPG bar (06/11/2026, close 21.2); snapshot synthetic bars never carry this.
const REAL_BAR = /d:"06\/11",y:2026,m:10,o:21\.15,h:21\.4,l:21\.05,c:21\.2,/
const ERR = 'Chưa tải được dữ liệu giá'
// Blocks web takes from the snapshot: the Gateway lacking them must not surface as errors.
const SNAPSHOT_ERRS = ['Chưa tải được kết luận', 'Chưa tải được phần phân tích']

let failed = 0
const check = (ok, name) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) failed++
}
const get = async (path) => {
  const r = await fetch(base + path)
  return { status: r.status, html: await r.text() }
}

const hpg = await get('/dashboard/stocks/HPG')
check(hpg.status === 200, 'HPG -> 200')
if (down) {
  check(hpg.html.includes(ERR), `Gateway down: candle block shows "${ERR}"`)
  check(!hpg.html.includes('source:"db"'), 'Gateway down: no db-sourced data')
} else {
  check(hpg.html.includes('source:"db"'), 'HPG: source db')
  check(REAL_BAR.test(hpg.html), 'HPG: latest real bar 06/11 close 21.2 present')
  check(!hpg.html.includes(ERR), 'HPG: no price ErrorState')
  check(!SNAPSHOT_ERRS.some((e) => hpg.html.includes(e)), 'HPG: no lead/analysts ErrorState')
  check(hpg.html.includes('20.80–21.40'), 'HPG: seeded buy zone present')
  const nope = await get('/dashboard/stocks/ZZZ')
  check(nope.status === 404, 'non-ingested symbol -> 404')
}
process.exit(failed ? 1 : 0)
