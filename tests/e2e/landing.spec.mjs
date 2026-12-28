import assert from 'node:assert/strict'

import { chromium } from 'playwright'

/**
 * End to end checks for the public landing page, in the same hand run idiom as
 * the other specs here (base playwright, no runner yet):
 *
 *   BASE_URL=http://localhost:3000 node tests/e2e/landing.spec.mjs
 *
 * What only a running browser can judge: the page renders with every picture
 * loaded at the right size for the screen, nothing scrolls sideways or jumps
 * while loading, the header takes a solid ground once the page moves, a phone
 * has a menu that opens, closes and reaches every section, and that gets out
 * of the way when keyboard focus leaves it on a short screen, the moving
 * background plays without sound, stops on request and stays still for
 * someone who asked for reduced motion, and the sign up button reaches the
 * sign up widget.
 *
 * Three switches, for running it somewhere other than the app itself:
 *   LANDING_PATH   the page's path, when it is not "/"
 *   SKIP_SIGN_UP   set to skip the step that needs the sign in service
 *   PW_CHANNEL     a browser channel, e.g. "chrome", when the bundled
 *                  browser is not installed
 */

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000'
const PATH = process.env.LANDING_PATH ?? '/'
const URL = `${BASE_URL}${PATH}`

const SECTIONS = ['systems', 'outages', 'support', 'tickets', 'documents', 'costs', 'live', 'price', 'built', 'start']
const PICTURES = ['dashboard', 'systems', 'outages', 'support', 'tickets', 'documents', 'costs']

const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL })

/** Open the page, then walk down it so the pictures further down load. */
async function open(options) {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.__shift = 0
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__shift += entry.value
    }).observe({ type: 'layout-shift', buffered: true })
  })
  const res = await page.goto(URL, { waitUntil: 'load' })
  assert.equal(res?.status(), 200, 'landing should return 200')
  // The header's script has run once the Menu button answers to a click, and
  // the simplest sign of that is the scroll listener having set its state.
  await page.waitForTimeout(800)
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  for (let y = 0; y < height; y += 600) {
    await page.evaluate((to) => window.scrollTo(0, to), y)
    await page.waitForTimeout(100)
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(400)
  return page
}

const overflow = (p) =>
  p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const headerBg = (p) =>
  p.evaluate(() => getComputedStyle(document.querySelector('header')).backgroundColor)
const video = (p) =>
  p.evaluate(() => {
    const v = document.querySelector('video')
    return { paused: v.paused, time: v.currentTime, muted: v.muted, volume: v.volume, controls: v.controls }
  })

