import { test, expect, type Page } from '@playwright/test'

/** Scroll through the whole page (triggers Reveal / lazy blocks), then back to the top. */
async function scrollThrough(page: Page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight * 0.8) {
      scrollTo({ top: y, behavior: 'instant' })
      await new Promise((r) => setTimeout(r, 60))
    }
    scrollTo({ top: 0, behavior: 'instant' })
  })
}
const noHorizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

/** True once the hero sky canvas has at least one non-transparent sampled pixel. */
const skyPainted = (page: Page) =>
  page.locator('[data-hero] [data-sky] canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) return true
    return false
  })

/** Cheap fingerprint of the sky canvas: sum of sampled bytes. */
const skyHash = (page: Page) =>
  page.locator('[data-hero] [data-sky] canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 53) sum += d[i]
    return sum
  })

/** Scroll the manifesto block through the viewport so count-ups fire. */
async function scrollManifesto(page: Page) {
  await page.evaluate(async () => {
    const el = document.querySelector('[data-scrub-words]') as HTMLElement
    const top = el.getBoundingClientRect().top + scrollY
    for (let f = -0.8; f <= 1.2; f += 0.2) {
      scrollTo({ top: top + el.offsetHeight * f, behavior: 'instant' })
      await new Promise((r) => setTimeout(r, 80))
    }
    scrollTo({ top: top - innerHeight * 0.3, behavior: 'instant' })
  })
}

const sceneIds = ['sectors', 'leader', 'entry', 'plan'] as const
const countupsMatch = (page: Page) =>
  page.locator('[data-countup]').evaluateAll((els) =>
    els.map((el) => ({
      // the visible digits; a screen-reader copy of the final value sits beside them
      text: (el.querySelector('.cu-live') as HTMLElement).innerText.trim(),
      value: el.getAttribute('data-value'),
    })),
  )

test('desktop 1440: renders every section without horizontal overflow, nav anchors scroll', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page).toHaveTitle(/Horsemoon/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  for (const id of ['method', 'features', 'faq', 'contact'])
    await expect(page.locator(`#${id}`)).toHaveCount(1)
  await expect(page.locator('#pricing')).toHaveCount(0)
  // the 30-second film was replaced by the scroll story
  await expect(page.locator('#film')).toHaveCount(0)
  await expect(page.locator('[data-film-time]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Xem phim 30 giây' })).toHaveCount(0)

  await expect(page.locator('[data-market-tape]')).toContainText('VNINDEX')
  await expect(page.locator('.marquee').first()).toBeAttached()
  await scrollThrough(page)
  expect(await noHorizontalOverflow(page)).toBe(true)

  const header = page.locator('header').first()
  await expect(header.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in')
  await expect(header.getByRole('link', { name: /Bắt đầu miễn phí/ })).toHaveAttribute(
    'href',
    '/sign-up',
  )

  const nav = page.getByRole('navigation', { name: 'Mục trang', exact: true })
  for (const [label, id] of [
    ['Hỏi đáp', 'faq'],
    ['Tính năng', 'features'],
    ['Phương pháp', 'method'],
  ]) {
    await nav.getByRole('link', { name: label }).click()
    await expect(page).toHaveURL(new RegExp(`#${id}$`))
    await expect(page.locator(`#${id}`)).toBeInViewport()
  }
  await expect(header).toHaveAttribute('data-scrolled', 'true')
  expect(errors).toEqual([])
})

