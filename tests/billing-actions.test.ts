import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  resolveEntitlements,
  type Entitlements,
  type OrgBillingRow,
  type PlanGrantRow,
} from '@/lib/billing/entitlements'

/**
 * The billing server actions, run for real with Stripe, the session and the
 * database replaced by fakes (docs/DECISIONS.md 2026-12-28).
 *
 * What is real: the four actions, the checkout rules, the entitlement
 * resolver and the waiver rule. What is fake: who is signed in, the Stripe
 * client (every method a spy, so every request the action WOULD have made is
 * on record), and the four data layer calls.
 *
 * Two promises are held here, and both used to be held only by what the
 * billing page chose to render. A page can be hours old when its form is
 * submitted, so the page is not where they can be kept.
 *
 *   - A waived organization cannot be charged for what its waiver covers.
 *     The measure is requests, not source text: no checkout session is
 *     created and no subscription is given a new item.
 *   - An organization has one open checkout, however many admins click.
 */

const NOW = new Date('2027-01-15T12:00:00Z')
const PAGE = '/dashboard/settings/billing'
const ORG_UUID = '6f0c9f5e-3c1e-4c66-9a51-0d2f3b7a1e11'
const CLERK_ORG = 'org_clerk_1'

/** next/navigation's redirect never returns. Neither does this one. */
class Redirected extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`)
  }
}

const h = vi.hoisted(() => ({
  isAdmin: true,
  entitlements: null as unknown,
  /** The organization's one checkout slot, as org_billing holds it. */
  slot: null as string | null,
  stripe: {
    checkout: { sessions: { create: vi.fn(), retrieve: vi.fn(), expire: vi.fn() } },
    prices: { list: vi.fn() },
    subscriptions: { retrieve: vi.fn(), update: vi.fn(), create: vi.fn() },
    billingPortal: { sessions: { create: vi.fn() } },
  },
  billing: {
    billingOrgUuid: vi.fn(),
    recordClickwrapAcceptance: vi.fn(),
    readCheckoutSessionId: vi.fn(),
    claimCheckoutSession: vi.fn(),
  },
}))

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ orgId: 'org_clerk_1' }) }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ origin: 'https://app.talvext.test' }),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirected(url)
  },
}))
vi.mock('@/lib/auth/org-viewer', () => ({
  getActiveOrgViewer: async () => ({ isAdmin: h.isAdmin }),
}))
vi.mock('@/lib/billing/entitlements', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/billing/entitlements')>()),
  getEntitlements: async () => h.entitlements,
}))
vi.mock('@/lib/billing/stripe', () => ({ createStripeClient: () => h.stripe }))
vi.mock('@/lib/db/admin', () => ({ createAdminClient: () => ({ marker: 'service role' }) }))
vi.mock('@/lib/db/billing', () => h.billing)

import {
  setAiAddonAction,
  setCancelAtPeriodEndAction,
  startCheckoutAction,
} from '@/app/dashboard/settings/billing/actions'

function billing(overrides: Partial<OrgBillingRow> = {}): OrgBillingRow {
  return {
    plan: 'basic',
    status: 'active',
    ai_answers_included: 0,
    ai_addon: false,
    org_limit: 1,
    monitor_limit: 15,
    current_period_end: '2027-02-07T00:00:00Z',
    cancel_at_period_end: false,
    stripe_customer_id: 'cus_test',
    stripe_subscription_id: 'sub_basic',
    clickwrap_accepted_at: '2026-12-27T12:00:00Z',
    clickwrap_terms_version: '2026-12-27',
    ...overrides,
  }
}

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

function organization(row: OrgBillingRow | null, g: PlanGrantRow | null): Entitlements {
  const entitlements = resolveEntitlements(row, g, NOW)
  h.entitlements = entitlements
  return entitlements
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}

const CHECKOUT_BASIC = { plan: 'basic', accept_terms: 'on' }

/** Runs an action to its redirect and answers where it sent the browser. */
async function landing(action: Promise<void>): Promise<URL> {
  try {
    await action
  } catch (err) {
    if (err instanceof Redirected) return new URL(err.url, 'https://app.talvext.test')
    throw err
  }
  throw new Error('the action returned without a redirect')
}

/**
 * Every request an action made that could put a charge on a card: a new
 * checkout session, a new subscription, or a subscription given a new priced
 * item. A removal (an item marked deleted) and a cancellation are not.
 */
function chargeProducingRequests(): string[] {
  const made: string[] = []
  if (h.stripe.checkout.sessions.create.mock.calls.length > 0) made.push('checkout.sessions.create')
  if (h.stripe.subscriptions.create.mock.calls.length > 0) made.push('subscriptions.create')
  for (const call of h.stripe.subscriptions.update.mock.calls) {
    const params = call[1] as { items?: Array<{ price?: string; deleted?: boolean }> }
    if ((params.items ?? []).some((item) => item.price && !item.deleted)) {
      made.push('subscriptions.update with a new item')
    }
  }
  return made
}

let sessionCount = 0

beforeEach(() => {
  h.isAdmin = true
  h.slot = null
  sessionCount = 0
  for (const fn of [
    h.stripe.checkout.sessions.create,
    h.stripe.checkout.sessions.retrieve,
    h.stripe.checkout.sessions.expire,
    h.stripe.prices.list,
    h.stripe.subscriptions.retrieve,
    h.stripe.subscriptions.update,
    h.stripe.subscriptions.create,
    h.stripe.billingPortal.sessions.create,
    ...Object.values(h.billing),
  ]) {
    fn.mockReset()
  }

  h.billing.billingOrgUuid.mockResolvedValue(ORG_UUID)
  h.billing.recordClickwrapAcceptance.mockResolvedValue(undefined)
  h.billing.readCheckoutSessionId.mockImplementation(async () => h.slot)
  // Compare and set, the way the one SQL statement does it.
  h.billing.claimCheckoutSession.mockImplementation(
    async (_db: unknown, _org: string, expected: string | null, sessionId: string) => {
      if (h.slot !== expected) return false
      h.slot = sessionId
      return true
    },
  )

  h.stripe.prices.list.mockImplementation(async (params: { lookup_keys: string[] }) => ({
    data: params.lookup_keys.map((key) => ({ id: `price_${key}`, lookup_key: key })),
  }))
  h.stripe.checkout.sessions.create.mockImplementation(async () => {
    sessionCount += 1
    return { id: `cs_${sessionCount}`, url: `https://checkout.stripe.test/cs_${sessionCount}` }
  })
  h.stripe.checkout.sessions.expire.mockResolvedValue({})
  h.stripe.subscriptions.update.mockResolvedValue({})
})

