'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { COMPUTERS_TABS } from './computers-tabs'

/**
 * The Computers section tabs. Monitors and Inventory each had a menu item of
 * their own; the menu now has one door for them and for Cloud costs, and
 * this is how an admin moves between them. Written the way the Settings tabs
 * are, so the two tab strips in the app look and behave as one. Rendered by
 * each of the pages, admin only by virtue of the pages themselves
 * (requireAdmin).
 */

export function ComputersNav() {
  const pathname = usePathname()
  return (
    <nav aria-label="Computers sections" className="mb-[18px] flex gap-2">
      {COMPUTERS_TABS.map((tab) => {
        const active = pathname.startsWith(tab.href)
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
              active
                ? 'border-(--toggle-border) bg-(--ghost-hover-bg) text-foreground'
                : 'border-transparent text-muted-foreground hover:bg-(--ghost-hover-bg) hover:text-foreground'
            }`}
          >
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}

/**
 * The strip as the glass pages place it: centered, above the headline. Every
 * Computers page renders this one, so the strip stays where it is when an
 * admin moves between the tabs.
 */
export function ComputersTabs() {
  return (
    <div className="flex justify-center pt-7 [&>nav]:mb-0">
      <ComputersNav />
    </div>
  )
}
