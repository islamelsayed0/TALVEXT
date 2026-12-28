'use client'

import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

import { staysOpenOverLimit } from '@/lib/billing/org-limit-paths'

/**
 * What an ADMIN sees in an organization that is outside their plan's
 * allowance: the limit screen on every page, except Billing, which stays
 * open (docs/DECISIONS.md 2026-12-28).
 *
 * Why a client component decides. A layout is rendered once and kept while
 * the person moves between the pages under it, so the layout cannot know
 * which page is showing; only the browser's own path can say. This reads it
 * and picks. Both moves are covered: arriving at Billing from the limit
 * screen opens it, and leaving Billing for any other page closes the product
 * again.
 *
 * The page is handed in already rendered, so on a page other than Billing an
 * admin's browser receives a page this component then does not show. That is
 * the organization's own admin and the organization's own data, which row
 * level security already lets them read; the limit is packaging, not a
 * security boundary (see the layout). A member is never given this gate: the
 * layout shows a member the limit screen alone.
 */
export function OrgLimitGate({
  limitScreen,
  children,
}: {
  limitScreen: ReactNode
  children: ReactNode
}) {
  const pathname = usePathname()
  return staysOpenOverLimit(pathname) ? children : limitScreen
}