test('mobile 375: no horizontal overflow, menu anchors close the menu', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await scrollThrough(page)
  expect(await noHorizontalOverflow(page)).toBe(true)
  await page.getByRole('button', { name: 'Menu' }).click()
  const menu = page.getByRole('navigation', { name: 'Mục trang (di động)' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in')
  await menu.getByRole('link', { name: 'Hỏi đáp' }).click()
  await expect(menu).toHaveCount(0)
  await expect(page.locator('#faq')).toBeInViewport()
  expect(errors).toEqual([])
})

test('hero: painted sky canvas, moon with phase, CTAs, survives a zero-size resize', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const hero = page.locator('[data-hero]')
  await expect(hero).toHaveCount(1)
  const sky = hero.locator('[data-sky]')
  await expect(sky).toHaveAttribute('aria-hidden', 'true')
  await expect(sky.locator('canvas')).toBeVisible()
  await expect.poll(() => skyPainted(page)).toBe(true)

  const moon = hero.locator('[data-moon]')
  await expect(moon).toHaveAttribute('aria-hidden', 'true')
  const phase = await moon.getAttribute('data-phase')
  expect(Number.isFinite(Number(phase)) && phase !== '' && phase !== null).toBe(true)

  await expect(hero.locator('[data-cta="start"]').first()).toHaveAttribute(
    'href',
    /^\/(sign-up|dashboard)$/,
  )
  await expect(page.locator('[data-desk3d]')).toHaveCount(0)

  // the old backdrop threw on a zero-size canvas (drawImage) while resizing
  await page.setViewportSize({ width: 320, height: 200 })
  await page.waitForTimeout(300)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(300)
  await expect.poll(() => skyPainted(page)).toBe(true)
  expect(errors).toEqual([])
})

test('hero "how it works" button scrolls to the method section', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.locator('[data-hero] [data-cta="how"]').click()
  await expect(page.locator('#method')).toBeInViewport()
})

/** Cheap fingerprint of the orb canvas; 0 while nothing is painted. */
const orbHash = (page: Page) =>
  page.locator('[data-hero] [data-orb] canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 53) sum += d[i]
    return sum
  })

test('hero orb: tokens move inside the moon, and rest under reduced motion', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const orb = page.locator('[data-hero] [data-orb]')
  await expect(orb).toHaveCount(1)
  await expect(orb).toHaveAttribute('aria-hidden', 'true')
  // BTC, ETH, SOL, gold and at least one ticker of the session
  await expect.poll(async () => Number(await orb.getAttribute('data-tokens'))).toBeGreaterThan(4)
  await expect.poll(() => orbHash(page)).toBeGreaterThan(0)
  const a = await orbHash(page)
  await page.waitForTimeout(600)
  expect(await orbHash(page)).not.toBe(a)
  // the orb is drawn inside the moon, under its crescent
  const [o, m] = await Promise.all([
    orb.boundingBox(),
    page.locator('[data-hero] [data-moon]').boundingBox(),
  ])
  expect(Math.abs(o!.x + o!.width / 2 - (m!.x + m!.width / 2))).toBeLessThan(2)
  expect(Math.abs(o!.y + o!.height / 2 - (m!.y + m!.height / 2))).toBeLessThan(2)

  // survives a zero-size layout
  await page.setViewportSize({ width: 320, height: 200 })
  await page.waitForTimeout(250)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(() => orbHash(page)).toBeGreaterThan(0)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect.poll(() => orbHash(page)).toBeGreaterThan(0)
  const still = await orbHash(page)
  await page.waitForTimeout(600)
  expect(await orbHash(page)).toBe(still)
  expect(errors).toEqual([])
})

