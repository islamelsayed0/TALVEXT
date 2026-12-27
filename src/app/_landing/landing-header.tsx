'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { NAV } from './copy'

const NAV_LINK =
  'rounded-full px-[15px] py-[9px] text-[14.5px] font-medium text-secondary-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground'

/** How far the page moves before the header takes its solid ground. */
const SOLID_AFTER_PX = 8

/**
 * The landing page's header: the wordmark, the section links, and the
 * account link the page hands in.
 *
 * A client component for two reasons, both of them fixes:
 *
 *  1. Over the hero the header is clear, so the cable video shows through.
 *     Once the page has moved under it, it takes a solid ground, so section
 *     text never runs through the menu. That needs the scroll position.
 *  2. Below the md width the section links used to vanish with nothing in
 *     their place. A Menu button now opens them as a list under the header.
 *
 * The phone menu is a disclosure, not a dialog: the button carries
 * aria-expanded and aria-controls, the list sits right after it in the
 * reading order, and nothing traps focus. Escape closes it and puts focus
 * back on the button. Choosing a link, tapping outside, or widening the
 * window past md closes it too.
 *
 * The account link arrives as a prop so the signed in and signed out
 * branches stay with the page, which is where the rest of that logic lives.
 */
export function LandingHeader({ account }: { account: React.ReactNode }) {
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
    // The button only exists below md; a window widened past it would leave
    // an open menu with no way to close it.
    const wide = window.matchMedia('(min-width: 768px)')
    const onWide = () => {
      if (wide.matches) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    wide.addEventListener('change', onWide)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
      wide.removeEventListener('change', onWide)
    }
  }, [open])

  return (
    <header
      ref={headerRef}
      data-solid={scrolled || open ? '' : undefined}
      className="landing-header sticky top-0 z-50 px-8 py-[18px]"
    >
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-6">
        <Link
          href="#top"
          className="font-display text-[22px] font-semibold tracking-[-0.02em] text-foreground"
        >
          Talvext
        </Link>
        <nav
          aria-label="Sections"
          className="liquid-glass hidden items-center gap-0.5 rounded-full px-1.5 py-[5px] md:flex"
        >
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className={NAV_LINK}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-5">
          {account}
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={open}
            aria-controls="landing-menu"
            onClick={() => setOpen((v) => !v)}
            className="liquid-glass inline-flex min-h-11 items-center gap-2.5 rounded-full px-4 text-[14.5px] font-medium text-foreground md:hidden"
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
        className="mx-auto max-h-[calc(100dvh-84px)] max-w-[1240px] overflow-y-auto pt-3 md:hidden"
      >
        <ul>
          {NAV.map((item) => (
            <li key={item.href} className="border-t border-border">
              <Link
                href={item.href}
                onClick={() => setOpen(false)}
                className="flex min-h-[52px] items-center text-[17px] font-medium text-secondary-foreground transition-colors hover:text-foreground"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  )
}
