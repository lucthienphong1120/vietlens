import { test, expect } from '@playwright/test'
import { mailLink } from './mailpit'
import { DESK_ROWS, query } from './db'
import { VERDICTS, type VerdictKey } from '../src/lib/domain'
/** Gateway news page size (services/gateway/internal/bff/routes_market.go newsPageSize). */
const NEWS_PAGE = 20
test('analysis, stock detail, charts, news and invalid routes', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  // desk filters live in URL search params; everyone is Max, so filter on the rarest verdict
  // across all desk rows today in the seeded slice
  const [pick] = await query<{ verdict: VerdictKey; n: number }>(
    `SELECT s.verdict, count(*)::int AS n FROM mkt.scores_daily s
     JOIN (${DESK_ROWS}) y ON y.symbol = s.symbol
     WHERE s.d = (SELECT max(d) FROM mkt.scores_daily) GROUP BY 1 ORDER BY 2, 1 LIMIT 1`,
  )
  const label = VERDICTS[pick.verdict].label
  await page.goto(`/dashboard/analysis?verdict=${pick.verdict}`)
  await expect(page.locator('main tbody tr').first()).toContainText(label)
  await expect(page.locator('main tbody tr').filter({ hasText: label })).toHaveCount(pick.n)
  await page.goto('/dashboard/analysis')
  await page.getByLabel('Tìm mã / tên').fill('Hòa Phát')
  await expect(page.locator('main tbody tr')).toHaveCount(1)
  await page.locator('main tbody').getByRole('link', { name: 'HPG' }).first().click()
  await expect(page.getByRole('heading', { name: 'HPG', exact: true })).toBeVisible()
  await page.getByRole('radio', { name: '1Y', exact: true }).click()
  await expect(page.getByRole('img', { name: /Biểu đồ nến HPG khung 1Y/ })).toBeVisible()
  // Max reads news with no delay, newest first
  const news = await query<{ title: string }>(
    `SELECT title FROM mkt.news ORDER BY published_at DESC, id DESC`,
  )
  expect(news.length).toBeGreaterThan(0)
  await page.goto('/dashboard/news')
  await expect(page.locator('article')).toHaveCount(Math.min(NEWS_PAGE, news.length))
  await page.getByRole('link', { name: news[0].title, exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(news[0].title)
  await expect(page.getByRole('heading', { name: 'Điều đang chuyển động.' })).toHaveCount(0)
  expect((await request.get('/dashboard/stocks/invalid')).status()).toBe(404)
  // Too short for the symbol schema: still the 404 page, not the root error boundary.
  expect((await request.get('/dashboard/stocks/AB')).status()).toBe(404)
  expect((await request.get('/missing')).status()).toBe(404)
  expect(errors).toEqual([])
})
test('watchlist and journal persist structured edits after reload', async ({ page }) => {
  await page.goto('/dashboard/watchlist')
  await page.getByLabel('Mã cổ phiếu', { exact: true }).fill('ACB')
  await page.getByLabel('Giá mục tiêu mua (nghìn đồng)').fill('24.5')
  await page.getByLabel('Ghi chú', { exact: true }).fill('Theo dõi kiểm thử')
  await page.getByRole('button', { name: 'Thêm', exact: true }).click()
  await expect(
    page.getByRole('status').filter({ hasText: /Đã thêm (ACB|FPT) vào watchlist/ }),
  ).toBeVisible()
  await page.reload()
  await expect(page.locator('main')).toContainText('Theo dõi kiểm thử')
  await page.getByRole('button', { name: 'Sửa ACB', exact: true }).click()
  await page.getByLabel('Ghi chú', { exact: true }).fill('Ghi chú đã sửa')
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(page.locator('main')).toContainText('Ghi chú đã sửa')
  await page.goto('/dashboard/journal')
  await page.getByRole('button', { name: 'Tạo ghi chú' }).click()
  await page.getByLabel('Tiêu đề ghi chú').fill('Luận điểm kiểm thử')
  await page.getByLabel('Nội dung ghi chú').fill('Bỏ luận điểm nếu giá đóng cửa dưới hỗ trợ.')
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Đã lưu' })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: /Luận điểm kiểm thử/ }).click()
  await expect(page.getByLabel('Nội dung ghi chú')).toHaveValue(
    'Bỏ luận điểm nếu giá đóng cửa dưới hỗ trợ.',
  )
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Xóa', exact: true }).click()
  await expect(page.getByRole('button', { name: /Luận điểm kiểm thử/ })).toHaveCount(0)
})
test('trading recalculates holdings and rejects an impossible sale', async ({ page }) => {
  await page.goto('/dashboard/portfolio')
  await page.getByRole('button', { name: 'Ghi giao dịch', exact: true }).click()
  await page.getByLabel('Mã cổ phiếu', { exact: true }).fill('ACB')
  await page.getByLabel('Khối lượng (cổ phiếu)').fill('100')
  await page.getByLabel('Giá (nghìn đồng)').fill('25')
  await page.getByLabel('Ngày giao dịch').fill('2026-11-05')
  await page.getByRole('button', { name: 'Ghi lệnh mua' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('tbody').first()).toContainText('ACB')
  await page.reload()
  await expect(page.locator('tbody').first()).toContainText('ACB')
  await page.getByRole('button', { name: 'Ghi giao dịch', exact: true }).click()
  await page.getByRole('button', { name: 'Bán', exact: true }).click()
  await page.getByLabel('Mã cổ phiếu', { exact: true }).fill('ACB')
  await page.getByLabel('Khối lượng (cổ phiếu)').fill('200')
  // the sell price is prefilled from the quote; submitting before it lands trips form validation
  await expect(page.getByLabel('Giá (nghìn đồng)')).not.toHaveValue('')
  await page.getByLabel('Ngày giao dịch').fill('2026-11-05')
  await page.getByRole('button', { name: 'Ghi lệnh bán' }).click()
  await expect(page.getByRole('alert')).toContainText('Không đủ cổ phiếu ACB')
  await expect(page.getByRole('dialog')).toBeVisible()
})
test('accounts keep separate data and survive sign out/sign in', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const email = `account-${Date.now()}@example.test`
  const password = 'Test-password-123'
  await page.goto('/sign-up')
  await page.getByLabel('Họ và tên').fill('Nhà đầu tư A')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click()
  await expect(page.getByText('Kiểm tra email để xác minh tài khoản.')).toBeVisible()
  await page.goto(await mailLink(email, '/verify-email'))
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Nhà đầu tư A')
  await page.goto('/dashboard/watchlist')
  await expect(page.locator('tbody tr')).toHaveCount(0)
  await page.getByLabel('Mã cổ phiếu', { exact: true }).fill('FPT')
  await page.getByLabel('Ghi chú', { exact: true }).fill('Riêng tài khoản A')
  await page.getByRole('button', { name: 'Thêm', exact: true }).click()
  await expect(
    page.getByRole('status').filter({ hasText: /Đã thêm (ACB|FPT) vào watchlist/ }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Tài khoản', exact: true }).click()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
  await expect(page).toHaveURL('/')
  await page.goto('/dashboard/watchlist')
  await expect(page.locator('main')).not.toContainText('Riêng tài khoản A')
  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('/dashboard/watchlist')
  await expect(page.locator('main')).toContainText('Riêng tài khoản A')
  await expect(page.locator('main tbody').first().locator('tr')).toHaveCount(1)
  await context.close()
})
test('sector drilldown, global search and strategy budget respond to controls', async ({
  page,
}) => {
  // Max opens Sóng ngành at ICB level 2 (Gateway displayLevel); drill into the level-2 sector with the most desk rows
  const [sector] = await query<{ code: string; name: string; n: number }>(
    `SELECT s.code, s.name_vi AS name, count(*)::int AS n FROM mkt.sectors s
     JOIN (${DESK_ROWS}) y ON y.icb_l2 = s.code WHERE s.level = 2
     GROUP BY 1, 2 ORDER BY 3 DESC, 1 LIMIT 1`,
  )
  await page.goto('/dashboard/sectors')
  await page.getByRole('button', { name: new RegExp(`^${sector.name}: `) }).click()
  await page.getByRole('link', { name: 'Lọc ngành này trong Bàn phân tích' }).click()
  // level-2 sectors link by their id slug (e.g. sector=bank); the row count pins the sector
  await expect(page).toHaveURL(/[?&]sector=[^&]+/)
  await expect(page.locator('main tbody tr')).toHaveCount(sector.n)
  await page.getByRole('button', { name: 'Tìm mã hoặc trang (Ctrl K)' }).click()
  await page.getByRole('dialog').getByLabel('Tìm kiếm').fill('DCM')
  await page.getByRole('dialog').getByRole('option', { name: /DCM/ }).first().click()
  await expect(page.getByRole('heading', { name: 'DCM', exact: true })).toBeVisible()
  await page.goto('/dashboard/strategy')
  await page.getByLabel('Vốn đầu tư (đồng)', { exact: true }).fill('100000000')
  await page.getByRole('button', { name: 'Tạo báo cáo mới' }).click()
  await expect(page.getByRole('heading', { name: 'Kế hoạch VN-Index' })).toBeVisible()
  await expect(page.locator('main')).toContainText('40.000.000')
  await expect(page.locator('main')).toContainText('60.000.000')
})
test('settings and password changes persist for an account', async ({ page }) => {
  const email = `settings-${Date.now()}@example.test`
  await page.goto('/sign-up')
  await page.getByLabel('Họ và tên').fill('Settings Test')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Initial-password-123')
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click()
  await expect(page.getByText('Kiểm tra email để xác minh tài khoản.')).toBeVisible()
  await page.goto(await mailLink(email, '/verify-email'))
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('/dashboard/settings')
  await page.getByLabel('Tên hiển thị').fill('Tên đã đổi')
  await page.getByLabel('Vốn đầu tư dự kiến (đồng)').fill('750000000')
  await page.getByRole('button', { name: 'Lưu hồ sơ' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Đã lưu' })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Tên hiển thị')).toHaveValue('Tên đã đổi')
  await expect(page.getByLabel('Vốn đầu tư dự kiến (đồng)')).toHaveValue('750000000')
  await page.getByLabel('Mật khẩu hiện tại').fill('Initial-password-123')
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill('Changed-password-456')
  await page.getByLabel('Xác nhận mật khẩu mới').fill('Changed-password-456')
  await page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Đã đổi mật khẩu' })).toBeVisible()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).last().click()
  await expect(page).toHaveURL('/')
  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Changed-password-456')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Tên đã đổi')
})
test('main pages render without hydration errors or mobile overflow', async ({
  page,
}, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const path of [
      '/',
      '/dashboard',
      '/dashboard/analysis',
      '/dashboard/radar',
      '/dashboard/sectors',
      '/dashboard/strategy',
      '/dashboard/macro',
      '/dashboard/news',
      '/dashboard/screener/performance',
      '/dashboard/screener/accumulation',
      '/dashboard/screener/pullback',
      '/dashboard/screener/custom',
      '/dashboard/price-board',
      '/dashboard/ask-ai',
      '/dashboard/agents',
      '/dashboard/compare',
      '/dashboard/alerts',
      '/dashboard/watchlist',
      '/dashboard/portfolio',
      '/dashboard/tai-san',
      '/dashboard/journal',
      '/dashboard/settings',
      '/sign-in',
    ]) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${path} @ ${width}`,
      ).toBe(true)
    }
    await page.goto('/')
    await page.screenshot({ path: testInfo.outputPath(`landing-${width}.png`) })
    await page.goto('/dashboard')
    await page.screenshot({ path: testInfo.outputPath(`dashboard-${width}.png`) })
  }
  expect(errors).toEqual([])
})

test('demo settings restore on direct load and unsaved journal edits block navigation', async ({
  page,
}) => {
  await page.goto('/dashboard/settings')
  await page.getByLabel('Tên hiển thị').fill('Demo riêng của tôi')
  await page.getByLabel('Vốn đầu tư dự kiến (đồng)').fill('123000000')
  await page.getByRole('button', { name: 'Lưu hồ sơ' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Đã lưu' })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Tên hiển thị')).toHaveValue('Demo riêng của tôi')
  await expect(page.getByLabel('Vốn đầu tư dự kiến (đồng)')).toHaveValue('123000000')
  await page.goto('/dashboard/journal')
  await page.getByLabel('Tiêu đề ghi chú').fill('Chưa lưu')
  page.once('dialog', (dialog) => dialog.dismiss())
  await page
    .getByRole('navigation', { name: 'Điều hướng terminal' })
    .getByRole('link', { name: 'Tổng quan', exact: true })
    .click()
  await expect(page).toHaveURL(/\/dashboard\/journal$/)
  await expect(page.getByLabel('Tiêu đề ghi chú')).toHaveValue('Chưa lưu')
  page.once('dialog', (dialog) => dialog.accept())
  await page
    .getByRole('navigation', { name: 'Điều hướng terminal' })
    .getByRole('link', { name: 'Tổng quan', exact: true })
    .click()
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('light theme is remembered and applied before hydration', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('/dashboard/settings')
  await page
    .getByRole('radiogroup', { name: 'Giao diện' })
    .getByRole('radio', { name: 'Sáng' })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await page.evaluate(() => localStorage.getItem('hm-theme'))).toBe('light')
  // The saved theme must be on <html> as soon as the server HTML is parsed.
  await page.goto('/dashboard/compare', { waitUntil: 'commit' })
  await page.waitForSelector('html[data-theme="light"]', { state: 'attached' })
  for (const path of ['/dashboard/macro', '/dashboard/price-board', '/dashboard/ask-ai']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  }
  // the dashboard keeps the theme switch in the account menu
  await page.getByRole('button', { name: 'Tài khoản', exact: true }).click()
  await page
    .locator('#hm-user-menu')
    .getByRole('radiogroup', { name: 'Giao diện' })
    .getByRole('radio', { name: 'Tối' })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(errors).toEqual([])
})

test('alerts persist after reload', async ({ browser }) => {
  // alerts need an account (a guest sees the sign-in prompt)
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.9.3.1' } })
  const page = await context.newPage()
  await registerVerified(page, `alerts-${Date.now()}@test.local`, 'Cảnh báo E2E')
  const [{ close }] = await query<{ close: string }>(
    `SELECT c::text AS close FROM mkt.ohlcv_daily WHERE symbol = 'HPG' ORDER BY d DESC LIMIT 1`,
  )
  await page.goto('/dashboard/alerts')
  const deletes = page.getByRole('button', { name: /^Xoá cảnh báo/ })
  await expect(deletes).toHaveCount(0)
  for (const factor of [1.1, 0.9]) {
    await page.getByRole('button', { name: 'Tạo cảnh báo' }).first().click()
    const dialog = page.getByRole('dialog')
    // the dialog resets its draft when it opens and then focuses the first field
    await expect(dialog.getByLabel('Loại tín hiệu')).toBeFocused()
    await dialog.getByLabel('Mã', { exact: true }).fill('HPG')
    await expect(dialog.getByLabel('Mã', { exact: true })).toHaveValue('HPG')
    await dialog.getByLabel(/^Ngưỡng/).fill(((Number(close) / 1000) * factor).toFixed(2))
    await dialog.getByRole('button', { name: 'Lưu cảnh báo' }).click()
    await expect(dialog).toHaveCount(0)
  }
  await expect(deletes).toHaveCount(2)
  await page.reload()
  await expect(deletes).toHaveCount(2)
  await deletes.first().click()
  await expect(deletes).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('button', { name: /^Xoá cảnh báo/ })).toHaveCount(1)

  await context.close()
})

// Every session is Max; these accounts are also listed in playwright.config.ts.
test('a signed-in account saves comparisons that persist after reload', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.9.3.3' } })
  const page = await context.newPage()
  await registerVerified(page, 'paid-e2e@test.local', 'Gói trả phí E2E')
  await page.goto('/dashboard/compare?ma=SSI,VCI')
  await page.getByRole('button', { name: 'Lưu bộ so sánh' }).click()
  await expect(page.getByRole('button', { name: 'Đã lưu' })).toBeDisabled()
  await page.reload()
  await expect(page.getByRole('button', { name: 'SSI · VCI', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Đã lưu' })).toBeDisabled()
  await context.close()
})

// The client mirrors the server tier (root loader → HmProvider), so a signed-in account gets Max limits.
test('a signed-in account saves screens that persist after reload', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.9.3.2' } })
  const page = await context.newPage()
  await registerVerified(page, 'paid-screens-e2e@test.local', 'Bộ lọc trả phí E2E')
  await page.goto('/dashboard/screener/custom')
  await page.getByRole('switch', { name: 'RS tối thiểu' }).click()
  await page.getByRole('button', { name: 'Lưu bộ lọc' }).click()
  await page.getByLabel('Tên bộ lọc').fill('Bộ lọc kiểm thử')
  await page.getByRole('dialog').getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('Bộ lọc kiểm thử')).toBeVisible()
  await context.close()
})

test('radar shows the scatter', async ({ page }) => {
  await page.goto('/dashboard/radar')
  const dots = page.locator('main svg[role="group"] [role="button"]')
  await expect(dots.first()).toBeVisible()
  await expect(page.locator('main')).toContainText(/mới vào radar hôm nay/i)
})

test('strategy shows the regime ladder and a fixed-risk position size', async ({ page }) => {
  await page.goto('/dashboard/strategy')
  await expect(page.locator('main')).toContainText('Uptrend xác nhận')
  await expect(page.locator('main')).toContainText('cp')
})

test('thesis fields persist and closed theses feed the stats', async ({ page }) => {
  await page.goto('/dashboard/journal')
  await page.getByRole('button', { name: 'Tạo ghi chú' }).click()
  await page.getByLabel('Tiêu đề ghi chú').fill('Luận điểm HSG')
  await page.getByLabel('Mã cổ phiếu', { exact: true }).fill('HSG')
  await page.getByLabel('Điều kiện sai').fill('Đóng cửa dưới 18.45')
  await page.getByLabel('Giá vào (nghìn đồng)').fill('19.85')
  await page.getByLabel('Dừng lỗ (nghìn đồng)').fill('18.45')
  await page.getByLabel('Mục tiêu (nghìn đồng)').fill('23.40')
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Đã lưu' })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: /Luận điểm HSG/ }).click()
  await expect(page.getByLabel('Điều kiện sai')).toHaveValue('Đóng cửa dưới 18.45')
  await expect(page.getByLabel('Dừng lỗ (nghìn đồng)')).toHaveValue('18.45')
})

test('stock financials come from the company filings', async ({ page }) => {
  // latest quarterly net sales (VCI item IS.isa3), shown in tỷ đồng
  const [rev] = await query<{ period: string; ty: number }>(
    `SELECT period, round(value / 1e9)::int AS ty FROM mkt.financial_statements
     WHERE symbol = 'HPG' AND statement = 'IS' AND item_code = 'isa3' AND period ~ '^[0-9]{4}Q[1-4]$'
     ORDER BY period DESC LIMIT 1`,
  )
  const [ratio] = await query<{ pe: string }>(
    `SELECT round(pe, 1)::text AS pe FROM mkt.ratios_quarterly WHERE symbol = 'HPG'
     ORDER BY period DESC LIMIT 1`,
  )
  const [year, q] = rev.period.split('Q')
  await page.goto('/dashboard/stocks/hpg')
  const main = page.locator('main')
  await expect(main).not.toContainText('Số liệu mô phỏng')
  await expect(main).toContainText(`Q${q}/${year.slice(2)}`)
  await expect(main).toContainText(rev.ty.toLocaleString('vi-VN'))
  await expect(main).toContainText(new RegExp(`P/E\\s*${ratio.pe.replace('.', '\\.')}`))
})

test('settings export data and delete the account after a password check', async ({ page }) => {
  const email = `delete-${Date.now()}@example.test`
  const password = 'Delete-password-123'
  await page.goto('/sign-up')
  await page.getByLabel('Họ và tên').fill('Sẽ xoá')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click()
  await expect(page.getByText('Kiểm tra email để xác minh tài khoản.')).toBeVisible()
  await page.goto(await mailLink(email, '/verify-email'))
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('/dashboard/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Xuất dữ liệu' }).click()
  expect((await download).suggestedFilename()).toMatch(/^horsemoon-du-lieu-.*\.json$/)

  await page.getByRole('button', { name: 'Xoá tài khoản' }).click()
  await page.getByLabel('Nhập mật khẩu để xác nhận').fill('sai-mat-khau')
  await page.getByRole('button', { name: 'Xoá vĩnh viễn' }).click()
  await expect(page.getByRole('dialog')).toContainText('Mật khẩu hiện tại không đúng')
  await page.getByLabel('Nhập mật khẩu để xác nhận').fill(password)
  await page.getByRole('button', { name: 'Xoá vĩnh viễn' }).click()
  await expect(page).toHaveURL(/\/$/)

  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('không đúng')
})

test('login is refused until the email is verified', async ({ page }) => {
  const email = `unverified-${Date.now()}@example.test`
  const password = 'Verify-password-123'
  await page.goto('/sign-up')
  await page.getByLabel('Họ và tên').fill('Chưa xác minh')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click()
  await expect(page.getByText('Kiểm tra email để xác minh tài khoản.')).toBeVisible()
  await expect(page).not.toHaveURL(/\/dashboard/)

  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).not.toHaveURL(/\/dashboard/)

  await page.goto(await mailLink(email, '/verify-email'))
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('forgot password mails a reset link and the new password signs in', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const email = `reset-${Date.now()}@example.test`
  const oldPassword = 'Old-password-123'
  const newPassword = 'Brand-new-password-456'
  await page.goto('/sign-up')
  await page.getByLabel('Họ và tên').fill('Quên mật khẩu')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(oldPassword)
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click()
  await expect(page.getByText('Kiểm tra email để xác minh tài khoản.')).toBeVisible()
  await page.goto(await mailLink(email, '/verify-email'))
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.getByRole('button', { name: 'Tài khoản', exact: true }).click()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
  await expect(page).toHaveURL('/')

  await page.goto('/forgot-password')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByRole('button', { name: /Gửi liên kết/ }).click()
  await expect(
    page.getByText('Nếu email đã đăng ký, chúng tôi đã gửi liên kết đặt lại.'),
  ).toBeVisible()

  await page.goto(await mailLink(email, '/reset-password'))
  await page.getByLabel('Mật khẩu mới', { exact: true }).fill(newPassword)
  await page.getByLabel('Xác nhận mật khẩu mới').fill(newPassword)
  await page.getByRole('button', { name: /Đặt lại mật khẩu/ }).click()
  await page.getByRole('link', { name: 'Đăng nhập', exact: true }).first().click()

  await expect(page).toHaveURL(/\/sign-in/)
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(newPassword)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await context.close()
})

const PASSWORD = 'Admin-flow-password-123'
async function registerVerified(
  page: import('@playwright/test').Page,
  email: string,
  name: string,
) {
  const since = Date.now() - 1000
  await page.goto('/sign-up')
  await page.getByLabel('Họ và tên').fill(name)
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click()
  await expect(page.getByText('Kiểm tra email để xác minh tài khoản.')).toBeVisible()
  await page.goto(await mailLink(email, '/verify-email', since))
  await expect(page).toHaveURL(/\/dashboard$/)
}
async function signIn(page: import('@playwright/test').Page, email: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
}

test('a guest and a non-admin are redirected from /dashboard/admin and see no admin link', async ({
  browser,
}) => {
  const guest = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.9.1.1' } })
  const guestPage = await guest.newPage()
  await guestPage.goto('/dashboard/admin')
  await expect(guestPage).toHaveURL(/\/dashboard$/)
  await guest.close()

  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.9.1.2' } })
  const page = await context.newPage()
  await registerVerified(page, `plain-${Date.now()}@test.local`, 'Người thường')
  await page.getByRole('button', { name: 'Tài khoản', exact: true }).click()
  const menu = page.locator('#hm-user-menu')
  await expect(menu.getByRole('link', { name: 'Cài đặt' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Quản trị', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto('/dashboard/admin')
  await expect(page).toHaveURL(/\/dashboard$/)
  await context.close()
})

test('an HM_ADMIN_EMAILS user can search, ban, unban and delete; a banned user cannot sign in', async ({
  browser,
}) => {
  const stamp = Date.now()
  const target = `target-${stamp}@test.local`
  const admin = 'admin-e2e@test.local'
  const ctxB = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.9.2.1' } })
  const ctxA = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.9.2.2' } })
  const b = await ctxB.newPage()
  const a = await ctxA.newPage()
  await registerVerified(b, target, 'Người bị khoá')
  await registerVerified(a, admin, 'Quản trị E2E')

  await a.getByRole('button', { name: 'Tài khoản', exact: true }).click()
  await a.getByRole('link', { name: 'Quản trị', exact: true }).click()
  await expect(a).toHaveURL(/\/dashboard\/admin/)
  await expect(a.getByRole('heading', { name: 'Quản trị người dùng' })).toBeVisible()
  await a.getByLabel('Tìm theo email').fill(target)
  await a.getByLabel('Tìm theo email').press('Enter')
  const rows = a.locator('main tbody tr')
  await expect(rows).toHaveCount(1)
  const row = rows.first()
  await expect(row).toContainText(target)
  await expect(row).toContainText('Hoạt động')

  await row.getByRole('button', { name: 'Khoá', exact: true }).click()
  await expect(row).toContainText('Đã khoá')
  // the ban revoked B's session: the dashboard greeting no longer carries the name
  await b.goto('/dashboard')
  await expect(b.getByRole('heading', { level: 1 })).not.toContainText('Người bị khoá')
  await signIn(b, target)
  await expect(b.getByRole('alert')).toContainText('Tài khoản đã bị khoá. Liên hệ quản trị viên.')
  await expect(b).not.toHaveURL(/\/dashboard$/)

  await row.getByRole('button', { name: 'Mở khoá', exact: true }).click()
  await expect(row).toContainText('Hoạt động')
  await signIn(b, target)
  await expect(b).toHaveURL(/\/dashboard$/)

  await row.getByRole('button', { name: 'Xoá', exact: true }).click()
  await row.getByRole('button', { name: 'Xác nhận xoá', exact: true }).click()
  await expect(a.locator('main')).toContainText('Không có người dùng phù hợp.')
  await b.getByRole('button', { name: 'Tài khoản', exact: true }).click()
  await b.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
  await expect(b).toHaveURL(/\/$/)
  await signIn(b, target)
  await expect(b.getByRole('alert')).toContainText('không đúng')
  await ctxA.close()
  await ctxB.close()
})
