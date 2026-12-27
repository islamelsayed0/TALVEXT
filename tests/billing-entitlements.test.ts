import { describe, expect, it } from 'vitest'

import {
  activeWaiver,
  AI_ADDON_ANSWERS,
  FREE_ENTITLEMENTS,
  PLAN_LIMITS,
  resolveEntitlements,
  type OrgBillingRow,
  type PlanGrantRow,
} from '@/lib/billing/entitlements'

// The resolver is the one entitlements authority (F13 PR 1). What these
// tests pin down is the shape of the frozen pricing itself
// (docs/DECISIONS.md 2026-08-07): a change to a number here is a pricing
// change and must say so in a DECISIONS entry, not slip through a refactor.

/** A row as the webhook writes it, with overridable columns. */
function row(overrides: Partial<OrgBillingRow>): OrgBillingRow {
  return {
    plan: 'basic',
    status: 'active',
    ai_answers_included: 0,
    ai_addon: false,
    org_limit: 1,
    monitor_limit: 15,
    current_period_end: '2026-09-07T00:00:00Z',
    cancel_at_period_end: false,
    stripe_customer_id: 'cus_test',
    stripe_subscription_id: 'sub_test',
    clickwrap_accepted_at: '2026-08-07T12:00:00Z',
    clickwrap_terms_version: '2026-08-01',
    ...overrides,
  }
}

describe('the frozen pricing matrix', () => {
  it('matches docs/DECISIONS.md 2026-08-07 number for number (cloudCosts added 2026-08-10)', () => {
    expect(PLAN_LIMITS.free).toEqual({
      orgLimit: 1,
      monitorLimit: 2,
      aiAnswersIncluded: 0,
      dailyDigest: false,
      cloudCosts: false,
    })
    expect(PLAN_LIMITS.basic).toEqual({
      orgLimit: 1,
      monitorLimit: 15,
      aiAnswersIncluded: 0,
      dailyDigest: true,
      cloudCosts: false,
    })
    expect(PLAN_LIMITS.pro).toEqual({
      orgLimit: 1,
      monitorLimit: null,
      aiAnswersIncluded: 300,
      dailyDigest: true,
      cloudCosts: false,
    })
    expect(PLAN_LIMITS.business).toEqual({
      orgLimit: 10,
      monitorLimit: null,
      aiAnswersIncluded: 300,
      dailyDigest: true,
      cloudCosts: true,
    })
    expect(AI_ADDON_ANSWERS).toBe(300)
  })

  it('cloud cost monitoring is Business only (BRD F23, decision log 2026-08-10)', () => {
    expect(resolveEntitlements(row({ plan: 'business' })).cloudCosts).toBe(true)
    expect(resolveEntitlements(row({ plan: 'pro' })).cloudCosts).toBe(false)
    expect(resolveEntitlements(row({ plan: 'basic' })).cloudCosts).toBe(false)
    expect(resolveEntitlements(null).cloudCosts).toBe(false)
    // A canceled Business subscription drops to the free floor: the pull
    // stops, the credential row stays for a future upgrade.
    expect(
      resolveEntitlements(row({ plan: 'business', status: 'canceled' })).cloudCosts,
    ).toBe(false)
  })
})

describe('absence is free tier by definition', () => {
  it('resolves null and undefined to free without erroring', () => {
    expect(resolveEntitlements(null)).toEqual(FREE_ENTITLEMENTS)
    expect(resolveEntitlements(undefined)).toEqual(FREE_ENTITLEMENTS)
  })

  it('free means 1 org, 2 monitors, no managed AI, no digest', () => {
    const free = resolveEntitlements(null)
    expect(free.plan).toBe('free')
    expect(free.orgLimit).toBe(1)
    expect(free.monitorLimit).toBe(2)
    expect(free.aiAnswersIncluded).toBe(0)
    expect(free.dailyDigest).toBe(false)
  })
})

