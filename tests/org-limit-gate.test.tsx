import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BILLING_PATH, staysOpenOverLimit } from '@/lib/billing/org-limit-paths'

/**
 * An organization that is outside a person's plan allowance, and the one
 * page of it that must stay open to its admin (docs/DECISIONS.md
 * 2026-12-28).
 *
 * The case, from the review. An admin belongs to A and B. A's Business
 * waiver ends, so their allowance drops to one organization and B falls
 * outside it. B pays for Pro. The layout replaced EVERY page of B with the
 * limit screen, Billing included, so the one person who could cancel B's
 * subscription could not reach the page that cancels it, while the Terms
 * promise cancellation from that page at any time.
 *
 * The dashboard layout is rendered here for real, with the session, the
 * allowance check and the data reads replaced by fakes, and the shell
 * replaced by a pass through. What is read is what a person would see.
 */

const h = vi.hoisted(() => ({
  pathname: '/dashboard',
  isAdmin: true,
  access: { allowed: true } as
    | { allowed: true }
    | { allowed: false; allowance: number; position: number; total: number },
}))

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`)
  },
  usePathname: () => h.pathname,
}))
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_admin', orgId: 'org_b' }),
}))
vi.mock('@/lib/auth/org-viewer', () => ({
  getActiveOrgViewer: async () => ({ isAdmin: h.isAdmin }),
}))
vi.mock('@/lib/billing/org-access', () => ({ checkOrgAccess: async () => h.access }))
vi.mock('@/lib/billing/managed-ai', () => ({ chatEntryMode: async () => 'none' }))
vi.mock('@/lib/db/api-keys', () => ({ listKeyProviders: async () => [] }))
vi.mock('@/lib/db/heartbeat', () => ({ readSweepHeartbeat: async () => null }))
vi.mock('@/lib/db/incidents', () => ({ countOpenIncidents: async () => 0 }))
vi.mock('@/lib/db/inventory', () => ({ countLowStockItems: async () => 0 }))
vi.mock('@/lib/db/monitors', () => ({ countMonitorsDown: async () => 0 }))
vi.mock('@/lib/db/tickets', () => ({ countOpenTickets: async () => 0 }))
vi.mock('@/lib/monitoring/heartbeat', () => ({ sweepBannerCopy: () => null }))
vi.mock('@/app/dashboard/chat/ui', () => ({ toProviderOptions: () => [] }))
// The shell is the sidebar and the header. What it wraps is what is under
// test, so it is replaced by something that only wraps.
vi.mock('@/app/dashboard/_shell/dashboard-shell', () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => <div data-shell="">{children}</div>,
}))

import DashboardLayout from '@/app/dashboard/layout'
import { OrgLimitGate } from '@/app/dashboard/_shell/org-limit-gate'
import { OrgLimitScreen } from '@/app/dashboard/_shell/org-limit-screen'

const OVER_LIMIT = { allowed: false, allowance: 1, position: 2, total: 2 } as const

const THE_PAGE = 'THE PAGE THE PERSON ASKED FOR'
const LIMIT_HEADING = 'This organization is outside your plan'

/** The layout around a page, as the person at `pathname` sees it. */
async function see(pathname: string): Promise<string> {
  h.pathname = pathname
  const layout = (await DashboardLayout({
    children: <main id="main-content">{THE_PAGE}</main>,
  })) as ReactElement
  return renderToStaticMarkup(layout)
}

beforeEach(() => {
  h.pathname = '/dashboard'
  h.isAdmin = true
  h.access = { allowed: true }
})

describe('which paths stay open', () => {
  it('Billing and the confirmations under it', () => {
    expect(BILLING_PATH).toBe('/dashboard/settings/billing')
    expect(staysOpenOverLimit('/dashboard/settings/billing')).toBe(true)
    expect(staysOpenOverLimit('/dashboard/settings/billing/cancel')).toBe(true)
    expect(staysOpenOverLimit('/dashboard/settings/billing/addon')).toBe(true)
  })

  it('nothing else, however close the spelling', () => {
    for (const path of [
      '/dashboard',
      '/dashboard/settings',
      '/dashboard/settings/members',
      '/dashboard/settings/billing-history',
      '/dashboard/settings/billingx',
      '/dashboard/monitors',
      '/dashboard/tickets/dashboard/settings/billing',
      '/settings/billing',
      '',
    ]) {
      expect(staysOpenOverLimit(path), path).toBe(false)
    }
    expect(staysOpenOverLimit(null)).toBe(false)
    expect(staysOpenOverLimit(undefined)).toBe(false)
  })
})

describe('an admin of an organization over the limit', () => {
  beforeEach(() => {
    h.access = OVER_LIMIT
    h.isAdmin = true
  })

  it('reaches Billing, which is where the subscription is canceled', async () => {
    const seen = await see('/dashboard/settings/billing')
    expect(seen).toContain(THE_PAGE)
    expect(seen).not.toContain(LIMIT_HEADING)
  })

  it('reaches the cancel confirmation and the add on confirmation', async () => {
    for (const path of ['/dashboard/settings/billing/cancel', '/dashboard/settings/billing/addon']) {
      const seen = await see(path)
      expect(seen, path).toContain(THE_PAGE)
      expect(seen, path).not.toContain(LIMIT_HEADING)
    }
  })

  it('is still shown the limit screen everywhere else', async () => {
    for (const path of [
      '/dashboard',
      '/dashboard/monitors',
      '/dashboard/tickets',
      '/dashboard/settings',
      '/dashboard/settings/members',
      '/dashboard/settings/audit',
      '/dashboard/costs',
    ]) {
      const seen = await see(path)
      expect(seen, path).toContain(LIMIT_HEADING)
      expect(seen, path).not.toContain(THE_PAGE)
    }
  })

  it('is told on the limit screen that Billing is open, with a link to it', async () => {
    const seen = await see('/dashboard/monitors')
    expect(seen).toContain('Billing for this organization stays open to you as an admin.')
    expect(seen).toContain('you can manage or cancel that subscription')
    expect(seen).toMatch(/<a [^>]*href="\/dashboard\/settings\/billing"[^>]*>Billing page<\/a>/)
  })
})

describe('a member of an organization over the limit', () => {
  beforeEach(() => {
    h.access = OVER_LIMIT
    h.isAdmin = false
  })

  it('gets the limit screen on every page, Billing included', async () => {
    for (const path of ['/dashboard', '/dashboard/tickets', '/dashboard/settings/billing']) {
      const seen = await see(path)
      expect(seen, path).toContain(LIMIT_HEADING)
      expect(seen, path).not.toContain(THE_PAGE)
    }
  })

  it('is not pointed at a Billing page a member cannot use', async () => {
    const seen = await see('/dashboard')
    expect(seen).not.toContain('Billing page')
    expect(seen).not.toContain('stays open to you')
  })
})

describe('an organization inside the allowance', () => {
  it('is shown every page, for an admin and for a member', async () => {
    for (const isAdmin of [true, false]) {
      h.isAdmin = isAdmin
      for (const path of ['/dashboard', '/dashboard/settings/billing', '/dashboard/tickets']) {
        const seen = await see(path)
        expect(seen).toContain(THE_PAGE)
        expect(seen).not.toContain(LIMIT_HEADING)
      }
    }
  })
})

describe('the gate itself', () => {
  const gate = (pathname: string) => {
    h.pathname = pathname
    return renderToStaticMarkup(
      <OrgLimitGate limitScreen={<p>LIMIT</p>}>
        <p>PAGE</p>
      </OrgLimitGate>,
    )
  }

  it('shows one or the other, never both', () => {
    expect(gate('/dashboard/settings/billing')).toBe('<p>PAGE</p>')
    expect(gate('/dashboard/monitors')).toBe('<p>LIMIT</p>')
  })

  it('the limit screen keeps one h1 and the main landmark the skip link targets', () => {
    const html = renderToStaticMarkup(
      <OrgLimitScreen allowance={1} position={2} total={2} isAdmin />,
    )
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('<main id="main-content"')
    // A link inside a sentence is underlined, not just tinted.
    expect(html).toMatch(/<a class="[^"]*\bunderline\b[^"]*"[^>]*>Billing page<\/a>/)
  })
})