describe('a stale form cannot buy what a waiver already covers', () => {
  it('checkout: refused with no session created, and no acceptance recorded', async () => {
    // The page was opened on the Free tier. Before the form was submitted
    // the operator waived Pro. The page no longer offers a plan; the form
    // already on screen still posts.
    organization(null, grant({ plan: 'pro' }))

    const url = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))

    expect(chargeProducingRequests()).toEqual([])
    expect(h.stripe.checkout.sessions.create).not.toHaveBeenCalled()
    expect(h.stripe.prices.list).not.toHaveBeenCalled()
    expect(h.billing.recordClickwrapAcceptance).not.toHaveBeenCalled()
    expect(h.billing.claimCheckoutSession).not.toHaveBeenCalled()
    expect(url.pathname).toBe(PAGE)
    expect(url.searchParams.get('error')).toBe(
      'The plan for this organization is waived, so there is nothing to pay for. Nothing was charged.',
    )
  })

  it('checkout: refused for every plan on the form, the one above the waiver included', async () => {
    organization(null, grant({ plan: 'basic' }))
    for (const plan of ['basic', 'pro', 'business']) {
      await landing(startCheckoutAction(form({ plan, accept_terms: 'on' })))
    }
    expect(chargeProducingRequests()).toEqual([])
  })

  it('add on: refused with the subscription untouched', async () => {
    // The reviewer's case. Paid Basic, the add on confirmation open, and a
    // Pro waiver with managed AI granted before Confirm is pressed. The paid
    // plan is still Basic, which is all the action used to look at.
    organization(billing(), grant({ plan: 'pro', include_managed_ai: true }))

    const url = await landing(setAiAddonAction(form({ addon: 'enable' })))

    expect(chargeProducingRequests()).toEqual([])
    expect(h.stripe.subscriptions.update).not.toHaveBeenCalled()
    expect(h.stripe.subscriptions.retrieve).not.toHaveBeenCalled()
    expect(url.searchParams.get('error')).toBe(
      'The plan for this organization is waived, so the add on was not added and nothing was charged.',
    )
  })

  it('add on: refused the same way when the waiver gives no managed AI answers', async () => {
    organization(billing(), grant({ plan: 'pro', include_managed_ai: false }))
    await landing(setAiAddonAction(form({ addon: 'enable' })))
    expect(chargeProducingRequests()).toEqual([])
  })

  it('removing an add on already paid for still works under a waiver', async () => {
    organization(
      billing({ ai_addon: true, ai_answers_included: 300 }),
      grant({ plan: 'pro', include_managed_ai: true }),
    )
    h.stripe.subscriptions.retrieve.mockResolvedValue({
      id: 'sub_basic',
      items: {
        data: [
          { id: 'si_plan', price: { lookup_key: 'talvext_basic_monthly' } },
          { id: 'si_addon', price: { lookup_key: 'talvext_ai_addon_monthly' } },
        ],
      },
    })

    const url = await landing(setAiAddonAction(form({ addon: 'disable' })))

    expect(h.stripe.subscriptions.update).toHaveBeenCalledExactlyOnceWith('sub_basic', {
      items: [{ id: 'si_addon', deleted: true }],
      proration_behavior: 'create_prorations',
    })
    expect(chargeProducingRequests()).toEqual([])
    expect(url.searchParams.get('addon')).toBe('removing')
    expect(url.searchParams.get('error')).toBeNull()
  })

  it('canceling the subscription still works under a waiver', async () => {
    organization(billing(), grant({ plan: 'pro' }))

    const url = await landing(setCancelAtPeriodEndAction(form({ ending: 'schedule' })))

    expect(h.stripe.subscriptions.update).toHaveBeenCalledExactlyOnceWith('sub_basic', {
      cancel_at_period_end: true,
    })
    expect(chargeProducingRequests()).toEqual([])
    expect(url.searchParams.get('ending')).toBe('scheduled')
  })

  it('the checks are the waiver and nothing else: without one, both purchases go through', async () => {
    // The control. If these two did not reach Stripe, the refusals above
    // would prove nothing.
    organization(null, null)
    const checkout = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))
    expect(checkout.href).toBe('https://checkout.stripe.test/cs_1')

    organization(billing(), null)
    h.stripe.subscriptions.retrieve.mockResolvedValue({
      id: 'sub_basic',
      items: { data: [{ id: 'si_plan', price: { lookup_key: 'talvext_basic_monthly' } }] },
    })
    const addon = await landing(setAiAddonAction(form({ addon: 'enable' })))
    expect(addon.searchParams.get('addon')).toBe('adding')

    expect(chargeProducingRequests()).toEqual([
      'checkout.sessions.create',
      'subscriptions.update with a new item',
    ])
  })

  it('a waiver that has ended or been revoked no longer stops a purchase', async () => {
    organization(null, grant({ ends_at: '2027-01-01T00:00:00Z' }))
    const afterEnd = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))
    expect(afterEnd.hostname).toBe('checkout.stripe.test')

    h.slot = null
    organization(null, grant({ revoked_at: '2027-01-10T00:00:00Z' }))
    const afterRevoke = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))
    expect(afterRevoke.hostname).toBe('checkout.stripe.test')
    expect(h.stripe.checkout.sessions.create).toHaveBeenCalledTimes(2)
  })

  it('a waived organization with no subscription has nothing for the subscription actions to edit', async () => {
    // The effective plan is Pro, by waiver. The paid plan is Free. Every
    // action that edits a subscription must read the second.
    organization(null, grant({ plan: 'pro' }))

    const addon = await landing(setAiAddonAction(form({ addon: 'enable' })))
    const cancel = await landing(setCancelAtPeriodEndAction(form({ ending: 'schedule' })))

    expect(addon.searchParams.get('error')).toContain('attaches to an active Basic plan')
    expect(cancel.searchParams.get('error')).toBe(
      'There is no subscription on this organization to change.',
    )
    expect(h.stripe.subscriptions.update).not.toHaveBeenCalled()
    expect(h.stripe.subscriptions.retrieve).not.toHaveBeenCalled()
  })
})