describe('live rows pass their denormalized columns through', () => {
  it('basic: 15 monitors, digest on, no managed AI without the add on', () => {
    const e = resolveEntitlements(row({}))
    expect(e.plan).toBe('basic')
    expect(e.monitorLimit).toBe(15)
    expect(e.dailyDigest).toBe(true)
    expect(e.aiAnswersIncluded).toBe(0)
  })

  it('basic with the add on carries the add on total the webhook wrote', () => {
    const e = resolveEntitlements(row({ ai_addon: true, ai_answers_included: 300 }))
    expect(e.aiAddon).toBe(true)
    expect(e.aiAnswersIncluded).toBe(300)
  })

  it('pro: unlimited monitors as null, 300 answers included', () => {
    const e = resolveEntitlements(
      row({ plan: 'pro', monitor_limit: null, ai_answers_included: 300 }),
    )
    expect(e.monitorLimit).toBeNull()
    expect(e.aiAnswersIncluded).toBe(300)
  })

  it('business: 10 organizations', () => {
    const e = resolveEntitlements(
      row({ plan: 'business', org_limit: 10, monitor_limit: null, ai_answers_included: 300 }),
    )
    expect(e.orgLimit).toBe(10)
  })
})

describe('status rules', () => {
  it('past_due keeps entitlements and says so honestly', () => {
    const e = resolveEntitlements(row({ status: 'past_due' }))
    expect(e.status).toBe('past_due')
    expect(e.monitorLimit).toBe(15)
    expect(e.dailyDigest).toBe(true)
  })

  it('canceled drops to free limits but keeps the customer and the clickwrap record', () => {
    const e = resolveEntitlements(row({ status: 'canceled', plan: 'basic' }))
    expect(e.plan).toBe('free')
    expect(e.status).toBe('canceled')
    expect(e.monitorLimit).toBe(2)
    expect(e.dailyDigest).toBe(false)
    expect(e.aiAnswersIncluded).toBe(0)
    expect(e.stripeCustomerId).toBe('cus_test')
    expect(e.stripeSubscriptionId).toBe('sub_test')
    expect(e.clickwrapAcceptedAt).toBe('2026-08-07T12:00:00Z')
    expect(e.clickwrapTermsVersion).toBe('2026-08-01')
  })

  it('a free plan row resolves to the free matrix, whatever its columns say', () => {
    // Such a row exists for real: the clickwrap stamp creates it before any
    // checkout completes, with columns at their defaults. Free means the
    // matrix says free; a NULL monitor_limit on it must never read as
    // unlimited.
    const e = resolveEntitlements(
      row({ plan: 'free', monitor_limit: null, org_limit: 5, ai_answers_included: 900 }),
    )
    expect(e.monitorLimit).toBe(2)
    expect(e.orgLimit).toBe(1)
    expect(e.aiAnswersIncluded).toBe(0)
    expect(e.dailyDigest).toBe(false)
    expect(e.stripeCustomerId).toBe('cus_test')
  })

  it('a scheduled ending passes through: access holds, the screen can say so', () => {
    // Migration 025: cancel at period end is a stored fact, not a status.
    // The plan stays fully entitled until the period turns; what changes is
    // what the screen says and what happens next.
    const e = resolveEntitlements(row({ cancel_at_period_end: true }))
    expect(e.cancelAtPeriodEnd).toBe(true)
    expect(e.plan).toBe('basic')
    expect(e.monitorLimit).toBe(15)
    expect(e.dailyDigest).toBe(true)
  })

  it('a hand shaped row with an unknown plan or status degrades to free, never up', () => {
    expect(resolveEntitlements(row({ plan: 'enterprise' }))).toEqual(FREE_ENTITLEMENTS)
    expect(resolveEntitlements(row({ status: 'trialing' }))).toEqual(FREE_ENTITLEMENTS)
  })
})

// ---------------------------------------------------------------------------
// Plan grants (migration 033, docs/DECISIONS.md 2026-12-27): a plan the
// operator gave one organization with the price waived. The rule under test
// is one sentence, the effective plan is the better of the Stripe plan and a
// grant in force, and every case below is an edge of it.

const NOW = new Date('2027-01-15T12:00:00Z')

