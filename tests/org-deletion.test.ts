import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cancelSubscriptionNow, reportCancelFailure } from '@/lib/billing/org-deletion'
import { deleteOrganization, type ClerkSyncDeps } from '@/lib/db/clerk-sync'
import { resetOpsReportGuard } from '@/lib/ops/report'

/**
 * Deleting an organization that still holds a paid subscription.
 *
 * Clerk's organization.deleted used to delete the row and nothing else.
 * org_billing cascades with it, so the subscription id was gone and Stripe
 * kept charging an organization that no longer had a Billing page. These
 * tests hold the fix from both ends: the database half in clerk-sync.ts
 * (read the id, cancel, then delete, in that order) and the Stripe half in
 * billing/org-deletion.ts (cancel now, skip with no key, report a failure).
 *
 * The database is a small in memory stand in that answers the four calls
 * the handler makes, and deletes the billing row with its organization the
 * way the foreign key does. The real cascade is proven where every other
 * one is, against Postgres in tests/isolation/.
 */

const stripeCancel = vi.hoisted(() => vi.fn())

// The real client, with its real missing key check, and one method replaced
// so no test reaches Stripe.
vi.mock('@/lib/billing/stripe', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/billing/stripe')>()
  return {
    ...actual,
    createStripeClient: () => {
      actual.createStripeClient()
      return { subscriptions: { cancel: stripeCancel } }
    },
  }
})

type OrgRow = { id: string; clerk_org_id: string }
type BillingRow = { org_id: string; stripe_subscription_id: string | null }

function fakeDb(seed: { orgs: OrgRow[]; billing: BillingRow[] }) {
  const state = { orgs: [...seed.orgs], billing: [...seed.billing] }
  const calls: string[] = []
  let failNextDelete = false

  const db = {
    from(table: 'organizations' | 'org_billing') {
      return {
        select() {
          return {
            eq(column: string, value: string) {
              return {
                async maybeSingle() {
                  calls.push(`read ${table}`)
                  const rows: Array<Record<string, unknown>> =
                    table === 'organizations' ? state.orgs : state.billing
                  return { data: rows.find((r) => r[column] === value) ?? null, error: null }
                },
              }
            },
          }
        },
        delete() {
          return {
            async eq(column: keyof OrgRow, value: string) {
              calls.push(`delete ${table}`)
              if (failNextDelete) {
                failNextDelete = false
                return { error: new Error('connection lost') }
              }
              const gone = state.orgs.filter((o) => o[column] === value).map((o) => o.id)
              state.orgs = state.orgs.filter((o) => !gone.includes(o.id))
              state.billing = state.billing.filter((b) => !gone.includes(b.org_id))
              return { error: null }
            },
          }
        },
      }
    },
  }

  return {
    db: db as unknown as Parameters<typeof deleteOrganization>[0],
    state,
    calls,
    failNextDelete: () => {
      failNextDelete = true
    },
  }
}

function deps(
  outcome: () => ReturnType<ClerkSyncDeps['cancelSubscription']>,
  calls: string[] = [],
) {
  return {
    cancelSubscription: vi.fn(async (id: string) => {
      calls.push(`cancel ${id}`)
      return outcome()
    }),
    reportCancelFailure: vi.fn(async () => {}),
  }
}

const PAYING = {
  orgs: [{ id: 'org-uuid-1', clerk_org_id: 'org_clerk_1' }],
  billing: [{ org_id: 'org-uuid-1', stripe_subscription_id: 'sub_live_plan' }],
}

