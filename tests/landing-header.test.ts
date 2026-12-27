import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { NAV } from '@/app/_landing/copy'
import { LandingHeader } from '@/app/_landing/landing-header'

/**
 * Three glitches on the landing page, held shut:
 *
 *  1. The sticky header had no ground of its own, so section text ran
 *     through the menu while scrolling.
 *  2. Below the md width the section links vanished with nothing in their
 *     place: a phone had no menu at all.
 *  3. The footer sat outside the solid page ground, so the fixed video
 *     showed behind it.
 *
 * The header is rendered as the server sends it, which is what a phone has
 * before any script runs. The scroll and open states need a browser; those
 * are in tests/e2e/landing.spec.mjs.
 */

const read = (file: string) =>
  readFileSync(path.resolve(__dirname, '..', file), 'utf8')

const html = renderToStaticMarkup(
  createElement(LandingHeader, {
    account: createElement('a', { href: '/sign-in' }, 'Sign in'),
  }),
)

/** The opening tag of the first element matching a pattern. */
const tag = (pattern: RegExp) => html.match(pattern)?.[0] ?? ''

describe('landing header: the phone menu', () => {
  const button = tag(/<button[^>]*>/)
  const menu = tag(/<nav[^>]*id="landing-menu"[^>]*>/)

  it('has a Menu button that only shows below md', () => {
    expect(button).not.toBe('')
    expect(button).toContain('md:hidden')
    expect(html).toMatch(/<button[^>]*>[\s\S]*Menu<\/button>/)
  })

  it('names the button by its text, not by an icon alone', () => {
    const icon = tag(/<svg[^>]*>/)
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

  it('holds every section link the wide menu holds', () => {
    const inMenu = html.slice(html.indexOf('id="landing-menu"'))
    for (const item of NAV) {
      expect(inMenu).toContain(`href="${item.href}"`)
      expect(inMenu).toContain(`>${item.label}</a>`)
    }
  })

  it('never shows the phone list and the wide menu at once', () => {
    expect(menu).toContain('md:hidden')
    const wide = tag(/<nav[^>]*liquid-glass[^>]*>/)
    expect(wide).toMatch(/\bhidden\b.*\bmd:flex\b/)
  })

  it('keeps the account link the page hands in', () => {
    expect(html).toContain('<a href="/sign-in">Sign in</a>')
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

describe('landing footer', () => {
  const page = read('src/app/page.tsx')
  const footerAt = page.indexOf('<SiteFooter')
  const wrapper = page.slice(page.lastIndexOf('<div', footerAt), footerAt)

  it('sits on the solid page ground, so the video is not behind it', () => {
    expect(wrapper).toContain('bg-background')
  })

  it('has no bare margin above it for the video to show through', () => {
    expect(wrapper).not.toMatch(/\bmt-\d/)
    expect(wrapper).toContain('pt-32')
  })
})