/** A grant as the operator script writes it, with overridable columns. */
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

describe('a grant in force gives its plan to an organization that pays nothing', () => {
  it('no billing row and a Pro grant: Pro limits, no subscription, and the waiver named', () => {
    const e = resolveEntitlements(null, grant(), NOW)
    expect(e.plan).toBe('pro')
    expect(e.paidPlan).toBe('free')
    expect(e.monitorLimit).toBeNull()
    expect(e.orgLimit).toBe(1)
    expect(e.dailyDigest).toBe(true)
    expect(e.cloudCosts).toBe(false)
    expect(e.waiver).toEqual({
      plan: 'pro',
      grantedAt: '2026-12-27T10:00:00Z',
      endsAt: null,
      managedAi: false,
    })
    // Nothing about a subscription is invented: there is none.
    expect(e.status).toBe('active')
    expect(e.stripeCustomerId).toBeNull()
    expect(e.stripeSubscriptionId).toBeNull()
    expect(e.currentPeriodEnd).toBeNull()
    expect(e.aiAddon).toBe(false)
  })

  it('each grantable plan gives exactly its line of the pricing matrix', () => {
    for (const plan of ['basic', 'pro', 'business'] as const) {
      const e = resolveEntitlements(null, grant({ plan }), NOW)
      expect(e.plan).toBe(plan)
      expect(e.orgLimit).toBe(PLAN_LIMITS[plan].orgLimit)
      expect(e.monitorLimit).toBe(PLAN_LIMITS[plan].monitorLimit)
      expect(e.dailyDigest).toBe(PLAN_LIMITS[plan].dailyDigest)
      expect(e.cloudCosts).toBe(PLAN_LIMITS[plan].cloudCosts)
    }
  })

  it('a Business grant raises the organization allowance and opens cloud costs', () => {
    const e = resolveEntitlements(null, grant({ plan: 'business' }), NOW)
    expect(e.orgLimit).toBe(10)
    expect(e.cloudCosts).toBe(true)
  })

  it('with no grant the resolver answers exactly as it did before grants existed', () => {
    expect(resolveEntitlements(null, null, NOW)).toEqual(FREE_ENTITLEMENTS)
    expect(resolveEntitlements(row({}), null, NOW)).toEqual(resolveEntitlements(row({})))
    expect(resolveEntitlements(row({})).waiver).toBeNull()
    expect(resolveEntitlements(row({})).paidPlan).toBe('basic')
  })
})

describe('a grant that has ended or was revoked gives nothing', () => {
  it('a revoked grant resolves to free, with no waiver named', () => {
    const e = resolveEntitlements(null, grant({ revoked_at: '2027-01-01T00:00:00Z' }), NOW)
    expect(e).toEqual(FREE_ENTITLEMENTS)
  })

  it('a grant past its end date resolves to free', () => {
    const e = resolveEntitlements(null, grant({ ends_at: '2027-01-15T11:59:59Z' }), NOW)
    expect(e).toEqual(FREE_ENTITLEMENTS)
  })

  it('the end is exclusive: at the very instant it ends, it has ended', () => {
    expect(resolveEntitlements(null, grant({ ends_at: NOW.toISOString() }), NOW).plan).toBe('free')
  })

  it('a grant still before its end date is in force, and carries the date', () => {
    const e = resolveEntitlements(null, grant({ ends_at: '2027-06-30T23:59:59.999Z' }), NOW)
    expect(e.plan).toBe('pro')
    expect(e.waiver?.endsAt).toBe('2027-06-30T23:59:59.999Z')
  })

  it('the same grant gives its plan one day and nothing the next', () => {
    const g = grant({ ends_at: '2027-06-30T23:59:59.999Z' })
    expect(resolveEntitlements(null, g, new Date('2027-06-30T12:00:00Z')).plan).toBe('pro')
    expect(resolveEntitlements(null, g, new Date('2027-07-01T00:00:00Z')).plan).toBe('free')
  })

  it('a revoked grant that also has a future end date is still revoked', () => {
    const e = resolveEntitlements(
      null,
      grant({ ends_at: '2028-01-01T00:00:00Z', revoked_at: '2027-01-02T00:00:00Z' }),
      NOW,
    )
    expect(e.plan).toBe('free')
  })

  it('a grant this build cannot read gives nothing, never something', () => {
    // Unreachable from the database (check constraints); for a row shaped by
    // hand. Each one fails toward free.
    expect(activeWaiver(grant({ plan: 'free' }), NOW)).toBeNull()
    expect(activeWaiver(grant({ plan: 'enterprise' }), NOW)).toBeNull()
    expect(activeWaiver(grant({ ends_at: 'not a date' }), NOW)).toBeNull()
    expect(resolveEntitlements(null, grant({ plan: 'enterprise' }), NOW)).toEqual(FREE_ENTITLEMENTS)
  })

  it('an ended grant leaves a paid plan exactly as it was', () => {
    const paid = row({ plan: 'pro', monitor_limit: null, ai_answers_included: 300 })
    const e = resolveEntitlements(paid, grant({ plan: 'business', ends_at: '2027-01-01T00:00:00Z' }), NOW)
    expect(e).toEqual(resolveEntitlements(paid))
  })
})

