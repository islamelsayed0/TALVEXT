import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { NAV } from '@/app/_landing/copy'
import { WIDE_HEADER_PX } from '@/app/_landing/frame'
import { LandingHeader } from '@/app/_landing/landing-header'
import { isObscured, isOutside, watchFocusLeaving } from '@/app/_landing/menu-focus'

/**
 * Three glitches in the landing page's header, held shut:
 *
 *  1. The sticky header had no ground of its own, so section text ran
 *     through the links while scrolling.
 *  2. Below the width where the links fit, they vanished with nothing in
 *     their place: a phone had no menu at all.
 *  3. The open phone menu stayed open when keyboard focus moved on into the
 *     page, and on a short screen it covered the control that had focus.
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

  it('closes when focus lands outside the header, through the one watcher', () => {
    const source = read('src/app/_landing/landing-header.tsx')
    const effect = source.slice(source.indexOf('if (!open) return'), source.indexOf('}, [open])'))
    // Wired to the document and to this header, only while the menu is open.
    expect(effect).toMatch(/watchFocusLeaving\(\s*document,\s*\(\) => headerRef\.current,/)
    const onLeave = effect.slice(effect.indexOf('(focused) => {'))
    expect(onLeave).toContain('setOpen(false)')
    // And the watcher is taken off again with the other listeners.
    expect(effect).toMatch(/return \(\) => \{\s*stopWatchingFocus\(\)/)
    // The control that took focus is brought into view only if it needs it.
    expect(onLeave).toContain('isObscured(')
    expect(onLeave).toContain("focused.scrollIntoView({ block: 'center' })")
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

/**
 * The focus watcher, driven by a stand in for the document. A node here is
 * anything with a nodeType; the header contains exactly the nodes it is
 * given. There is no browser in this suite, so what a browser does with Tab
 * is in tests/e2e/landing.spec.mjs.
 */
describe('landing header: focus that leaves an open menu', () => {
  const node = (name: string) => ({ nodeType: 1, name }) as unknown as Node
  const menuLink = node('menu link')
  const menuButton = node('Menu button')
  const heroButton = node('Start free, in the page')
  const header = {
    contains: (other: Node | null) => other === menuLink || other === menuButton,
  }

  /** A document that keeps its listeners, so the test can fire them. */
  function fakeDocument() {
    const listeners = new Map<string, Set<(e: Event) => void>>()
    return {
      addEventListener: (type: string, fn: (e: Event) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: (e: Event) => void) => {
        listeners.get(type)?.delete(fn)
      },
      focusLandsOn: (target: unknown) => {
        for (const fn of listeners.get('focusin') ?? []) fn({ target } as Event)
      },
      listening: () => [...listeners].filter(([, fns]) => fns.size > 0).map(([type]) => type),
    }
  }
  const asDocument = (d: ReturnType<typeof fakeDocument>) =>
    d as unknown as Pick<Document, 'addEventListener' | 'removeEventListener'>

  it('tells the header when focus lands on a control in the page', () => {
    const doc = fakeDocument()
    const left: Node[] = []
    watchFocusLeaving(asDocument(doc), () => header, (focused) => left.push(focused))

    doc.focusLandsOn(heroButton)

    expect(left).toEqual([heroButton])
  })

  it('says nothing while focus moves about inside the header', () => {
    const doc = fakeDocument()
    const left: Node[] = []
    watchFocusLeaving(asDocument(doc), () => header, (focused) => left.push(focused))

    doc.focusLandsOn(menuLink)
    doc.focusLandsOn(menuButton)
    doc.focusLandsOn(menuLink)

    expect(left).toEqual([])
  })

  it('listens for focus arriving, never for focus leaving', () => {
    // A blur also fires when a tap lands on something that takes no focus.
    // In Safari that includes the Menu button, and closing on it would let
    // the same tap open the menu straight back.
    const doc = fakeDocument()
    watchFocusLeaving(asDocument(doc), () => header, () => {})
    expect(doc.listening()).toEqual(['focusin'])
  })

  it('ignores focus that lands on nothing, or on something that is not an element', () => {
    const doc = fakeDocument()
    const left: Node[] = []
    watchFocusLeaving(asDocument(doc), () => header, (focused) => left.push(focused))

    doc.focusLandsOn(null)
    doc.focusLandsOn({ not: 'a node' })

    expect(left).toEqual([])
    expect(isOutside(header, null)).toBe(false)
    expect(isOutside(null, heroButton)).toBe(false)
    expect(isOutside(header, heroButton)).toBe(true)
    expect(isOutside(header, menuLink)).toBe(false)
  })

  it('stops when it is told to, and leaves no listener behind', () => {
    const doc = fakeDocument()
    const left: Node[] = []
    const stop = watchFocusLeaving(asDocument(doc), () => header, (focused) => left.push(focused))

    stop()
    doc.focusLandsOn(heroButton)

    expect(left).toEqual([])
    expect(doc.listening()).toEqual([])
  })

  it('reads the header at the moment focus moves, not when it began to watch', () => {
    const doc = fakeDocument()
    const left: Node[] = []
    let current: typeof header | null = null
    watchFocusLeaving(asDocument(doc), () => current, (focused) => left.push(focused))

    doc.focusLandsOn(heroButton) // no header yet: nothing to have left
    current = header
    doc.focusLandsOn(heroButton)

    expect(left).toEqual([heroButton])
  })

  it('knows a control under the pinned header, or off the window, from one in view', () => {
    const HEADER_BOTTOM = 64
    const WINDOW = 360
    // In view, clear of the header.
    expect(isObscured({ top: 64, bottom: 108 }, HEADER_BOTTOM, WINDOW)).toBe(false)
    expect(isObscured({ top: 200, bottom: 244 }, HEADER_BOTTOM, WINDOW)).toBe(false)
    expect(isObscured({ top: 316, bottom: 360 }, HEADER_BOTTOM, WINDOW)).toBe(false)
    // Partly or wholly under the header.
    expect(isObscured({ top: 40, bottom: 84 }, HEADER_BOTTOM, WINDOW)).toBe(true)
    expect(isObscured({ top: 0, bottom: 44 }, HEADER_BOTTOM, WINDOW)).toBe(true)
    // Above the window, and below it.
    expect(isObscured({ top: -200, bottom: -156 }, HEADER_BOTTOM, WINDOW)).toBe(true)
    expect(isObscured({ top: 340, bottom: 384 }, HEADER_BOTTOM, WINDOW)).toBe(true)
  })
})