describe('deleteOrganization', () => {
  it('cancels the subscription before the row that remembers it is deleted', async () => {
    const { db, state, calls } = fakeDb(PAYING)
    const d = deps(async () => 'canceled', calls)

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).toHaveBeenCalledExactlyOnceWith('sub_live_plan')
    expect(calls).toEqual([
      'read organizations',
      'read org_billing',
      'cancel sub_live_plan',
      'delete organizations',
    ])
    expect(state.orgs).toEqual([])
    expect(state.billing).toEqual([])
    expect(result).toEqual({
      action: 'org deleted, subscription canceled',
      clerkOrgId: 'org_clerk_1',
    })
    expect(d.reportCancelFailure).not.toHaveBeenCalled()
  })

  it('skips Stripe when the organization never had a billing row', async () => {
    const { db, state } = fakeDb({ orgs: PAYING.orgs, billing: [] })
    const d = deps(async () => 'canceled')

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).not.toHaveBeenCalled()
    expect(state.orgs).toEqual([])
    expect(result.action).toBe('org deleted')
  })

  it('skips Stripe when the billing row holds no subscription, as after a cancel', async () => {
    const { db, state } = fakeDb({
      orgs: PAYING.orgs,
      billing: [{ org_id: 'org-uuid-1', stripe_subscription_id: null }],
    })
    const d = deps(async () => 'canceled')

    await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).not.toHaveBeenCalled()
    expect(state.orgs).toEqual([])
  })

  it('still deletes when Stripe is not configured, and says the subscription was left', async () => {
    const { db, state } = fakeDb(PAYING)
    const d = deps(async () => 'not_configured')

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(state.orgs).toEqual([])
    expect(result.action).toBe('org deleted, subscription left, stripe not configured')
    expect(d.reportCancelFailure).not.toHaveBeenCalled()
  })

  it('reports a failed cancel with the subscription id and still deletes', async () => {
    const { db, state } = fakeDb(PAYING)
    const failure = new Error('Stripe is unreachable')
    const d = deps(async () => {
      throw failure
    })

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.reportCancelFailure).toHaveBeenCalledExactlyOnceWith('sub_live_plan', failure)
    // Clerk has already deleted the organization. Keeping its rows would
    // leave data nobody can sign in to, so the delete goes ahead.
    expect(state.orgs).toEqual([])
    expect(state.billing).toEqual([])
    expect(result.action).toBe('org deleted, subscription cancel failed and reported')
  })

  it('is safe to receive twice: the repeat finds no organization and touches nothing', async () => {
    const { db, calls } = fakeDb(PAYING)
    const d = deps(async () => 'canceled', calls)

    await deleteOrganization(db, 'org_clerk_1', d)
    const repeat = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).toHaveBeenCalledTimes(1)
    expect(calls.filter((c) => c === 'delete organizations')).toHaveLength(1)
    expect(repeat).toEqual({
      action: 'org delete ignored, org unknown',
      clerkOrgId: 'org_clerk_1',
    })
  })

  it('is safe to retry after the cancel worked and the delete did not', async () => {
    // The first delivery cancels, then the database drops the connection.
    // The handler throws, the route answers 500, and Clerk sends it again.
    // The second delivery finds the subscription already ended.
    const { db, state, failNextDelete } = fakeDb(PAYING)
    const outcomes: Array<'canceled' | 'already_ended'> = ['canceled', 'already_ended']
    const d = deps(async () => outcomes.shift()!)

    failNextDelete()
    await expect(deleteOrganization(db, 'org_clerk_1', d)).rejects.toThrow('connection lost')
    expect(state.orgs).toHaveLength(1)

    const retry = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).toHaveBeenCalledTimes(2)
    expect(d.reportCancelFailure).not.toHaveBeenCalled()
    expect(state.orgs).toEqual([])
    expect(retry.action).toBe('org deleted, subscription canceled')
  })

  it('never touches another organization or its subscription', async () => {
    const { db, state } = fakeDb({
      orgs: [...PAYING.orgs, { id: 'org-uuid-2', clerk_org_id: 'org_clerk_2' }],
      billing: [...PAYING.billing, { org_id: 'org-uuid-2', stripe_subscription_id: 'sub_other' }],
    })
    const d = deps(async () => 'canceled')

    await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).toHaveBeenCalledExactlyOnceWith('sub_live_plan')
    expect(state.orgs).toEqual([{ id: 'org-uuid-2', clerk_org_id: 'org_clerk_2' }])
    expect(state.billing).toEqual([{ org_id: 'org-uuid-2', stripe_subscription_id: 'sub_other' }])
  })
})