test('hero tides surface sector figures', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const hero = page.locator('[data-hero]')
  // the chips are decoration over real data: hidden from assistive tech, never more than two
  const on = hero.locator('[data-blip][data-on]')
  await expect(on.first()).toBeVisible({ timeout: 9000 })
  expect(await on.count()).toBeLessThanOrEqual(2)
  const chip = on.first()
  await expect(chip.locator('[data-blip-name]')).toHaveText(/\S/)
  // the sector index change of the day, e.g. +0.77% / −1.60% / ±0.00%
  await expect(chip.locator('[data-blip-value]')).toHaveText(/^[+−±]\d+\.\d{2}%$/)
  expect(await chip.locator('path').first().getAttribute('d')).toMatch(/^M/)
  expect(await hero.locator('[data-blips]').getAttribute('aria-hidden')).toBe('true')
  // a chip rides its line: it sits in the tide band, right of the headline
  const [box, h] = await Promise.all([chip.boundingBox(), hero.boundingBox()])
  expect(box!.x).toBeGreaterThan(h!.x + h!.width * 0.4)
  expect(box!.y).toBeGreaterThan(h!.y + h!.height * 0.45)
  // another sector takes over later
  const first = await chip.locator('[data-blip-name]').innerText()
  await expect
    .poll(
      async () =>
        (await hero.locator('[data-blip][data-on] [data-blip-name]').allInnerTexts()).some(
          (n) => n !== first,
        ),
      { timeout: 9000 },
    )
    .toBe(true)
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('stat wall: one card per number of the sentence, landing on the same values', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const arc = page.locator('[data-stat-arc]')
  await expect(arc).toHaveCount(1)
  const values = (sel: string) =>
    page.locator(sel).evaluateAll((els) => els.map((el) => el.getAttribute('data-value')))
  const sentence = await values('[data-scrub-words] [data-countup]')
  // the wall restates the sentence's numbers, in order; it never shows different ones
  expect(await values('[data-stat-arc] [data-stat] [data-countup]')).toEqual(sentence)
  const ids = await arc
    .locator('[data-stat]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-stat')))
  expect(ids).toEqual(
    sentence.length === 4 ? ['tickers', 'sectors', 'analysts', 'orders'] : ['analysts', 'orders'],
  )
  await page.evaluate(() => {
    const el = document.querySelector('[data-stat-arc]') as HTMLElement
    scrollTo({ top: el.getBoundingClientRect().top + scrollY - innerHeight * 0.3 })
  })
  await expect
    .poll(
      () =>
        arc
          .locator('[data-countup]')
          .evaluateAll((els) =>
            els.every(
              (el) =>
                (el.querySelector('.cu-live') as HTMLElement).innerText.trim() ===
                el.getAttribute('data-value'),
            ),
          ),
      { timeout: 6000 },
    )
    .toBe(true)
  if (sentence.length === 4) {
    const digits = (s: string | null) => Number((s ?? '').replace(/\D/g, ''))
    // one dot per ticker, one weekly line per sector
    await expect(arc.locator('[data-stat="tickers"] [data-dots]')).toHaveAttribute(
      'data-dots',
      String(digits(sentence[0])),
    )
    await expect(arc.locator('[data-stat="sectors"] [data-spark]')).toHaveCount(digits(sentence[1]))
  }
  // six analysts: six axes on the radar
  await expect(arc.locator('[data-stat="analysts"] [data-axis]')).toHaveCount(6)
  expect(await noHorizontalOverflow(page)).toBe(true)

  // phones get a flat grid, still without overflow
  await page.setViewportSize({ width: 375, height: 760 })
  await page.goto('/')
  await page.locator('[data-stat-arc]').scrollIntoViewIfNeeded()
  expect(await noHorizontalOverflow(page)).toBe(true)
  for (const card of await page.locator('[data-stat-arc] [data-stat]').all())
    await expect(card).toBeVisible()

  // reduced motion: numbers are final and the figures drawn before any scrolling
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const wall = page.locator('[data-stat-arc]')
  expect(
    await wall
      .locator('[data-countup]')
      .evaluateAll((els) =>
        els.every(
          (el) =>
            (el.querySelector('.cu-live') as HTMLElement).innerText.trim() ===
            el.getAttribute('data-value'),
        ),
      ),
  ).toBe(true)
  if (sentence.length === 4)
    expect(
      await wall
        .locator('[data-spark]')
        .first()
        .evaluate((el) => getComputedStyle(el).strokeDashoffset),
    ).toBe('0px')
  expect(errors).toEqual([])
})

