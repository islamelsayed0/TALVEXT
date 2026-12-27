import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { NAV } from '@/app/_landing/copy'
import { WIDE_HEADER_PX } from '@/app/_landing/frame'
import { LandingHeader } from '@/app/_landing/landing-header'

/**
 * Two glitches in the landing page's header, held shut:
 *
 *  1. The sticky header had no ground of its own, so section text ran
 *     through the links while scrolling.
 *  2. Below the width where the links fit, they vanished with nothing in
 *     their place: a phone had no menu at all.
 *
 * The header is rendered as the server sends it, which is what a phone has
 * before any script runs. The scroll and open states need a browser; those
 * are in tests/e2e/landing.spec.mjs. The footer's own checks moved to
 * tests/landing-copy.test.ts with the rest of the rendered page.
 */

const read = (file: string) =>
  readFileSync(path.resolve(__dirname, '..', file), 'utf8')

const html = renderToStaticMarkup(
  createElement(LandingHeader, {
    account: createElement('a', { href: '/sign-in' }, 'Sign in'),
    action: createElement('a', { href: '/sign-up' }, 'Start free'),
  }),
)

/** The opening tag of the first element matching a pattern. */
const tag = (pattern: RegExp) => html.match(pattern)?.[0] ?? ''

/** The Tailwind variant for the width where the header shows its links. */
const WIDE = `min-[${WIDE_HEADER_PX}px]`

describe('landing header: the phone menu', () => {
  const button = tag(/<button[^>]*>/)
  const menu = tag(/<nav[^>]*id="landing-menu"[^>]*>/)

  it('has a Menu button that only shows below the wide header', () => {
    expect(button).not.toBe('')
    expect(button).toContain(`${WIDE}:hidden`)
    expect(html).toMatch(/<button[^>]*>[\s\S]*Menu<\/button>/)
  })

  it('names the button by its text, not by an icon alone', () => {
    const icon = html.slice(html.indexOf('<button')).match(/<svg[^>]*>/)?.[0] ?? ''
    expect(icon).toContain('aria-hidden="true"')
  })

  it('wires the button to the list it opens, closed to begin with', () => {
    expect(button).toContain('aria-expanded="false"')
    expect(button).toContain('aria-controls="landing-menu"')
    expect(menu).toContain('hidden=""')
  })

  it('is big enough to tap', () => {
    // 44px, the WCAG 2.2 AA target size with room to spare (2.5.8 asks 24).
    expect(button).toContain('min-h-11')
  })

  it('holds every section link the wide menu holds, each one a full row', () => {
    const inMenu = html.slice(html.indexOf('id="landing-menu"'))
    for (const item of NAV) {
      expect(inMenu).toContain(`href="${item.href}"`)
      expect(inMenu).toContain(`>${item.label}</a>`)
    }
    const rows = [...inMenu.matchAll(/<a href="[^"]*" class="([^"]*)"/g)].map((m) => m[1])
    expect(rows).toHaveLength(NAV.length)
    for (const row of rows) expect(row).toContain('min-h-[52px]')
  })

  it('never shows the phone list and the wide links at once', () => {
    expect(menu).toContain(`${WIDE}:hidden`)
    const wide = tag(/<nav[^>]*aria-label="Sections"[^>]*>/)
    expect(wide).not.toContain('landing-menu')
    expect(wide).toMatch(new RegExp(`\\bhidden\\b.*${WIDE.replace(/[[\]]/g, '\\$&')}:flex`))
  })

  it('closes the open list when the window widens past the same width', () => {
    const source = read('src/app/_landing/landing-header.tsx')
    expect(source).toContain('window.matchMedia(`(min-width: ${WIDE_HEADER_PX}px)`)')
    // The class names are written out for Tailwind to find, so they are
    // held to the number the script uses.
    expect(source).toContain(`${WIDE}:hidden`)
    expect(source).toContain(`${WIDE}:flex`)
  })

  it('closes on Escape and hands focus back to the button', () => {
    const source = read('src/app/_landing/landing-header.tsx')
    const handler = source.slice(source.indexOf('const onKey'), source.indexOf('const onPointer'))
    expect(handler).toContain("e.key !== 'Escape'")
    expect(handler).toContain('setOpen(false)')
    expect(handler).toContain('buttonRef.current?.focus()')
  })

  it('keeps the account link the page hands in, beside the links and in the list', () => {
    expect(html.split('<a href="/sign-in">Sign in</a>')).toHaveLength(3)
    const inMenu = html.slice(html.indexOf('id="landing-menu"'))
    expect(inMenu).toContain('<a href="/sign-in">Sign in</a>')
  })

  it('shows the one primary action at every width', () => {
    const before = html.slice(0, html.indexOf('<button'))
    const action = before.lastIndexOf('<a href="/sign-up">Start free</a>')
    expect(action).toBeGreaterThan(-1)
    // Its own wrapper hides nothing: the nearest hidden wrapper before it
    // closes before the action starts.
    const hiddenWrapper = before.lastIndexOf(`class="hidden ${WIDE}:block"`)
    expect(before.indexOf('</div>', hiddenWrapper)).toBeLessThan(action)
  })
})

describe('landing header: solid ground on scroll', () => {
  const css = read('src/app/globals.css')
  const source = read('src/app/_landing/landing-header.tsx')

  it('is clear over the hero until the page moves', () => {
    expect(tag(/<header[^>]*>/)).not.toContain('data-solid')
  })

  it('stays pinned to the top', () => {
    expect(tag(/<header[^>]*>/)).toMatch(/\bsticky\b.*\btop-0\b/)
  })

  it('turns solid from the scroll position, and whenever the menu is open', () => {
    expect(source).toContain("window.addEventListener('scroll'")
    expect(source).toContain("data-solid={scrolled || open ? '' : undefined}")
  })

  it('has a ground to turn to: the page background, fully opaque', () => {
    const rule = css.match(/\.landing-header\[data-solid\]\s*\{[^}]*\}/)?.[0]
    expect(rule).toBeDefined()
    // Fully opaque. A see through ground brings the glitch straight back:
    // at 92% bright text still ghosted through behind the links.
    expect(rule).toMatch(/background-color:\s*var\(--background\);/)
    expect(rule).not.toMatch(/transparent|rgba|color-mix/)
  })
})