describe('cancelSubscriptionNow', () => {
  beforeEach(() => {
    stripeCancel.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('cancels at once, with no proration or final invoice asked for', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
    stripeCancel.mockResolvedValue({ id: 'sub_live_plan', status: 'canceled' })

    await expect(cancelSubscriptionNow('sub_live_plan')).resolves.toBe('canceled')
    // The id and nothing else: Stripe's defaults are no proration and no
    // invoice, which is the no refund position the Terms take.
    expect(stripeCancel).toHaveBeenCalledExactlyOnceWith('sub_live_plan')
  })

  it('skips, without calling Stripe, when no key is configured', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', '')

    await expect(cancelSubscriptionNow('sub_live_plan')).resolves.toBe('not_configured')
    expect(stripeCancel).not.toHaveBeenCalled()
  })

  it('treats a subscription Stripe no longer has as already ended', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
    stripeCancel.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        code: 'resource_missing',
        message: 'No such subscription',
      }),
    )

    await expect(cancelSubscriptionNow('sub_live_plan')).resolves.toBe('already_ended')
  })

  it('throws every other Stripe failure for the caller to report', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
    stripeCancel.mockRejectedValue(
      new Stripe.errors.StripeAPIError({ type: 'api_error', message: 'Stripe is down' }),
    )

    await expect(cancelSubscriptionNow('sub_live_plan')).rejects.toThrow('Stripe is down')
  })
})

describe('reportCancelFailure', () => {
  const WEBHOOK = 'https://discord.com/api/webhooks/123456789/abcdefghijklmnop'
  let posted: string[]
  let logged: string[]

  beforeEach(() => {
    posted = []
    logged = []
    resetOpsReportGuard()
    vi.stubEnv('OPS_DISCORD_WEBHOOK', WEBHOOK)
    global.fetch = vi.fn(async (_url: unknown, init: unknown) => {
      posted.push(String((init as { body?: string }).body ?? ''))
      return new Response('', { status: 204 })
    }) as unknown as typeof fetch
    vi.spyOn(console, 'error').mockImplementation((text: unknown) => {
      logged.push(String(text))
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('reaches the operator channel and the log with the subscription id', async () => {
    await reportCancelFailure('sub_live_plan', new TypeError('fetch failed'))

    expect(posted).toHaveLength(1)
    expect(posted[0]).toContain('clerk.org_deleted.cancel_failed')
    expect(posted[0]).toContain('sub_live_plan')
    expect(posted[0]).toContain('TypeError')

    expect(logged).toHaveLength(1)
    const line = JSON.parse(logged[0]) as { event: string; detail: { error: string } }
    expect(line.event).toBe('clerk.org_deleted.cancel_failed')
    expect(line.detail.error).toBe('TypeError, subscription sub_live_plan')
  })

  it('carries the name of the error and never its text', async () => {
    // Stripe error text can quote request details, and any error text is
    // unvetted. The class is enough to tell an outage from a refusal.
    await reportCancelFailure(
      'sub_live_plan',
      new Error('No such customer: cus_123 (jordan@example.com, Northwind Dental)'),
    )

    for (const sink of [posted[0], logged[0]]) {
      expect(sink).not.toContain('jordan@example.com')
      expect(sink).not.toContain('Northwind')
      expect(sink).not.toContain('cus_123')
    }
  })

  it('never throws when the operator channel is down', async () => {
    global.fetch = vi.fn(async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch

    await expect(
      reportCancelFailure('sub_live_plan', new Error('x')),
    ).resolves.toBeUndefined()
  })
})
