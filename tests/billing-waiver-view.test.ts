import { describe, expect, it } from 'vitest'

import { PLAN_NAMES } from '@/app/dashboard/settings/billing/ui'
import {
  resolveEntitlements,
  type OrgBillingRow,
  type PlanGrantRow,
} from '@/lib/billing/entitlements'
import {
  coveredByWaiver,
  formatWaiverDate,
  planLabel,
  waiverView,
} from '@/lib/billing/waiver-view'

// What the billing screen says about a waived plan (migration 033,
// docs/DECISIONS.md 2026-12-27). The sentences live in a pure module and are
// pinned here. Two promises are under test: a waived organization is never
// asked to pay, and the screen never says something about a plan that is not
// true of it.
//
// What the pages and the actions DO with these sentences is held elsewhere,
// by running them: tests/billing-screens.test.ts renders the three screens,
// and tests/billing-actions.test.ts runs the actions against a mocked Stripe
// and counts the requests. This file used to hold that by matching strings
// in their source, which passes while an action accepts a purchase a waiver
// already covers.

const NOW = new Date('2027-01-15T12:00:00Z')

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

const view = (row: OrgBillingRow | null, g: PlanGrantRow | null) =>
  waiverView(resolveEntitlements(row, g, NOW), NOW)

/** Every sentence a view can put on screen. */
const sentences = (v: ReturnType<typeof waiverView>) => (v ? [v.term, ...v.notes] : [])

describe('plan names and dates', () => {
  it('spells a plan exactly as the billing screen does', () => {
    for (const plan of ['free', 'basic', 'pro', 'business'] as const) {
      expect(planLabel(plan)).toBe(PLAN_NAMES[plan])
    }
  })

  it('writes an end date with its year, in UTC, with no hyphen in it', () => {
    expect(formatWaiverDate('2027-06-30T23:59:59.999Z')).toBe('June 30, 2027')
    // The last instant of a UTC day stays that day wherever the server runs.
    expect(formatWaiverDate('2027-12-31T23:59:59.999+00:00')).toBe('December 31, 2027')
    expect(formatWaiverDate('not a date')).toBe('')
  })
})

describe('no waiver, no words', () => {
  it('says nothing for a free organization and for a paying one', () => {
    expect(view(null, null)).toBeNull()
    expect(view(billing(), null)).toBeNull()
  })

  it('says nothing once the grant is revoked or has ended', () => {
    expect(view(null, grant({ revoked_at: '2027-01-01T00:00:00Z' }))).toBeNull()
    expect(view(null, grant({ ends_at: '2027-01-01T00:00:00Z' }))).toBeNull()
  })
})

describe('a waiver that gives the plan', () => {
  it('says who waived it, and that there is no end date', () => {
    const v = view(null, grant())
    expect(v?.covers).toBe(true)
    expect(v?.term).toBe('Waived by Talvext. No end date.')
  })

  it('says until when, and what happens after', () => {
    const v = view(null, grant({ ends_at: '2027-06-30T23:59:59.999Z' }))
    expect(v?.term).toBe('Waived by Talvext until June 30, 2027.')
    expect(v?.notes).toContain(
      'After June 30, 2027 this organization moves to the Free tier. Nothing is deleted.',
    )
  })

  it('says managed AI answers are not part of it, and whose key the assistant runs on', () => {
    const v = view(null, grant())
    expect(v?.notes.join(' ')).toContain('Managed AI answers are not part of the waiver.')
    expect(v?.notes.join(' ')).toContain('your own AI provider key')
  })

  it('does not say that when the grant includes managed AI answers', () => {
    const v = view(null, grant({ include_managed_ai: true }))
    expect(v?.notes.join(' ')).not.toContain('not part of the waiver')
  })

  it('never mentions a subscription to an organization that has none', () => {
    const v = view(null, grant())
    expect(sentences(v).join(' ')).not.toMatch(/subscription|cancel|pay/i)
  })

  it('still covers after the subscription was canceled', () => {
    const canceled = billing({ plan: 'free', status: 'canceled', stripe_subscription_id: null })
    const v = view(canceled, grant())
    expect(v?.covers).toBe(true)
    expect(sentences(v).join(' ')).not.toMatch(/You still have a paid subscription/)
  })
})