try {
  // 1. The page renders: the headline, one h1, every section in order, and
  //    every picture loaded.
  const wide = await open({ viewport: { width: 1440, height: 900 } })
  assert.equal(await wide.locator('h1').count(), 1, 'one h1')
  assert.match(await wide.locator('h1').innerText(), /Your office IT,\s+in plain sentences\./, 'hero renders')
  assert.equal(await wide.title(), 'Talvext: your office IT, in plain sentences')
  assert.deepEqual(
    await wide.evaluate(() => [...document.querySelectorAll('main section[id]')].map((s) => s.id)),
    ['top', ...SECTIONS],
    'the sections, in order',
  )
  for (const shot of PICTURES) {
    const img = wide.locator(`img[src*="screen-${shot}-"]`).first()
    assert.ok(await img.count(), `the ${shot} picture is on the page`)
    assert.ok(await img.evaluate((el) => el.complete && el.naturalWidth > 0), `the ${shot} picture loaded`)
    assert.match(await img.evaluate((el) => el.currentSrc), new RegExp(`screen-${shot}-desktop-`), `${shot}: a wide screen gets the wide cut`)
  }
  assert.equal(await wide.locator('img').count(), PICTURES.length, 'no other images')

  // 2. Rendered prose keeps the no hyphen rule, and gives no email address.
  const text = await wide.evaluate(() => document.body.innerText)
  assert.deepEqual(text.split(/\s+/).filter((w) => w.includes('-')), [], 'no hyphens in rendered landing text')
  assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, 'no email address on the page')

  // 3. Nothing scrolls sideways and nothing jumps while loading, from the
  //    narrowest phone through a folding phone open to a wide screen.
  for (const width of [320, 344, 390, 673, 717, 768, 1180, 1440]) {
    const p = await open({ viewport: { width, height: 900 } })
    assert.ok((await overflow(p)) <= 0, `no horizontal scroll at ${width}px`)
    const shift = await p.evaluate(() => window.__shift)
    assert.ok(shift < 0.02, `nothing jumps while loading at ${width}px (shift ${shift})`)
    const lines = await p.evaluate(() =>
      [...document.querySelectorAll('h1 span')].map((s) => Math.round(s.getBoundingClientRect().height / parseFloat(getComputedStyle(s).lineHeight))),
    )
    assert.deepEqual(lines, [1, 1], `the headline is two lines at ${width}px`)
    const cut = width < 640 ? 'phone' : width < 1000 ? 'tablet' : 'desktop'
    assert.match(
      await p.locator('img').first().evaluate((el) => el.currentSrc),
      new RegExp(`screen-dashboard-${cut}-`),
      `${width}px gets the ${cut} cut of the first picture`,
    )
    await p.context().close()
  }

  // 4. The header is clear over the hero and solid once the page has moved.
  assert.equal(await headerBg(wide), 'rgba(0, 0, 0, 0)', 'header is clear at the top')
  await wide.evaluate(() => window.scrollTo(0, 1500))
  await wide.waitForTimeout(400)
  assert.match(await headerBg(wide), /^rgb\(/, 'header is opaque after scrolling')

  // 5. The footer sits on solid ground directly under the page, and carries
  //    the legal links.
  const foot = await wide.evaluate(() => {
    const footer = document.querySelector('footer')
    const main = document.querySelector('main')
    return {
      bg: getComputedStyle(footer).backgroundColor,
      gap: footer.getBoundingClientRect().top - main.getBoundingClientRect().bottom,
      links: [...footer.querySelectorAll('a')].map((a) => a.getAttribute('href')),
    }
  })
  assert.match(foot.bg, /^rgb\(/, 'footer ground is opaque')
  assert.ok(Math.abs(foot.gap) < 1, `no gap between the page and the footer (${foot.gap}px)`)
  for (const href of ['/terms', '/privacy', '/accessibility']) assert.ok(foot.links.includes(href), `${href} is in the footer`)

  // 6. The moving background: silent, playing behind the hero, stopped by
  //    its button, stopped while the hero is off screen.
  await wide.evaluate(() => window.scrollTo(0, 0))
  await wide.getByRole('button', { name: 'Pause background' }).waitFor({ timeout: 15000 })
  const playing = await video(wide)
  assert.equal(playing.paused, false, 'the background plays')
  assert.equal(playing.muted, true, 'muted')
  assert.equal(playing.volume, 0, 'volume pinned to zero')
  assert.equal(playing.controls, false, 'no controls')
  assert.equal(await wide.locator('audio').count(), 0, 'no audio element')
  await wide.getByRole('button', { name: 'Pause background' }).click()
  // The label follows the video's own pause event, so wait for it.
  await wide.getByRole('button', { name: 'Play background' }).waitFor({ timeout: 5000 })
  assert.equal((await video(wide)).paused, true, 'the button stops it')
  await wide.getByRole('button', { name: 'Play background' }).click()
  await wide.getByRole('button', { name: 'Pause background' }).waitFor()
  await wide.evaluate(() => window.scrollTo(0, 3000))
  await wide.waitForTimeout(500)
  assert.equal((await video(wide)).paused, true, 'it stops while the hero is off screen')

  // 7. Someone who asked for reduced motion gets a still hero, and the video
  //    is not fetched until they ask for it.
  const stillContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const still = await stillContext.newPage()
  const fetched = []
  still.on('request', (r) => fetched.push(r.url()))
  await still.goto(URL, { waitUntil: 'load' })
  await still.getByRole('button', { name: 'Play background' }).waitFor()
  await still.waitForTimeout(1200)
  assert.equal((await video(still)).paused, true, 'still for reduced motion')
  assert.ok(fetched.some((u) => u.endsWith('/landing/hero-poster.jpg')), 'the poster is shown')
  assert.ok(!fetched.some((u) => u.endsWith('/landing/hero.mp4')), 'the video is not fetched')
  await still.getByRole('button', { name: 'Play background' }).click()
  await still.getByRole('button', { name: 'Pause background' }).waitFor({ timeout: 15000 })
  await stillContext.close()

  // 8. A phone has a menu: it opens, holds every section link and the
  //    account link, closes on Escape with focus back on the button, and
  //    closes when a link is chosen.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const menuButton = phone.getByRole('button', { name: 'Menu' })
  const menu = phone.locator('#landing-menu')
  assert.ok(await menuButton.isVisible(), 'the Menu button shows on a phone')
  assert.equal(await menu.isVisible(), false, 'the menu starts closed')
  await menuButton.click()
  assert.equal(await menuButton.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(
    await menu.locator('a').allInnerTexts(),
    ['Product', 'Price', 'How it is built', 'Source', 'Sign in'],
    'the four section links and the account link are in the menu',
  )
  await phone.waitForTimeout(400) // the ground fades in over 200ms
  assert.match(await headerBg(phone), /^rgb\(/, 'the header is solid while the menu is open')
  await phone.keyboard.press('Escape')
  assert.equal(await menu.isVisible(), false, 'Escape closes the menu')
  assert.equal(
    await phone.evaluate(() => document.activeElement?.textContent?.trim()),
    'Menu',
    'focus returns to the Menu button',
  )
  await menuButton.click()
  await menu.getByRole('link', { name: 'Price' }).click()
  assert.equal(await menu.isVisible(), false, 'choosing a section closes the menu')
  assert.match(phone.url(), /#price$/, 'and goes to that section')
  await phone.waitForTimeout(400)
  const landed = await phone.evaluate(() => ({
    heading: document.getElementById('h-price').getBoundingClientRect().top,
    header: document.querySelector('header').getBoundingClientRect().bottom,
  }))
  assert.ok(landed.heading >= landed.header, 'the heading it jumps to is clear of the pinned header')

  // 8b. Keyboard focus that leaves the open menu closes it. The menu is a
  //     disclosure, so Tab past its last link goes on into the page. On a
  //     short screen (a phone on its side, a zoomed browser) the pinned
  //     header and its open menu fill the window, and the control that took
  //     focus used to sit behind them.
  const short = await open({ viewport: { width: 740, height: 360 } })
  const shortButton = short.getByRole('button', { name: 'Menu' })
  const shortMenu = short.locator('#landing-menu')
  await shortButton.click()
  assert.equal(await shortMenu.isVisible(), true, 'the menu opens on a short screen')
  const filled = await short.evaluate(
    () => document.querySelector('header').getBoundingClientRect().bottom / window.innerHeight,
  )
  assert.ok(filled > 0.8, `the open menu fills most of a short screen (${filled})`)
  // Tab from the button walks into the menu, and the menu stays open.
  await shortButton.focus()
  await short.keyboard.press('Tab')
  assert.equal(
    await short.evaluate(() => document.activeElement?.closest('#landing-menu') !== null),
    true,
    'Tab from the button reaches the first link in the menu',
  )
  assert.equal(await shortMenu.isVisible(), true, 'moving within the menu keeps it open')
  // Tab from its last link leaves the header.
  await shortMenu.locator('a').last().focus()
  assert.equal(await shortMenu.isVisible(), true, 'the last link takes focus with the menu open')
  await short.keyboard.press('Tab')
  await short.waitForTimeout(400)
  assert.equal(await shortMenu.isVisible(), false, 'Tab out of the menu closes it')
  assert.equal(await shortButton.getAttribute('aria-expanded'), 'false')
  const focused = await short.evaluate(() => {
    const el = document.activeElement
    const header = document.querySelector('header')
    const r = el.getBoundingClientRect()
    const atCenter = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return {
      tag: el.tagName,
      inHeader: header.contains(el),
      top: r.top,
      bottom: r.bottom,
      headerBottom: header.getBoundingClientRect().bottom,
      viewport: window.innerHeight,
      onTop: atCenter !== null && (atCenter === el || el.contains(atCenter)),
    }
  })
  assert.notEqual(focused.tag, 'BODY', 'focus went to a control, not to nothing')
  assert.equal(focused.inHeader, false, 'focus is in the page now')
  assert.ok(
    focused.top >= focused.headerBottom - 0.5,
    `the focused control is below the pinned header (${focused.top} against ${focused.headerBottom})`,
  )
  assert.ok(
    focused.bottom <= focused.viewport + 0.5,
    `the focused control is inside the window (${focused.bottom} of ${focused.viewport})`,
  )
  assert.equal(focused.onTop, true, 'nothing is drawn over the focused control')
  await short.context().close()
  assert.equal(
    await wide.getByRole('button', { name: 'Menu' }).isVisible(),
    false,
    'the Menu button does not show on a wide screen',
  )

  // 9. Every control on a touch screen has room for a finger.
  const small = await phone.evaluate(() =>
    [...document.querySelectorAll('a, button')]
      .map((e) => [e.textContent.trim(), e.getBoundingClientRect()])
      .filter(([, r]) => r.width > 0 && (r.width < 43.5 || r.height < 43.5))
      .map(([t, r]) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`),
  )
  assert.deepEqual(small, [], 'no target under 44px on a phone')

  // 10. The nonprofit request goes to the repository's issues, and nothing
  //     links to the pricing page.
  assert.equal(
    await wide.getByRole('link', { name: 'Open an issue on GitHub' }).getAttribute('href'),
    'https://github.com/islamelsayed0/TALVEXT/issues/new',
  )
  assert.equal(await wide.locator('a[href*="pricing"]').count(), 0, 'no link to the pricing page')

  // 11. The signed out sign up button really reaches the sign up widget.
  if (!process.env.SKIP_SIGN_UP) {
    await wide.evaluate(() => window.scrollTo(0, 0))
    await wide.getByRole('link', { name: 'Start free' }).first().click()
    await wide.waitForURL(/\/sign-up/, { timeout: 15000 })
    await wide.waitForSelector('.cl-rootBox', { timeout: 20000 })
    console.log('sign up CTA reaches the Clerk widget')
  }

  console.log('landing.spec.mjs: all checks passed')
} finally {
  await browser.close()
}