describe('the better of the two: a grant never lowers a paid plan', () => {
  const paidBusiness = row({
    plan: 'business',
    org_limit: 10,
    monitor_limit: null,
    ai_answers_included: 300,
  })

  it('a Basic grant under a paid Business plan changes no limit', () => {
    const e = resolveEntitlements(paidBusiness, grant({ plan: 'basic' }), NOW)
    expect(e.plan).toBe('business')
    expect(e.paidPlan).toBe('business')
    expect(e.orgLimit).toBe(10)
    expect(e.monitorLimit).toBeNull()
    expect(e.aiAnswersIncluded).toBe(300)
    expect(e.cloudCosts).toBe(true)
    expect(e.dailyDigest).toBe(true)
    // The waiver is still named, so the screen can say it stands behind the
    // subscription.
    expect(e.waiver?.plan).toBe('basic')
  })

  it('a Pro grant over a paid Basic plan raises it, and the subscription facts stay Stripe\'s', () => {
    const e = resolveEntitlements(row({}), grant({ plan: 'pro' }), NOW)
    expect(e.plan).toBe('pro')
    expect(e.paidPlan).toBe('basic')
    expect(e.monitorLimit).toBeNull()
    expect(e.stripeSubscriptionId).toBe('sub_test')
    expect(e.stripeCustomerId).toBe('cus_test')
    expect(e.currentPeriodEnd).toBe('2026-09-07T00:00:00Z')
    expect(e.clickwrapAcceptedAt).toBe('2026-08-07T12:00:00Z')
  })

  it('a monitor limit is never lowered: unlimited beats a number, and the larger number wins', () => {
    // Paid Pro (unlimited) with a Basic grant (15): unlimited.
    expect(
      resolveEntitlements(row({ plan: 'pro', monitor_limit: null }), grant({ plan: 'basic' }), NOW)
        .monitorLimit,
    ).toBeNull()
    // Free (2) with a Basic grant (15): 15.
    expect(resolveEntitlements(null, grant({ plan: 'basic' }), NOW).monitorLimit).toBe(15)
    // A hand raised row above the granted plan's number keeps its number.
    expect(
      resolveEntitlements(row({ monitor_limit: 40 }), grant({ plan: 'basic' }), NOW).monitorLimit,
    ).toBe(40)
  })

  it('the same plan paid and granted is that plan, with both facts visible', () => {
    const e = resolveEntitlements(
      row({ plan: 'pro', monitor_limit: null, ai_answers_included: 300 }),
      grant({ plan: 'pro' }),
      NOW,
    )
    expect(e.plan).toBe('pro')
    expect(e.paidPlan).toBe('pro')
    expect(e.waiver?.plan).toBe('pro')
  })
})