test('regime dial points at the current regime', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const dial = page.locator('#features [data-dial]')
  await expect(dial).toHaveCount(1)
  await dial.scrollIntoViewIfNeeded()
  const order = ['downtrend', 'correction', 'uptrend_pressure', 'confirmed_uptrend']
  const key = (await dial.getAttribute('data-regime')) ?? ''
  expect(order).toContain(key)
  // exactly one zone is lit, the regime's, and the needle rests on its centre
  await expect(dial.locator('[data-zone]')).toHaveCount(4)
  await expect(dial.locator('[data-zone][data-on]')).toHaveCount(1)
  await expect(dial.locator('[data-zone][data-on]')).toHaveAttribute('data-zone', key)
  await expect(dial.locator('[data-dial-needle]')).toHaveAttribute(
    'data-angle',
    String(-67.5 + 45 * order.indexOf(key)),
  )
  // the index figure beside it comes from the same session as the tape
  const vn = page.locator('#features [data-index="VNINDEX"]')
  await expect(vn).toHaveText(/\d[\d.,]*\d/)
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('personas coverflow: the front card is the panel, a side card comes forward on click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const cards = page.locator('[data-persona]')
  await expect(cards).toHaveCount(3)
  await cards.first().scrollIntoViewIfNeeded()
  const pos = () => cards.evaluateAll((els) => els.map((el) => el.getAttribute('data-pos')))
  expect(await pos()).toEqual(['0', '1', '-1'])
  await expect(page.getByRole('tabpanel')).toHaveCount(1)
  for (const card of await cards.all())
    await expect(card.locator('[data-persona-stat]')).toHaveText(/\d/)
  // side cards are a mouse shortcut only: out of the accessibility tree, nothing focusable inside
  // (the tabs above do the same job for keyboard and screen-reader users)
  await expect(cards.nth(1)).toHaveAttribute('aria-hidden', 'true')
  await expect(cards.nth(1).locator('a, button, [tabindex]')).toHaveCount(0)
  await expect(cards.nth(1)).not.toHaveAttribute('tabindex')

  await cards.nth(1).click()
  await expect(cards.nth(1)).toHaveAttribute('data-pos', '0')
  await expect(page.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true')
  expect(await pos()).toEqual(['-1', '0', '1'])
  await expect(page.getByRole('tabpanel')).toHaveCount(1)
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('manifesto: scrubbed words block with count-ups that land on their values', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('[data-scrub-words]')).toHaveCount(1)
  const counts = page.locator('[data-scrub-words] [data-countup]')
  expect(await counts.count()).toBeGreaterThanOrEqual(3)
  for (const el of await counts.all()) await expect(el).toHaveAttribute('data-value', /.+/)
  // server HTML already holds the final values, so prove the counting itself: nothing has
  // played before the block is scrolled, and every count-up has played after
  await expect(page.locator('[data-scrub-words] [data-countup][data-played]')).toHaveCount(0)
  const total = await counts.count()
  await scrollManifesto(page)
  await expect(page.locator('[data-scrub-words] [data-countup][data-played]')).toHaveCount(total)
  await expect
    .poll(
      async () => {
        const all = await countupsMatch(page)
        return all.length >= 3 && all.every((c) => c.value !== null && c.text === c.value)
      },
      { timeout: 5000 },
    )
    .toBe(true)
  expect(errors).toEqual([])
})

test('method story pins at 1440 and steps through four scenes with scroll progress', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const story = page.locator('#method [data-story]')
  await expect(story).toHaveAttribute('data-mode', 'pinned')
  await expect(story.locator('[data-story-stage]')).toHaveCount(1)
  await expect(story.locator('[data-story-step]')).toHaveCount(4)
  await expect(story.locator('[data-story-scene]')).toHaveCount(4)
  for (const id of sceneIds)
    await expect(story.locator(`[data-story-scene="${id}"]`)).toHaveCount(1)

  const progress: number[] = []
  const fractions = [0.04, 0.36, 0.62, 0.96]
  for (const [i, f] of fractions.entries()) {
    await page.evaluate((frac) => {
      const el = document.querySelector('#method [data-story]') as HTMLElement
      const top = el.getBoundingClientRect().top + scrollY
      const range = el.offsetHeight - innerHeight
      scrollTo({ top: top + range * frac, behavior: 'instant' })
    }, f)
    await expect(story).toHaveAttribute('data-step', String(i))
    await expect(story.locator(`[data-story-scene="${sceneIds[i]}"]`)).toHaveAttribute(
      'data-active',
      'true',
    )
    await expect(story.locator('[data-story-stage]')).toBeInViewport()
    progress.push(
      Number(await story.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--p'))),
    )
  }
  expect(progress.every(Number.isFinite)).toBe(true)
  for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThan(progress[i - 1])

  // the story links into the product
  const method = page.locator('#method')
  expect(await method.locator('a[href="/dashboard/sectors"]').count()).toBeGreaterThanOrEqual(1)
  expect(await method.locator('a[href="/dashboard/analysis"]').count()).toBeGreaterThanOrEqual(1)
  expect(await method.locator('a[href^="/dashboard/stocks/"]').count()).toBeGreaterThanOrEqual(1)
  expect(errors).toEqual([])
})

test('method story stacks on mobile 375 and shows every scene', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  const story = page.locator('#method [data-story]')
  await expect(story).toHaveAttribute('data-mode', 'stacked')
  for (const id of sceneIds) {
    const scene = story.locator(`[data-story-scene="${id}"]`)
    await scene.scrollIntoViewIfNeeded()
    await expect(scene).toBeVisible()
  }
  expect(await noHorizontalOverflow(page)).toBe(true)
})

