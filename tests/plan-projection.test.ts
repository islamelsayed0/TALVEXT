import { describe, expect, it } from 'vitest'

import {
  resolveEntitlements,
  type OrgBillingRow,
  type PlanGrantRow,
} from '@/lib/billing/entitlements'
import { projectPlan } from '@/lib/billing/plan-projection'

// Which plan an organization is on LATER (docs/DECISIONS.md 2026-12-28).
// Two screens say it, and they used to guess it from what is true today.
// A waived organization has two clocks, the paid period and the waiver, so
// today's plan says nothing reliable about either end. The three rows of the
// review's table are the first three tests; the rest are the edges.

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

const project = (row: OrgBillingRow | null, g: PlanGrantRow | null) =>
  projectPlan(resolveEntitlements(row, g, NOW), NOW)

describe('the three cases the screens got wrong', () => {
  it('paid Pro, a Basic waiver with no end: the subscription ends into Basic, not Free', () => {
    const paidPro = billing({ plan: 'pro', monitor_limit: null, ai_answers_included: 300 })
    // The waiver does not give today's plan, which is why a screen that
    // asked "does the waiver cover today's plan" said Free.
    expect(resolveEntitlements(paidPro, grant({ plan: 'basic' }), NOW).plan).toBe('pro')
    expect(project(paidPro, grant({ plan: 'basic' })).afterSubscription).toEqual({
      plan: 'basic',
      waivedUntil: null,
    })
  })

  it('paid Basic, a Business waiver that ends before the paid period: Free, not Business', () => {
    // The waiver is in force today, which is why a screen that asked "is
    // there a waiver now" said Business.
    const endsFirst = grant({ plan: 'business', ends_at: '2027-01-31T23:59:59.999Z' })
    expect(resolveEntitlements(billing(), endsFirst, NOW).plan).toBe('business')
    expect(project(billing(), endsFirst).afterSubscription).toEqual({
      plan: 'free',
      waivedUntil: null,
    })
  })

  it('a subscription scheduled to end before the waiver does: Free after the waiver, not the paid plan', () => {
    const endsLater = grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' })
    const projection = project(billing({ cancel_at_period_end: true }), endsLater)
    expect(projection.afterWaiver).toBe('free')
    // And in between, the waiver holds the plan until its own end.
    expect(projection.afterSubscription).toEqual({
      plan: 'pro',
      waivedUntil: '2027-06-30T23:59:59.999Z',
    })
  })
})

describe('after the subscription ends', () => {
  it('is Free with no waiver', () => {
    expect(project(billing(), null).afterSubscription).toEqual({ plan: 'free', waivedUntil: null })
  })

  it('is the waived plan, until the waiver ends, when the waiver outlasts the period', () => {
    expect(
      project(billing(), grant({ ends_at: '2027-06-30T23:59:59.999Z' })).afterSubscription,
    ).toEqual({ plan: 'pro', waivedUntil: '2027-06-30T23:59:59.999Z' })
  })

  it('is Free when the waiver ends at the very moment the paid period does', () => {
    // A waiver holds through its last instant and not past it, so at the end
    // of the period it is no longer in force.
    expect(project(billing(), grant({ ends_at: PERIOD_END })).afterSubscription.plan).toBe('free')
  })

  it('ignores a waiver that is revoked or already over', () => {
    for (const gone of [
      grant({ revoked_at: '2027-01-10T00:00:00Z' }),
      grant({ ends_at: '2027-01-10T00:00:00Z' }),
    ]) {
      expect(project(billing(), gone)).toEqual({
        afterSubscription: { plan: 'free', waivedUntil: null },
        afterWaiver: null,
      })
    }
  })

  it('treats a missing or stale period end as "about now"', () => {
    // The webhook has not written the new period yet. A waiver still in
    // force now is in force at "now".
    const soon = grant({ ends_at: '2027-01-20T00:00:00Z' })
    expect(project(billing({ current_period_end: null }), soon).afterSubscription.plan).toBe('pro')
    expect(
      project(billing({ current_period_end: '2027-01-01T00:00:00Z' }), soon).afterSubscription.plan,
    ).toBe('pro')
  })
})

describe('after the waiver ends', () => {
  it('says nothing when there is no waiver, or the waiver has no end', () => {
    expect(project(billing(), null).afterWaiver).toBeNull()
    expect(project(billing(), grant()).afterWaiver).toBeNull()
    expect(project(null, grant()).afterWaiver).toBeNull()
  })

  it('is Free for an organization that pays for nothing', () => {
    expect(project(null, grant({ ends_at: '2027-06-30T23:59:59.999Z' })).afterWaiver).toBe('free')
  })

  it('is the paid plan while the subscription is not ending', () => {
    expect(project(billing(), grant({ ends_at: '2027-06-30T23:59:59.999Z' })).afterWaiver).toBe(
      'basic',
    )
  })

  it('is still the paid plan when the scheduled cancellation comes after the waiver ends', () => {
    // The waiver ends January 31, the subscription February 7.
    expect(
      project(
        billing({ cancel_at_period_end: true }),
        grant({ ends_at: '2027-01-31T23:59:59.999Z' }),
      ).afterWaiver,
    ).toBe('basic')
  })

  it('names the paid plan even when it is the higher of the two', () => {
    const paidBusiness = billing({ plan: 'business', org_limit: 10, monitor_limit: null })
    expect(project(paidBusiness, grant({ ends_at: '2027-06-30T23:59:59.999Z' })).afterWaiver).toBe(
      'business',
    )
  })
})