describe('a grant outlives the Stripe subscription', () => {
  it('a canceled subscription keeps the granted plan, and still reads as canceled', () => {
    // The case the separate table exists for. The webhook has rewritten the
    // billing row to free and canceled; the grant never saw it happen.
    const canceled = row({
      plan: 'free',
      status: 'canceled',
      ai_answers_included: 0,
      monitor_limit: 2,
      stripe_subscription_id: null,
      current_period_end: null,
    })
    const e = resolveEntitlements(canceled, grant({ plan: 'pro' }), NOW)
    expect(e.plan).toBe('pro')
    expect(e.paidPlan).toBe('free')
    expect(e.monitorLimit).toBeNull()
    expect(e.dailyDigest).toBe(true)
    expect(e.status).toBe('canceled')
    // The customer and the clickwrap record survive as they always did.
    expect(e.stripeCustomerId).toBe('cus_test')
    expect(e.clickwrapTermsVersion).toBe('2026-08-01')
  })

  it('a canceled paid Business plan drops to the granted Pro, not to free', () => {
    const e = resolveEntitlements(
      row({ plan: 'business', status: 'canceled', org_limit: 10, monitor_limit: null }),
      grant({ plan: 'pro' }),
      NOW,
    )
    expect(e.plan).toBe('pro')
    expect(e.orgLimit).toBe(1)
    expect(e.cloudCosts).toBe(false)
    expect(e.monitorLimit).toBeNull()
  })

  it('a past due subscription under a grant keeps its honest status and loses nothing', () => {
    const e = resolveEntitlements(row({ status: 'past_due' }), grant({ plan: 'pro' }), NOW)
    expect(e.status).toBe('past_due')
    expect(e.plan).toBe('pro')
  })
})

describe('managed AI is not part of a grant unless the grant says so', () => {
  it('a waived Pro resolves to zero managed answers by default: the managed path stays closed', () => {
    // The owner's ruling: a waived organization's assistant runs on its own
    // provider key. The plan matrix says Pro includes 300; the grant does not.
    const e = resolveEntitlements(null, grant({ plan: 'pro' }), NOW)
    expect(PLAN_LIMITS.pro.aiAnswersIncluded).toBe(300)
    expect(e.aiAnswersIncluded).toBe(0)
    expect(e.waiver?.managedAi).toBe(false)
  })

  it('the same holds for a waived Business', () => {
    expect(resolveEntitlements(null, grant({ plan: 'business' }), NOW).aiAnswersIncluded).toBe(0)
  })

  it('with the flag on, the grant carries the plan\'s allowance and no more', () => {
    const e = resolveEntitlements(null, grant({ plan: 'pro', include_managed_ai: true }), NOW)
    expect(e.aiAnswersIncluded).toBe(300)
    expect(e.waiver?.managedAi).toBe(true)
  })

  it('the flag on a Basic grant gives nothing: Basic includes no managed answers', () => {
    const e = resolveEntitlements(null, grant({ plan: 'basic', include_managed_ai: true }), NOW)
    expect(e.aiAnswersIncluded).toBe(0)
  })

  it('an allowance the organization pays for is never taken away by a grant without the flag', () => {
    // Paid Basic with the add on (300), then a Pro grant with managed AI off.
    const withAddon = row({ ai_addon: true, ai_answers_included: 300 })
    const e = resolveEntitlements(withAddon, grant({ plan: 'pro' }), NOW)
    expect(e.plan).toBe('pro')
    expect(e.aiAnswersIncluded).toBe(300)
    expect(e.aiAddon).toBe(true)
  })

  it('the two allowances do not stack: the better one, not their sum', () => {
    const e = resolveEntitlements(
      row({ plan: 'pro', monitor_limit: null, ai_answers_included: 300 }),
      grant({ plan: 'business', include_managed_ai: true }),
      NOW,
    )
    expect(e.aiAnswersIncluded).toBe(300)
  })

  it('a revoked grant with the flag gives no answers either', () => {
    const e = resolveEntitlements(
      null,
      grant({ include_managed_ai: true, revoked_at: '2027-01-01T00:00:00Z' }),
      NOW,
    )
    expect(e.aiAnswersIncluded).toBe(0)
  })
})
