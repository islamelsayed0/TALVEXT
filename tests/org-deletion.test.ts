import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cancelSubscriptionNow,
  reportCanceledSubscription,
  reportCancelFailure,
} from '@/lib/billing/org-deletion'
import { deleteOrganization, type ClerkSyncDeps } from '@/lib/db/clerk-sync'
import { failureClass, StripeNotConfiguredError } from '@/lib/db/subscription-cancellations'
import { resetOpsReportGuard } from '@/lib/ops/report'

/**
 * Deleting an organization that still holds a paid subscription.
 *
 * Clerk's organization.deleted used to delete the row and nothing else.
 * org_billing cascades with it, so the subscription id was gone and Stripe
 * kept charging an organization that no longer had a Billing page. The first
 * fix canceled the subscription before the delete. It still lost one case:
 * a cancel that FAILED was reported once and then forgotten, because the row
 * that held the id cascaded away a moment later.
 *
 * These tests hold the second fix (migration 036) from both ends: the
 * database half in clerk-sync.ts (write the cancellation down, outside the
 * cascade, then ask Stripe, then delete) and the Stripe half in
 * billing/org-deletion.ts (cancel now, say so when there is no key, report a
 * failure by its class).
 *
 * The database is a small in memory stand in that answers the calls the
 * handler makes, and deletes the billing row with its organization the way
 * the foreign key does. The two recovery tables are NOT cascaded, which is
 * the point of them. The real tables, grants and cascade are proven against
 * Postgres in tests/isolation/billing-recovery-isolation.test.ts.
 */

const stripeCancel = vi.hoisted(() => vi.fn())
const stripeRetrieve = vi.hoisted(() => vi.fn())

// The real client, with its real missing key check, and two methods replaced
// so no test reaches Stripe.
vi.mock('@/lib/billing/stripe', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/billing/stripe')>()
  return {
    ...actual,
    createStripeClient: () => {
      actual.createStripeClient()
      return { subscriptions: { cancel: stripeCancel, retrieve: stripeRetrieve } }
    },
  }
})

type OrgRow = { id: string; clerk_org_id: string }
type BillingRow = {
  org_id: string
  stripe_subscription_id: string | null
  checkout_session_id?: string | null
}
type CancellationRow = {
  subscription_id: string
  reason: string
  attempts: number
  last_attempt_at: string | null
  last_error: string | null
  done_at: string | null
}

