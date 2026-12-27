import assert from 'node:assert/strict'

import { chromium } from 'playwright'

/**
 * End to end checks for the public landing page, in the same hand run idiom as
 * the other specs here (base playwright, no runner yet):
 *
 *   BASE_URL=http://localhost:3000 node tests/e2e/landing.spec.mjs
 *
 * Asserts the page renders, the product shots resolve, the sign up CTA reaches
 * the Clerk widget, the rendered text keeps the no hyphen rule, and a phone
 * viewport does not scroll sideways.
 *
 * Also the three glitches fixed on 2026-12-24: the header takes a solid
 * ground once the page moves, the footer has no video behind it, and a phone
 * has a menu that opens, closes, and reaches every section.
 */

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000'

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

  // 1. The page renders with the hero and all four product shots.
  const res = await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' })
  assert.equal(res?.status(), 200, 'landing should return 200')
  assert.match(await page.content(), /One .*calm.* place/s, 'hero renders')
  for (const shot of [
    'dashboard-shot.png',
    'chat-shot.png',
    'status-shot.png',
    'inventory-shot.png',
  ]) {
    const img = page.locator(`img[src*="${shot}"]`).first()
    assert.ok(await img.count(), `${shot} is on the page`)
    const ok = await img.evaluate(
      (el) => el.complete && el.naturalWidth > 0,
    )
    assert.ok(ok, `${shot} actually loaded`)
  }

  // 2. Rendered prose keeps the no hyphen rule (en dashes are fine).
  const text = await page.evaluate(() => document.body.innerText)
  const hyphenated = text.split(/\s+/).filter((w) => w.includes('-'))
  assert.deepEqual(hyphenated, [], 'no hyphens in rendered landing text')

  // 3. The signed out sign up CTA really reaches Clerk.
  await page.getByRole('link', { name: 'Start free' }).first().click()
  await page.waitForURL(/\/sign-up/, { timeout: 15000 })
  await page.waitForSelector('.cl-rootBox', { timeout: 20000 })
  console.log('sign up CTA reaches the Clerk widget')

  // 4. A phone viewport never scrolls sideways.
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await phone.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' })
  const overflow = await phone.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  assert.ok(overflow <= 0, `no horizontal scroll at 390px (overflow ${overflow}px)`)

  // 5. The header is clear over the hero and solid once the page has moved.
  const headerBg = (p) =>
    p.evaluate(() => getComputedStyle(document.querySelector('header')).backgroundColor)
  const wide = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await wide.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' })
  assert.equal(await headerBg(wide), 'rgba(0, 0, 0, 0)', 'header is clear at the top')
  await wide.evaluate(() => window.scrollTo(0, 1500))
  await wide.waitForTimeout(400)
  assert.match(await headerBg(wide), /^rgb\(/, 'header is opaque after scrolling')

  // 6. The footer sits on the solid page ground with no gap above it for the
  //    fixed video to show through.
  const foot = await wide.evaluate(() => {
    const wrapper = document.querySelector('footer').parentElement
    const main = document.querySelector('main')
    return {
      bg: getComputedStyle(wrapper).backgroundColor,
      gap: wrapper.getBoundingClientRect().top - main.getBoundingClientRect().bottom,
    }
  })
  assert.match(foot.bg, /^rgb\(/, 'footer ground is opaque')
  assert.ok(Math.abs(foot.gap) < 1, `no gap between the page and the footer (${foot.gap}px)`)

  // 7. A phone has a menu: it opens, holds all six sections, closes on
  //    Escape with focus back on the button, and closes when a link is chosen.
  const menuButton = phone.getByRole('button', { name: 'Menu' })
  const menu = phone.locator('#landing-menu')
  assert.ok(await menuButton.isVisible(), 'the Menu button shows on a phone')
  assert.equal(await menu.isVisible(), false, 'the menu starts closed')
  await menuButton.click()
  assert.equal(await menuButton.getAttribute('aria-expanded'), 'true')
  assert.equal(await menu.locator('a').count(), 6, 'all six sections are in the menu')
  await phone.keyboard.press('Escape')
  assert.equal(await menu.isVisible(), false, 'Escape closes the menu')
  assert.equal(
    await phone.evaluate(() => document.activeElement?.textContent?.trim()),
    'Menu',
    'focus returns to the Menu button',
  )
  await menuButton.click()
  await menu.getByRole('link', { name: 'Features' }).click()
  assert.equal(await menu.isVisible(), false, 'choosing a section closes the menu')
  assert.match(phone.url(), /#features$/, 'and goes to that section')
  assert.equal(
    await wide.getByRole('button', { name: 'Menu' }).isVisible(),
    false,
    'the Menu button does not show on a wide screen',
  )

  console.log('landing.spec.mjs: all checks passed')
} finally {
  await browser.close()
}