test('prefers-reduced-motion: stacked story, static sky and marquee, final values at once', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const story = page.locator('#method [data-story]')
  await expect(story).toHaveAttribute('data-mode', 'stacked')
  for (const id of sceneIds) {
    const scene = story.locator(`[data-story-scene="${id}"]`)
    await scene.scrollIntoViewIfNeeded()
    await expect(scene).toBeVisible()
  }
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))

  const marquee = await page
    .locator('.marquee')
    .first()
    .evaluate((el) => getComputedStyle(el).animationName)
  expect(marquee).toBe('none')

  // count-ups are already final without any scrolling
  const counts = await countupsMatch(page)
  expect(counts.length).toBeGreaterThanOrEqual(3)
  for (const c of counts) expect(c.text).toBe(c.value)

  // the sky is a single static frame
  await expect.poll(() => skyPainted(page)).toBe(true)
  const h0 = await skyHash(page)
  await page.waitForTimeout(700)
  expect(await skyHash(page)).toBe(h0)

  // the finale shows its full state without waiting for an animation
  await page.locator('#contact').scrollIntoViewIfNeeded()
  await expect(page.locator('#contact [data-finale]')).toHaveAttribute('data-full', 'true')
  expect(errors).toEqual([])
})

test('features: spotlight tiles and the radar table', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const features = page.locator('#features')
  expect(await features.locator('[data-spot]').count()).toBeGreaterThanOrEqual(3)
  expect(await features.locator('table tbody tr').count()).toBeGreaterThanOrEqual(1)
})

test('personas: tabs select by click and arrow keys', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const tablist = page.getByRole('tablist')
  await expect(tablist).toHaveCount(1)
  const tabs = tablist.getByRole('tab')
  await expect(tabs).toHaveCount(3)
  await tabs.nth(0).scrollIntoViewIfNeeded()
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')

  await tabs.nth(1).click()
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'false')
  const second = await tabs.nth(1).innerText()
  const panel = page.getByRole('tabpanel')
  await expect(panel).toBeVisible()
  await expect(page.getByRole('tabpanel', { name: second.trim() })).toBeVisible()

  await tabs.nth(1).focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
})

test('FAQ expands and collapses; data answer does not claim an exchange agreement', async ({
  page,
}) => {
  await page.goto('/#faq')
  const faq = page.locator('#faq')
  const first = faq.getByRole('button', { name: /Horsemoon có đặt lệnh/ })
  await expect(first).toHaveAttribute('aria-expanded', 'true')
  const data = faq.getByRole('button', { name: /Dữ liệu lấy từ đâu/ })
  await expect(data).toHaveAttribute('aria-expanded', 'false')
  await data.click()
  await expect(data).toHaveAttribute('aria-expanded', 'true')
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  const answer = faq.getByRole('region', { name: /Dữ liệu lấy từ đâu/ })
  await expect(answer).toBeVisible()
  await expect(answer).toContainText('nhãn độ tươi')
  await expect(answer).not.toContainText('từ sàn')
  await data.click()
  await expect(data).toHaveAttribute('aria-expanded', 'false')
  await expect(answer).toBeHidden()
})