function fakeDb(seed: { orgs: OrgRow[]; billing: BillingRow[] }) {
  const state = {
    orgs: [...seed.orgs],
    billing: [...seed.billing],
    deleted: [] as string[],
    cancellations: [] as CancellationRow[],
  }
  const calls: string[] = []
  let failNextDelete = false

  const readOne = (table: string) => ({
    eq(column: string, value: string) {
      return {
        async maybeSingle() {
          calls.push(`read ${table}`)
          const rows: Array<Record<string, unknown>> =
            table === 'organizations'
              ? state.orgs
              : table === 'org_billing'
                ? state.billing
                : state.cancellations
          return { data: rows.find((r) => r[column] === value) ?? null, error: null }
        },
      }
    },
  })

  const db = {
    from(table: string) {
      if (table === 'deleted_organizations') {
        return {
          async upsert(row: { clerk_org_id: string }) {
            calls.push(`remember ${row.clerk_org_id} was deleted`)
            if (!state.deleted.includes(row.clerk_org_id)) state.deleted.push(row.clerk_org_id)
            return { error: null }
          },
        }
      }
      if (table === 'subscription_cancellations') {
        return {
          // on conflict do nothing: a second record of the same subscription
          // writes no row and returns none.
          upsert(row: { subscription_id: string; reason: string }) {
            return {
              async select() {
                if (state.cancellations.some((c) => c.subscription_id === row.subscription_id)) {
                  return { data: [], error: null }
                }
                calls.push(`record ${row.subscription_id}`)
                const created: CancellationRow = {
                  ...row,
                  attempts: 0,
                  last_attempt_at: null,
                  last_error: null,
                  done_at: null,
                }
                state.cancellations.push(created)
                return { data: [{ ...created }], error: null }
              },
            }
          },
          select: () => readOne(table),
          update(patch: Partial<CancellationRow>) {
            return {
              async eq(_column: string, value: string) {
                calls.push(`stamp ${value}`)
                const row = state.cancellations.find((c) => c.subscription_id === value)
                if (row) Object.assign(row, patch)
                return { error: null }
              },
            }
          },
        }
      }
      return {
        select: () => readOne(table),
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
              // The cascade takes the billing row. Nothing takes the two
              // recovery tables: they have no organization to follow.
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
    reportCancelFailure: vi.fn<ClerkSyncDeps['reportCancelFailure']>(async () => {}),
    expireCheckoutSession: vi.fn<ClerkSyncDeps['expireCheckoutSession']>(async (id) => {
      calls.push(`expire ${id}`)
    }),
  }
}

const PAYING = {
  orgs: [{ id: 'org-uuid-1', clerk_org_id: 'org_clerk_1' }],
  billing: [{ org_id: 'org-uuid-1', stripe_subscription_id: 'sub_live_plan' }],
}

describe('deleteOrganization', () => {
  it('writes the cancellation down, then cancels, then deletes the row that remembered the subscription', async () => {
    const { db, state, calls } = fakeDb(PAYING)
    const d = deps(async () => 'canceled', calls)

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).toHaveBeenCalledExactlyOnceWith('sub_live_plan')
    expect(calls).toEqual([
      'read organizations',
      'remember org_clerk_1 was deleted',
      'read org_billing',
      'record sub_live_plan',
      'cancel sub_live_plan',
      'stamp sub_live_plan',
      'delete organizations',
    ])
    expect(state.orgs).toEqual([])
    expect(state.billing).toEqual([])
    expect(result).toEqual({
      action: 'org deleted, subscription canceled',
      clerkOrgId: 'org_clerk_1',
    })
    expect(d.reportCancelFailure).not.toHaveBeenCalled()
    // Settled, and still on record after the organization is gone.
    expect(state.cancellations).toHaveLength(1)
    expect(state.cancellations[0]).toMatchObject({
      subscription_id: 'sub_live_plan',
      reason: 'org_deleted',
      attempts: 1,
      last_error: null,
    })
    expect(state.cancellations[0].done_at).not.toBeNull()
  })

  it('skips Stripe when the organization never had a billing row', async () => {
    const { db, state } = fakeDb({ orgs: PAYING.orgs, billing: [] })
    const d = deps(async () => 'canceled')

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).not.toHaveBeenCalled()
    expect(state.orgs).toEqual([])
    expect(state.cancellations).toEqual([])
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
    expect(state.cancellations).toEqual([])
    expect(state.orgs).toEqual([])
  })

  it('keeps a failed cancel on record after the organization is gone, and reports it', async () => {
    // The finding this closes: the report used to be the only memory of the
    // subscription, and the billing row that held the id is deleted below.
    const { db, state } = fakeDb(PAYING)
    const failure = new Error('Stripe is unreachable')
    const d = deps(async () => {
      throw failure
    })

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.reportCancelFailure).toHaveBeenCalledExactlyOnceWith(
      'sub_live_plan',
      failure,
      'org_deleted',
    )
    // Clerk has already deleted the organization. Keeping its rows would
    // leave data nobody can sign in to, so the delete goes ahead.
    expect(state.orgs).toEqual([])
    expect(state.billing).toEqual([])
    expect(result.action).toBe(
      'org deleted, subscription cancel failed, recorded for retry and reported',
    )
    // Still owed: not done, one attempt, and the class of what went wrong.
    expect(state.cancellations).toEqual([
      expect.objectContaining({
        subscription_id: 'sub_live_plan',
        reason: 'org_deleted',
        attempts: 1,
        last_error: 'Error',
        done_at: null,
      }),
    ])
  })

  it('counts a deployment with no Stripe key as a failed cancel, not a skipped one', async () => {
    // A subscription id means somebody is being charged. "Not configured"
    // used to be reported to nobody and remembered nowhere.
    const { db, state } = fakeDb(PAYING)
    const d = deps(async () => 'not_configured')

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(state.orgs).toEqual([])
    expect(result.action).toBe(
      'org deleted, subscription cancel failed, recorded for retry and reported',
    )
    expect(d.reportCancelFailure).toHaveBeenCalledTimes(1)
    const [subscriptionId, err, why] = d.reportCancelFailure.mock.calls[0]
    expect(subscriptionId).toBe('sub_live_plan')
    expect(err).toBeInstanceOf(StripeNotConfiguredError)
    expect(why).toBe('org_deleted')
    expect(state.cancellations[0]).toMatchObject({
      done_at: null,
      attempts: 1,
      last_error: 'StripeNotConfigured',
    })
  })

  it('remembers the organization was deleted, so a checkout paid afterward can be recognized', async () => {
    const { db, state } = fakeDb(PAYING)
    await deleteOrganization(db, 'org_clerk_1', deps(async () => 'canceled'))
    expect(state.deleted).toEqual(['org_clerk_1'])
  })

  it('does not remember an organization it never held', async () => {
    const { db, state } = fakeDb(PAYING)
    await deleteOrganization(db, 'org_from_elsewhere', deps(async () => 'canceled'))
    expect(state.deleted).toEqual([])
  })

  it('expires an open checkout session before it deletes', async () => {
    const { db, calls } = fakeDb({
      orgs: PAYING.orgs,
      billing: [
        { org_id: 'org-uuid-1', stripe_subscription_id: null, checkout_session_id: 'cs_open' },
      ],
    })
    const d = deps(async () => 'canceled', calls)

    await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.expireCheckoutSession).toHaveBeenCalledExactlyOnceWith('cs_open')
    expect(calls.indexOf('expire cs_open')).toBeLessThan(calls.indexOf('delete organizations'))
    expect(d.cancelSubscription).not.toHaveBeenCalled()
  })

  it('still cancels and deletes when the checkout session cannot be expired', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db, state } = fakeDb({
      orgs: PAYING.orgs,
      billing: [
        {
          org_id: 'org-uuid-1',
          stripe_subscription_id: 'sub_live_plan',
          checkout_session_id: 'cs_open',
        },
      ],
    })
    const d = deps(async () => 'canceled')
    d.expireCheckoutSession.mockRejectedValue(new Error('Stripe is unreachable'))

    const result = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).toHaveBeenCalledExactlyOnceWith('sub_live_plan')
    expect(state.orgs).toEqual([])
    expect(result.action).toBe('org deleted, subscription canceled')
    vi.restoreAllMocks()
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
    // The second delivery finds the cancellation already written down and
    // settled, so Stripe is not asked a second time.
    const { db, state, failNextDelete } = fakeDb(PAYING)
    const d = deps(async () => 'canceled')

    failNextDelete()
    await expect(deleteOrganization(db, 'org_clerk_1', d)).rejects.toThrow('connection lost')
    expect(state.orgs).toHaveLength(1)

    const retry = await deleteOrganization(db, 'org_clerk_1', d)

    expect(d.cancelSubscription).toHaveBeenCalledTimes(1)
    expect(d.reportCancelFailure).not.toHaveBeenCalled()
    expect(state.orgs).toEqual([])
    expect(retry.action).toBe('org deleted, subscription cancel already recorded')
    expect(state.cancellations).toHaveLength(1)
    expect(state.cancellations[0].done_at).not.toBeNull()
  })

  it('a second delivery of a FAILED cancel reports once, not once per delivery', async () => {
    const { db, state, failNextDelete } = fakeDb(PAYING)
    const d = deps(async () => {
      throw new Error('Stripe is unreachable')
    })

    failNextDelete()
    await expect(deleteOrganization(db, 'org_clerk_1', d)).rejects.toThrow('connection lost')
    await deleteOrganization(db, 'org_clerk_1', d)

    // The retry job owns it from here.
    expect(d.cancelSubscription).toHaveBeenCalledTimes(1)
    expect(d.reportCancelFailure).toHaveBeenCalledTimes(1)
    expect(state.orgs).toEqual([])
    expect(state.cancellations[0]).toMatchObject({ done_at: null, attempts: 1 })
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
    expect(state.cancellations.map((c) => c.subscription_id)).toEqual(['sub_live_plan'])
    expect(state.deleted).toEqual(['org_clerk_1'])
  })
})