describe('one open checkout for an organization', () => {
  beforeEach(() => {
    organization(null, null)
  })

  it('records the session it opens, and stamps what was chosen on it', async () => {
    const url = await landing(startCheckoutAction(form({ ...CHECKOUT_BASIC, ai_addon: 'on' })))

    expect(url.href).toBe('https://checkout.stripe.test/cs_1')
    expect(h.slot).toBe('cs_1')
    expect(h.billing.claimCheckoutSession).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      ORG_UUID,
      null,
      'cs_1',
    )
    const params = h.stripe.checkout.sessions.create.mock.calls[0][0] as {
      metadata: Record<string, string>
      subscription_data: { metadata: Record<string, string> }
    }
    expect(params.metadata).toEqual({
      clerk_org_id: CLERK_ORG,
      choice: 'talvext_basic_monthly+talvext_ai_addon_monthly',
    })
    expect(params.subscription_data.metadata).toEqual({ clerk_org_id: CLERK_ORG })
  })

  it('hands a second admin the session that is already open, and creates none', async () => {
    h.slot = 'cs_first'
    h.stripe.checkout.sessions.retrieve.mockResolvedValue({
      id: 'cs_first',
      status: 'open',
      url: 'https://checkout.stripe.test/cs_first',
      metadata: { clerk_org_id: CLERK_ORG, choice: 'talvext_basic_monthly' },
    })

    const url = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))

    expect(url.href).toBe('https://checkout.stripe.test/cs_first')
    expect(h.stripe.checkout.sessions.create).not.toHaveBeenCalled()
    expect(h.stripe.checkout.sessions.expire).not.toHaveBeenCalled()
    expect(h.slot).toBe('cs_first')
  })

  it('closes the open session before opening one for a different choice', async () => {
    h.slot = 'cs_first'
    h.stripe.checkout.sessions.retrieve.mockResolvedValue({
      id: 'cs_first',
      status: 'open',
      url: 'https://checkout.stripe.test/cs_first',
      metadata: { choice: 'talvext_basic_monthly' },
    })

    const url = await landing(startCheckoutAction(form({ plan: 'pro', accept_terms: 'on' })))

    expect(h.stripe.checkout.sessions.expire).toHaveBeenCalledExactlyOnceWith('cs_first')
    expect(h.stripe.checkout.sessions.expire.mock.invocationCallOrder[0]).toBeLessThan(
      h.stripe.checkout.sessions.create.mock.invocationCallOrder[0],
    )
    expect(url.href).toBe('https://checkout.stripe.test/cs_1')
    expect(h.slot).toBe('cs_1')
  })

  it('opens nothing new when the open session cannot be closed', async () => {
    h.slot = 'cs_first'
    h.stripe.checkout.sessions.retrieve.mockResolvedValue({
      id: 'cs_first',
      status: 'open',
      url: 'https://checkout.stripe.test/cs_first',
      metadata: { choice: 'talvext_basic_monthly' },
    })
    h.stripe.checkout.sessions.expire.mockRejectedValue(new Error('already completed'))

    const url = await landing(startCheckoutAction(form({ plan: 'pro', accept_terms: 'on' })))

    expect(h.stripe.checkout.sessions.create).not.toHaveBeenCalled()
    expect(url.searchParams.get('error')).toContain('Another checkout for this organization is still open')
    expect(h.slot).toBe('cs_first')
  })

  it('opens nothing while a session that was just paid waits for its webhook', async () => {
    h.slot = 'cs_paid'
    h.stripe.checkout.sessions.retrieve.mockResolvedValue({
      id: 'cs_paid',
      status: 'complete',
      url: null,
      metadata: { choice: 'talvext_basic_monthly' },
      subscription: { id: 'sub_new', status: 'active' },
    })

    const url = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))

    expect(chargeProducingRequests()).toEqual([])
    expect(url.searchParams.get('error')).toContain('was paid a moment ago')
    expect(h.stripe.checkout.sessions.retrieve).toHaveBeenCalledExactlyOnceWith('cs_paid', {
      expand: ['subscription'],
    })
  })

  it('reuses the slot once the held session has expired, ended or vanished', async () => {
    const closed = [
      async () => ({ id: 'cs_old', status: 'expired', url: null, metadata: {} }),
      // Paid, and the subscription has since ended: nothing is on its way.
      async () => ({
        id: 'cs_old',
        status: 'complete',
        url: null,
        metadata: {},
        subscription: { id: 'sub_gone', status: 'canceled' },
      }),
      async () => {
        throw Object.assign(new Error('No such checkout.session'), { code: 'resource_missing' })
      },
    ]
    for (const [index, answer] of closed.entries()) {
      h.slot = 'cs_old'
      h.stripe.checkout.sessions.retrieve.mockImplementationOnce(answer)
      const url = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))
      expect(url.href).toBe(`https://checkout.stripe.test/cs_${index + 1}`)
      expect(h.slot).toBe(`cs_${index + 1}`)
    }
    expect(h.stripe.checkout.sessions.expire).not.toHaveBeenCalled()
  })

  it('two admins at the same moment: one session reaches a browser, the other is expired', async () => {
    // Both read an empty slot before either has claimed it. Held back until
    // both have created a session, which is the worst interleaving there is.
    let release: () => void = () => {}
    const bothCreated = new Promise<void>((resolve) => {
      release = resolve
    })
    h.stripe.checkout.sessions.create.mockImplementation(async () => {
      sessionCount += 1
      const id = `cs_${sessionCount}`
      if (sessionCount === 2) release()
      await bothCreated
      return { id, url: `https://checkout.stripe.test/${id}` }
    })

    const [first, second] = await Promise.all([
      landing(startCheckoutAction(form(CHECKOUT_BASIC))),
      landing(startCheckoutAction(form(CHECKOUT_BASIC))),
    ])

    const handedOut = [first, second].filter((url) => url.hostname === 'checkout.stripe.test')
    const refused = [first, second].filter((url) => url.pathname === PAGE)
    expect(handedOut).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect(refused[0].searchParams.get('error')).toContain(
      'Another admin started checkout for this organization a moment ago',
    )

    // The session that lost the claim is closed, and it is not the one a
    // browser was sent to.
    const winner = handedOut[0].pathname.slice(1)
    const loser = winner === 'cs_1' ? 'cs_2' : 'cs_1'
    expect(h.slot).toBe(winner)
    expect(h.stripe.checkout.sessions.expire).toHaveBeenCalledExactlyOnceWith(loser)

    // The admin who lost tries again and is handed the winner's session.
    h.stripe.checkout.sessions.retrieve.mockResolvedValue({
      id: winner,
      status: 'open',
      url: `https://checkout.stripe.test/${winner}`,
      metadata: { choice: 'talvext_basic_monthly' },
    })
    const again = await landing(startCheckoutAction(form(CHECKOUT_BASIC)))
    expect(again.href).toBe(`https://checkout.stripe.test/${winner}`)
    expect(h.stripe.checkout.sessions.create).toHaveBeenCalledTimes(2)
  })
})