test('finale: moon fills in on scroll and the final CTA signs up', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const finale = page.locator('#contact [data-finale]')
  await expect(finale).toHaveCount(1)
  await expect(page.locator('#contact [data-moon]')).toHaveCount(1)
  // server HTML says "true" (the settled frame); once the scrub runs, an off-screen finale is
  // not assembled yet, and its moon is back at the phase the story left it
  await expect(finale).toHaveAttribute('data-full', 'false')
  await expect(page.locator('#contact [data-moon]')).not.toHaveAttribute('data-phase', '1.00')
  await scrollThrough(page)
  await page.evaluate(async () => {
    const el = document.querySelector('#contact') as HTMLElement
    const bottom = el.getBoundingClientRect().bottom + scrollY - innerHeight
    for (let i = 1; i <= 10; i++) {
      scrollTo({ top: bottom - (innerHeight * (10 - i)) / 10, behavior: 'instant' })
      await new Promise((r) => setTimeout(r, 80))
    }
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
  })
  await expect(finale).toHaveAttribute('data-full', 'true', { timeout: 6000 })

  await page.locator('#contact [data-cta="start"]').first().click()
  await expect(page).toHaveURL(/\/(sign-up|dashboard)$/)
  expect(errors).toEqual([])
})

test('CTA links go to /sign-up or /dashboard', async ({ page }) => {
  await page.goto('/')
  const starts = page.locator('[data-cta="start"]')
  expect(await starts.count()).toBeGreaterThanOrEqual(2)
  for (const cta of await starts.all())
    await expect(cta).toHaveAttribute('href', /^\/(sign-up|dashboard)$/)
  for (const cta of await page.locator('[data-plan-cta]').all())
    await expect(cta).toHaveAttribute('href', /^\/(sign-up|dashboard)$/)
  await expect(page.locator('footer').getByRole('link', { name: 'Tổng quan' })).toHaveAttribute(
    'href',
    '/dashboard',
  )
})

for (const scheme of ['dark', 'light'] as const) {
  test(`theme ${scheme}: hero and sky render, no errors, no overflow`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.poll(() => skyPainted(page)).toBe(true)
    await scrollThrough(page)
    expect(await noHorizontalOverflow(page)).toBe(true)
    expect(errors).toEqual([])
  })
}

test('English: section navigation is translated', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hm-lang', 'en'))
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Page sections', exact: true })
  await expect(nav.getByRole('link', { name: 'Method' })).toBeVisible()
})

test('accessibility of motion: tape pauses, chapters are reachable, reduced moon rests', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')

  // the moving tape has a stop control that works without a mouse
  const tape = page.locator('.tape')
  const pause = tape.getByRole('button')
  await expect(pause).toHaveAttribute('aria-pressed', 'false')
  await pause.focus()
  await page.keyboard.press('Enter')
  await expect(pause).toHaveAttribute('aria-pressed', 'true')
  expect(
    await page.locator('.marquee').evaluate((el) => getComputedStyle(el).animationPlayState),
  ).toBe('paused')

  // pinned story: the rail jumps to a chapter, and focusing a hidden chapter brings it on stage
  const story = page.locator('#method [data-story]')
  await expect(story).toHaveAttribute('data-mode', 'pinned')
  await story.scrollIntoViewIfNeeded()
  const rail = story.getByRole('navigation').getByRole('button')
  await expect(rail).toHaveCount(4)
  await rail.nth(2).click()
  await expect(story).toHaveAttribute('data-step', '2')
  await story.locator('[data-story-step]').nth(0).getByRole('link').focus()
  await expect(story).toHaveAttribute('data-step', '0')
  // every chapter's text stays in the accessibility tree while pinned
  for (const step of await story.locator('[data-story-step]').all())
    expect(await step.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible')

  // reduced motion rests on the settled crescent, not on the intro's first frame
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('[data-hero] [data-moon]')).toHaveAttribute('data-phase', '0.30')
  await expect(page.locator('.hero-orbit').first()).toHaveCSS('animation-name', 'none')
})