describe('cancelSubscriptionNow', () => {
  beforeEach(() => {
    stripeCancel.mockReset()
    stripeRetrieve.mockReset()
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

  it('says so, without calling Stripe, when no key is configured', async () => {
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

  it('reads the subscription when Stripe refuses the cancel, and finds one that has ended', async () => {
    // Stripe does not always word "already canceled" as a missing resource.
    // Without the second read, that refusal would be retried every day for
    // a subscription that is gone.
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
    stripeCancel.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        message: 'This subscription cannot be canceled',
      }),
    )
    stripeRetrieve.mockResolvedValue({ id: 'sub_live_plan', status: 'canceled' })

    await expect(cancelSubscriptionNow('sub_live_plan')).resolves.toBe('already_ended')
    expect(stripeRetrieve).toHaveBeenCalledExactlyOnceWith('sub_live_plan')
  })

  it('throws the refusal when the subscription turns out to be alive', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
    stripeCancel.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        message: 'Refused for another reason',
      }),
    )
    stripeRetrieve.mockResolvedValue({ id: 'sub_live_plan', status: 'active' })

    await expect(cancelSubscriptionNow('sub_live_plan')).rejects.toThrow('Refused for another reason')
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

  it('names the event after why the cancel was owed', async () => {
    await reportCancelFailure('sub_orphan', new TypeError('fetch failed'), 'orphan_checkout')
    await reportCancelFailure('sub_extra', new TypeError('fetch failed'), 'extra_subscription')

    expect(posted[0]).toContain('stripe.orphan_checkout.cancel_failed')
    expect(posted[0]).toContain('sub_orphan')
    expect(posted[1]).toContain('stripe.extra_subscription.cancel_failed')
    expect(posted[1]).toContain('sub_extra')
  })

  it("reads a Stripe error's class, which its name does not carry", () => {
    // Every Stripe error is named plain "Error"; the class is in `type`.
    const down = new Stripe.errors.StripeConnectionError({
      type: 'api_error',
      message: 'An error occurred with our connection to Stripe',
    })
    expect(down.name).toBe('Error')
    expect(failureClass(down)).toBe('StripeConnectionError')
    expect(failureClass(new TypeError('fetch failed'))).toBe('TypeError')
    expect(failureClass(new StripeNotConfiguredError())).toBe('StripeNotConfigured')
    expect(failureClass('a string')).toBe('unknown')
  })

  it('tells the operator when a subscription nobody asked to cancel was canceled', async () => {
    const info: string[] = []
    vi.spyOn(console, 'log').mockImplementation((text: unknown) => {
      info.push(String(text))
    })

    await reportCanceledSubscription('sub_orphan', 'orphan_checkout')

    expect(posted).toHaveLength(1)
    expect(posted[0]).toContain('stripe.orphan_checkout.canceled')
    expect(posted[0]).toContain('sub_orphan')
    expect(posted[0]).toContain('check for a charge to refund')
    expect(JSON.parse(info[0])).toMatchObject({ event: 'stripe.orphan_checkout.canceled' })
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