describe('what was already true and stays true', () => {
  it('an organization that already pays is sent to Manage billing, not a second checkout', async () => {
    organization(billing(), null)
    const url = await landing(startCheckoutAction(form({ plan: 'pro', accept_terms: 'on' })))
    expect(url.searchParams.get('error')).toContain('already has a plan')
    expect(chargeProducingRequests()).toEqual([])
  })

  it('no acceptance, no session', async () => {
    organization(null, null)
    const url = await landing(startCheckoutAction(form({ plan: 'basic' })))
    expect(url.searchParams.get('error')).toContain('Please agree to the Terms')
    expect(chargeProducingRequests()).toEqual([])
    expect(h.billing.recordClickwrapAcceptance).not.toHaveBeenCalled()
  })

  it('the acceptance is recorded before any session exists', async () => {
    organization(null, null)
    await landing(startCheckoutAction(form(CHECKOUT_BASIC)))
    expect(h.billing.recordClickwrapAcceptance.mock.invocationCallOrder[0]).toBeLessThan(
      h.stripe.checkout.sessions.create.mock.invocationCallOrder[0],
    )
  })

  it('a member who is not an admin reaches no action at all', async () => {
    organization(null, null)
    h.isAdmin = false
    for (const action of [
      startCheckoutAction(form(CHECKOUT_BASIC)),
      setAiAddonAction(form({ addon: 'enable' })),
      setCancelAtPeriodEndAction(form({ ending: 'schedule' })),
    ]) {
      const url = await landing(action)
      expect(url.pathname).toBe(PAGE)
      expect(url.search).toBe('')
    }
    expect(chargeProducingRequests()).toEqual([])
    expect(h.stripe.subscriptions.update).not.toHaveBeenCalled()
  })
})
