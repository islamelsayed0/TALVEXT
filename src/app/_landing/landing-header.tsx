'use client'

import { useEffect, useRef, useState } from 'react'

import { LogoMark } from '@/components/brand/logo-mark'

import { NAV } from './copy'
import { WIDE_HEADER_PX, WRAP } from './frame'
import { isObscured, watchFocusLeaving } from './menu-focus'

const NAV_LINK =
  'rounded-full px-3.5 py-2.5 text-[14.5px] font-medium whitespace-nowrap text-secondary-foreground transition-colors duration-150 hover:bg-white/[0.06] hover:text-foreground pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

const MENU_LINK =
  'flex min-h-[52px] items-center text-[17px] font-medium text-secondary-foreground transition-colors duration-150 hover:text-foreground'

/** How far the page moves before the header takes its solid ground. */
const SOLID_AFTER_PX = 8

/**
 * The landing page's header: the mark and the name, the section links, and
 * the two account pieces the page hands in.
 *
 * A client component for two reasons:
 *
 *  1. Over the hero the header is clear, so the moving background shows
 *     through. Once the page has moved under it, it takes a solid ground, so
 *     section text never runs through the links. That needs the scroll
 *     position.
 *  2. Below 900px the section links do not fit beside the name and the two
 *     account pieces. A Menu button opens them as a list under the header.
 *
 * The phone menu is a disclosure, not a dialog: the button carries
 * aria-expanded and aria-controls, the list follows it in the reading order,
 * and nothing traps focus. Escape closes it and puts focus back on the
 * button. Choosing a link, tapping outside, or widening the window past
 * 900px closes it too. So does keyboard focus landing anywhere outside the
 * header: Tab past the last link goes on into the page, and an open menu
 * would cover the control that focus had just reached (see menu-focus.ts).
 *
 * The account pieces arrive as props so the signed in and signed out
 * branches stay with the page, which is where the rest of that logic lives:
 * `account` is the quiet link (Sign in, or Dashboard), shown beside the
 * links on a wide screen and as the last row of the phone menu, and `action`
 * is the one primary button, shown at every width.
 */
export function LandingHeader({
  account,
  action,
}: {
  account: React.ReactNode
  action: React.ReactNode
}) {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const headerRef = useRef<HTMLElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const sync = () => setScrolled(window.scrollY > SOLID_AFTER_PX)
    sync()
    window.addEventListener('scroll', sync, { passive: true })
    return () => window.removeEventListener('scroll', sync)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    const onPointer = (e: PointerEvent) => {
      if (!headerRef.current?.contains(e.target as Node)) setOpen(false)
    }
    // The button only exists below the wide header; a window widened past
    // it would leave an open menu with no way to close it.
    const wide = window.matchMedia(`(min-width: ${WIDE_HEADER_PX}px)`)
    const onWide = () => {
      if (wide.matches) setOpen(false)
    }
    // Focus has moved into the page: close, then make sure the control it
    // moved to is in view. Closing takes the menu's height out of the page,
    // so the control can end up under the pinned header or off the window.
    // Checked on the next frame, when the menu is gone, and only moved if
    // it needs to be.
    const stopWatchingFocus = watchFocusLeaving(
      document,
      () => headerRef.current,
      (focused) => {
        setOpen(false)
        requestAnimationFrame(() => {
          const header = headerRef.current
          if (!header || !(focused instanceof HTMLElement)) return
          if (document.activeElement !== focused) return
          if (
            isObscured(
              focused.getBoundingClientRect(),
              header.getBoundingClientRect().bottom,
              window.innerHeight,
            )
          ) {
            focused.scrollIntoView({ block: 'center' })
          }
        })
      },
    )
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    wide.addEventListener('change', onWide)
    return () => {
      stopWatchingFocus()
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
      wide.removeEventListener('change', onWide)
    }
  }, [open])

  return (
    <header
      ref={headerRef}
      data-solid={scrolled || open ? '' : undefined}
      className="landing-header sticky top-0 z-50"
    >
      <div
        className={`${WRAP} flex min-h-16 items-center justify-between gap-5 max-[359px]:gap-2`}
      >
        <a
          href="#top"
          className="inline-flex min-h-11 items-center gap-2.5 font-display text-[21px] font-semibold tracking-[-0.02em] text-foreground max-[359px]:gap-2 max-[359px]:text-[19px]"
        >
          <LogoMark size={26} />
          Talvext
        </a>
        <nav aria-label="Sections" className="hidden items-center gap-0.5 min-[900px]:flex">
          {NAV.map((item) => (
            <a key={item.href} href={item.href} className={NAV_LINK}>
              {item.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-1.5">
          <div className="hidden min-[900px]:block">{account}</div>
          {action}
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={open}
            aria-controls="landing-menu"
            onClick={() => setOpen((v) => !v)}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-(color:--ghost-border) px-4 text-[14.5px] font-medium whitespace-nowrap text-foreground transition-colors duration-150 hover:border-(color:--ghost-border-hover) max-[359px]:px-3 min-[900px]:hidden"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden
              focusable="false"
            >
              {open ? (
                <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
              ) : (
                <path d="M2.5 5h11M2.5 11h11" />
              )}
            </svg>
            Menu
          </button>
        </div>
      </div>

      <nav
        id="landing-menu"
        aria-label="Sections"
        hidden={!open}
        className={`${WRAP} max-h-[calc(100dvh-64px)] overflow-y-auto pb-3 min-[900px]:hidden`}
      >
        <ul>
          {NAV.map((item) => (
            <li key={item.href} className="border-t border-border">
              <a href={item.href} onClick={() => setOpen(false)} className={MENU_LINK}>
                {item.label}
              </a>
            </li>
          ))}
          {/* The account link is the page's own, drawn here as one more row.
              It leaves the page, so it has nothing to close. */}
          <li className="border-t border-border [&_a]:flex [&_a]:min-h-[52px] [&_a]:items-center [&_a]:px-0 [&_a]:text-[17px]">
            {account}
          </li>
        </ul>
      </nav>
    </header>
  )
}