describe('a waiver beside a subscription the organization still pays for', () => {
  it('a paid plan below the waiver: told it is still paying, and that it need not', () => {
    const v = view(billing(), grant({ plan: 'pro' }))
    expect(v?.covers).toBe(true)
    expect(v?.notes.join(' ')).toContain('You still have a paid subscription.')
    expect(v?.notes.join(' ')).toContain('cancel the subscription under Manage billing and keep the plan')
  })

  it('the same plan paid and waived is told the same thing', () => {
    const paidPro = billing({ plan: 'pro', monitor_limit: null, ai_answers_included: 300 })
    const v = view(paidPro, grant({ plan: 'pro' }))
    expect(v?.covers).toBe(true)
    expect(v?.notes.join(' ')).toContain('You still have a paid subscription.')
  })

  it('warns that paid for AI answers would stop with the subscription', () => {
    // Paid Basic with the add on, and a Pro waiver with managed AI off: the
    // 300 answers come from the subscription alone.
    const v = view(billing({ ai_addon: true, ai_answers_included: 300 }), grant({ plan: 'pro' }))
    expect(v?.notes.join(' ')).toContain(
      'Your managed AI answers come from the subscription and would stop with it.',
    )
    // And the screen must not also say they have none.
    expect(v?.notes.join(' ')).not.toContain('not part of the waiver')
  })

  it('names the paid plan as what remains after an end date', () => {
    const v = view(billing(), grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' }))
    expect(v?.notes).toContain(
      'After June 30, 2027 this organization stays on the Basic plan it pays for.',
    )
  })

  it('stops suggesting a cancellation once one is already scheduled', () => {
    const v = view(billing({ cancel_at_period_end: true }), grant({ plan: 'pro' }))
    expect(v?.notes.join(' ')).not.toContain('You still have a paid subscription.')
  })

  it('does not name the paid plan as what remains when the subscription ends first', () => {
    // Scheduled to end on February 7, and the waiver runs to June 30. After
    // June 30 nothing is left: the subscription went months earlier.
    const v = view(
      billing({ cancel_at_period_end: true }),
      grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' }),
    )
    expect(v?.notes).toContain(
      'After June 30, 2027 this organization moves to the Free tier. Nothing is deleted.',
    )
    expect(v?.notes.join(' ')).not.toContain('stays on the Basic plan it pays for')
  })

  it('still names the paid plan when the waiver ends before the scheduled cancellation', () => {
    // The waiver ends January 31. The subscription runs to February 7, so
    // for that week the organization is on what it pays for.
    const v = view(
      billing({ cancel_at_period_end: true }),
      grant({ plan: 'pro', ends_at: '2027-01-31T23:59:59.999Z' }),
    )
    expect(v?.notes).toContain(
      'After January 31, 2027 this organization stays on the Basic plan it pays for.',
    )
  })

  it('promises the plan after a cancel only for as long as the waiver runs', () => {
    const v = view(billing(), grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' }))
    expect(v?.notes.join(' ')).toContain(
      'The waiver covers the plan until June 30, 2027, so you can cancel the subscription under Manage billing and keep the plan until then.',
    )
  })

  it('a paid plan above the waiver: the waiver only stands behind it', () => {
    const paidBusiness = billing({
      plan: 'business',
      org_limit: 10,
      monitor_limit: null,
      ai_answers_included: 300,
    })
    const v = view(paidBusiness, grant({ plan: 'pro' }))
    expect(v?.covers).toBe(false)
    expect(v?.notes).toEqual([])
    expect(v?.term).toBe(
      'A waiver for the Pro plan is also in place, with no end date. It keeps this organization on Pro if the subscription ends.',
    )
  })
})

describe('the copy rules hold for every sentence', () => {
  const cases: Array<[OrgBillingRow | null, PlanGrantRow]> = [
    [null, grant()],
    [null, grant({ ends_at: '2027-06-30T23:59:59.999Z' })],
    [null, grant({ plan: 'business', include_managed_ai: true })],
    [billing(), grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' })],
    [billing({ ai_addon: true, ai_answers_included: 300 }), grant({ plan: 'pro' })],
    [billing({ plan: 'business', org_limit: 10, monitor_limit: null }), grant({ plan: 'basic' })],
    [
      billing({ plan: 'business', org_limit: 10, monitor_limit: null }),
      grant({ plan: 'pro', ends_at: '2027-06-30T23:59:59.999Z' }),
    ],
  ]

  it('no hyphen anywhere, and every sentence ends', () => {
    for (const [row, g] of cases) {
      for (const sentence of sentences(view(row, g))) {
        expect(sentence, sentence).not.toContain('-')
        expect(sentence, sentence).toMatch(/\.$/)
      }
    }
  })
})

describe('coveredByWaiver, the one answer the screen and the actions share', () => {
  const covered = (row: OrgBillingRow | null, g: PlanGrantRow | null) =>
    coveredByWaiver(resolveEntitlements(row, g, NOW))

  it('is true exactly when the view says the waiver covers', () => {
    const cases: Array<[OrgBillingRow | null, PlanGrantRow | null]> = [
      [null, null],
      [billing(), null],
      [null, grant()],
      [billing(), grant({ plan: 'pro' })],
      [billing({ plan: 'pro', monitor_limit: null, ai_answers_included: 300 }), grant({ plan: 'pro' })],
      [billing({ plan: 'business', org_limit: 10, monitor_limit: null }), grant({ plan: 'pro' })],
      [null, grant({ revoked_at: '2027-01-01T00:00:00Z' })],
      [null, grant({ ends_at: '2027-01-01T00:00:00Z' })],
    ]
    for (const [row, g] of cases) {
      expect(covered(row, g)).toBe(view(row, g)?.covers === true)
    }
  })

  it('is false with no waiver in force, and when the paid plan is the higher one', () => {
    expect(covered(null, null)).toBe(false)
    expect(covered(null, grant({ ends_at: '2027-01-01T00:00:00Z' }))).toBe(false)
    expect(
      covered(billing({ plan: 'business', org_limit: 10, monitor_limit: null }), grant({ plan: 'pro' })),
    ).toBe(false)
    expect(covered(null, grant())).toBe(true)
    expect(covered(billing(), grant({ plan: 'pro' }))).toBe(true)
  })
})
