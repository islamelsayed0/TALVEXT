import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  resolveEntitlements,
  type OrgBillingRow,
  type PlanGrantRow,
} from '@/lib/billing/entitlements'

/**
 * The three billing screens, rendered for real with the session, the
 * entitlement read and Stripe replaced by fakes (docs/DECISIONS.md
 * 2026-12-28).
 *
 * These used to be held by matching strings in the pages' source, because a
 * page needs a signed in session to render. A source match passes while the
 * page says something false, so the pages are rendered here instead and what
 * they SAY is read: where a cancellation leaves the organization, and
 * whether a page that sells something still opens for a waived organization.
 */

const PAGE = '/dashboard/settings/billing'

class Redirected extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`)
  }
}

const h = vi.hoisted(() => ({
  entitlements: null as unknown,
  stripeCalls: [] as string[],
}))

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ orgId: 'org_clerk_1' }) }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirected(url)
  },
  usePathname: () => '/dashboard/settings/billing',
  useRouter: () => ({ refresh: () => {} }),
}))
vi.mock('@/lib/auth/org-viewer', () => ({
  requireAdmin: async () => ({ isAdmin: true }),
  getActiveOrgViewer: async () => ({ isAdmin: true }),
}))
vi.mock('@/lib/billing/entitlements', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/billing/entitlements')>()),
  getEntitlements: async () => h.entitlements,
}))
// No screen here may reach Stripe to render what it says. The add on page's
// invoice preview is best effort by design, so a client that refuses is the
// page's own documented fallback.
vi.mock('@/lib/billing/stripe', () => ({
  stripeIsTestMode: () => true,
  createStripeClient: () => {
    h.stripeCalls.push('createStripeClient')
    throw new Error('no Stripe in this test')
  },
}))
vi.mock('@/lib/db/admin', () => ({ createAdminClient: () => ({}) }))

import AddonConfirmPage from '@/app/dashboard/settings/billing/addon/page'
import CancelSubscriptionPage from '@/app/dashboard/settings/billing/cancel/page'
import BillingSettingsPage from '@/app/dashboard/settings/billing/page'

// The clock the pages run on. Fixed, because "what happens after the paid
// period" depends on which of two dates comes first.
const NOW = new Date('2027-01-15T12:00:00Z')
const PERIOD_END = '2027-02-07T00:00:00Z'

function billing(overrides: Partial<OrgBillingRow> = {}): OrgBillingRow {
  return {
    plan: 'basic',
    status: 'active',
    ai_answers_included: 0,
    ai_addon: false,
    org_limit: 1,
    monitor_limit: 15,
    current_period_end: PERIOD_END,
    cancel_at_period_end: false,
    stripe_customer_id: 'cus_test',
    stripe_subscription_id: 'sub_test',
    clickwrap_accepted_at: '2026-12-27T12:00:00Z',
    clickwrap_terms_version: '2026-12-27',
    ...overrides,
  }
}

const PAID_PRO = { plan: 'pro', monitor_limit: null, ai_answers_included: 300 } as const

function grant(overrides: Partial<PlanGrantRow> = {}): PlanGrantRow {
  return {
    plan: 'pro',
    include_managed_ai: false,
    granted_at: '2026-12-27T10:00:00Z',
    ends_at: null,
    revoked_at: null,
    ...overrides,
  }
}

function organization(row: OrgBillingRow | null, g: PlanGrantRow | null) {
  h.entitlements = resolveEntitlements(row, g, NOW)
}

type Page = (props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) => Promise<ReactElement>

/** The page's words, tags stripped, or where it sent the browser instead. */
async function show(page: Page, query: Record<string, string> = {}): Promise<string> {
  try {
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve(query) }))
    return html
      .replace(/<!-- -->/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .replace(/ ([.,])/g, '$1')
  } catch (err) {
    if (err instanceof Redirected) return `REDIRECT ${err.url}`
    throw err
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  h.stripeCalls = []
  return () => {
    vi.useRealTimers()
  }
})

describe('where a cancellation leaves the organization: the two screens agree, and are right', () => {
  // The reviewer's table, one row a test. Each row is read on BOTH screens:
  // the confirmation before the cancel, and the notice after it is
  // scheduled. They used to work it out separately and both could be wrong.

  it('paid Pro with a Basic waiver that has no end: Basic, not Free', async () => {
    organization(billing(PAID_PRO), grant({ plan: 'basic' }))
    const confirm = await show(CancelSubscriptionPage, { op: 'cancel' })
    expect(confirm).toContain('Cancel your Pro subscription?')
    expect(confirm).toContain('After that the waiver keeps this organization on the Basic plan and nothing more is charged.')
    expect(confirm).not.toContain('moves to the Free tier')

    organization(billing({ ...PAID_PRO, cancel_at_period_end: true }), grant({ plan: 'basic' }))
    const notice = await show(BillingSettingsPage)
    expect(notice).toContain('Your subscription is scheduled to end on')
    expect(notice).toContain('Nothing more is charged after that, and the waiver keeps this organization on the Basic plan.')
    expect(notice).not.toContain('this organization then moves to the Free tier')
  })

  it('paid Basic with a Business waiver that ends before the paid period does: Free, not Business', async () => {
    const endsFirst = grant({ plan: 'business', ends_at: '2027-01-31T23:59:59.999Z' })

    organization(billing(), endsFirst)
    const confirm = await show(CancelSubscriptionPage, { op: 'cancel' })
    expect(confirm).toContain('After that this organization moves to the Free tier and nothing more is charged.')
    expect(confirm).not.toContain('the waiver keeps this organization')

    organization(billing({ cancel_at_period_end: true }), endsFirst)
    const notice = await show(BillingSettingsPage)
    expect(notice).toContain('Everything keeps working until then, and this organization then moves to the Free tier.')
    expect(notice).not.toContain('the waiver keeps this organization on the Business plan')
  })

  it('a subscription already scheduled to end before the waiver does: Free after the waiver, not the paid plan', async () => {
    const endsLater = grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' })
    organization(billing({ cancel_at_period_end: true }), endsLater)

    const notice = await show(BillingSettingsPage)
    // Until the waiver ends, the waiver holds the plan, and the notice says
    // until when.
    expect(notice).toContain(
      'Nothing more is charged after that, and the waiver keeps this organization on the Pro plan until June 30, 2027.',
    )
    // After it, nothing is left: the subscription went first.
    expect(notice).toContain('After June 30, 2027 this organization moves to the Free tier. Nothing is deleted.')
    expect(notice).not.toContain('stays on the Basic plan it pays for')
  })

  it('the same waiver beside a subscription that is NOT ending: the paid plan is what remains', async () => {
    organization(billing(), grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' }))
    const screen = await show(BillingSettingsPage)
    expect(screen).toContain('After June 30, 2027 this organization stays on the Basic plan it pays for.')
    // And "keep the plan" is only promised for as long as the waiver runs.
    expect(screen).toContain('keep the plan until then')
  })

  it('a waiver that outlasts the paid period says until when it holds', async () => {
    organization(billing(), grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' }))
    const confirm = await show(CancelSubscriptionPage, { op: 'cancel' })
    expect(confirm).toContain('the waiver keeps this organization on the Pro plan until June 30, 2027 and nothing more is charged')
  })

  it('no waiver at all: Free, as it always said', async () => {
    organization(billing(), null)
    expect(await show(CancelSubscriptionPage, { op: 'cancel' })).toContain(
      'After that this organization moves to the Free tier and nothing more is charged.',
    )
    organization(billing({ cancel_at_period_end: true }), null)
    expect(await show(BillingSettingsPage)).toContain(
      'Everything keeps working until then, and this organization then moves to the Free tier.',
    )
  })
})

describe('the cancel confirmation says only what the product does', () => {
  it('does not say monitors pause, because nothing pauses them', async () => {
    // Moving to Free blocks NEW systems past the limit. The ones already
    // there keep being checked: the sweep reads every active monitor,
    // whatever the plan.
    organization(billing(PAID_PRO), null)
    const confirm = await show(CancelSubscriptionPage, { op: 'cancel' })
    expect(confirm).not.toMatch(/pause/i)
    expect(confirm).toContain('the systems you already watch keep being checked')
    expect(confirm).toContain('Nothing is deleted')
  })

  it('has no hyphen in what it says', async () => {
    organization(billing(PAID_PRO), grant({ plan: 'basic', ends_at: '2027-06-30T23:59:59.999Z' }))
    const confirm = await show(CancelSubscriptionPage, { op: 'cancel' })
    const body = confirm.slice(confirm.indexOf('Everything keeps working'), confirm.indexOf('Access until'))
    expect(body.length).toBeGreaterThan(50)
    expect(body).not.toContain('-')
  })
})

describe('each screen is about the subscription, not the plan a waiver gives', () => {
  it('a waived organization with no subscription has nothing to cancel and no add on to buy', async () => {
    organization(null, grant({ plan: 'pro' }))
    expect(await show(CancelSubscriptionPage, { op: 'cancel' })).toBe(`REDIRECT ${PAGE}`)
    expect(await show(AddonConfirmPage, { op: 'add' })).toBe(`REDIRECT ${PAGE}`)
  })

  it('a waived organization that still pays can open the cancel confirmation', async () => {
    organization(billing(), grant({ plan: 'pro' }))
    expect(await show(CancelSubscriptionPage, { op: 'cancel' })).toContain(
      'Cancel your Basic subscription?',
    )
  })
})

describe('the add on confirmation does not open for a purchase a waiver covers', () => {
  it('sends a waived organization back instead of asking it to confirm $15 a month', async () => {
    // Paid Basic, and a Pro waiver granted while this page was a link on
    // the billing screen.
    organization(billing(), grant({ plan: 'pro', include_managed_ai: true }))
    expect(await show(AddonConfirmPage, { op: 'add' })).toBe(`REDIRECT ${PAGE}`)
    // Not even the preview was asked of Stripe.
    expect(h.stripeCalls).toEqual([])
  })

  it('still opens to REMOVE an add on the organization pays for', async () => {
    organization(
      billing({ ai_addon: true, ai_answers_included: 300 }),
      grant({ plan: 'pro', include_managed_ai: true }),
    )
    expect(await show(AddonConfirmPage, { op: 'remove' })).toContain('Remove the AI Chat add on?')
  })

  it('still opens to add it when there is no waiver', async () => {
    organization(billing(), null)
    expect(await show(AddonConfirmPage, { op: 'add' })).toContain('Add AI Chat for $15 a month?')
  })
})

describe('the billing screen sells nothing a waiver covers', () => {
  it('offers no plan to a waived organization, and does to a free one', async () => {
    organization(null, grant({ plan: 'pro' }))
    const waived = await show(BillingSettingsPage)
    expect(waived).toContain('Waived by Talvext. No end date.')
    expect(waived).not.toContain('Choose Pro')
    expect(waived).not.toContain('Upgrade')

    organization(null, null)
    expect(await show(BillingSettingsPage)).toContain('Choose Pro')
  })

  it('offers the add on to paid Basic, and not once a waiver covers the plan', async () => {
    organization(billing(), null)
    expect(await show(BillingSettingsPage)).toContain('Add AI Chat')

    organization(billing(), grant({ plan: 'pro' }))
    expect(await show(BillingSettingsPage)).not.toContain('Add AI Chat')
  })

  it('does not list managed AI answers for a waived plan that includes none', async () => {
    organization(null, grant({ plan: 'pro', include_managed_ai: false }))
    const without = await show(BillingSettingsPage)
    expect(without).toContain('Managed AI answers are not part of the waiver.')

    organization(null, grant({ plan: 'pro', include_managed_ai: true }))
    const withAnswers = await show(BillingSettingsPage)
    expect(withAnswers).not.toContain('Managed AI answers are not part of the waiver.')
  })
})
