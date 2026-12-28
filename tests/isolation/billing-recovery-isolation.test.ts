import { randomUUID } from 'node:crypto'

import type Stripe from 'stripe'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { getEntitlements } from '@/lib/billing/entitlements'
import { claimCheckoutSession, readCheckoutSessionId } from '@/lib/db/billing'
import { deleteOrganization } from '@/lib/db/clerk-sync'
import { insertGrant } from '@/lib/db/plan-grants'
import { applyStripeEvent } from '@/lib/db/stripe-sync'
import {
  cancelRecorded,
  listOutstandingCancellations,
  organizationWasDeleted,
  pruneBillingRecovery,
  RECOVERY_RETENTION_DAYS,
  retryOutstandingCancellations,
} from '@/lib/db/subscription-cancellations'
import {
  CLAIM_SHAPES,
  createAnonClient,
  createMemberClient,
  createServiceClient,
  memberToken,
  preflight,
  type TestClient,
} from './local-stack'
import { STRIPE_UNTOUCHED, stripeStandIn, type StripeStandIn } from './stripe-stand-in'

// Isolation proof for billing recovery (migration 036, docs/DECISIONS.md
// 2026-12-28). Extends the suite per CLAUDE.md rules 2 and 8 (never skip,
// weaken, or delete). Everything here runs the real data layer against the
// real database; only Stripe is a stand in. Under test:
//
//   - THE TWO RECOVERY TABLES ARE SERVICE ROLE TERRITORY OUTRIGHT:
//     subscription_cancellations and deleted_organizations give no user
//     session any verb, an organization's own admin included. They hold
//     Stripe ids and Clerk ids for every tenant.
//   - A CANCELLATION OUTLIVES ITS ORGANIZATION: an organization that pays is
//     deleted while Stripe is down. The organization and its billing row are
//     gone, and the cancellation is still on record, and the scheduled retry
//     asks again until Stripe confirms, or says the subscription is already
//     gone. A deployment with no Stripe key is a recorded failure too.
//   - A CHECKOUT PAID AFTER ITS ORGANIZATION IS GONE IS CANCELED, once,
//     whichever of its events arrives first, and a subscription this
//     database never knew is left alone.
//   - AN EVENT DELIVERED LATE CANNOT WRITE THE PAST: what is written is what
//     Stripe holds now. A stale update after a delete, and an old
//     subscription's event after a newer one, each change nothing; with and
//     without an open plan grant.
//   - A SECOND SUBSCRIPTION FOR ONE ORGANIZATION IS CANCELED and the first
//     keeps the row.
//   - ONE OPEN CHECKOUT PER ORGANIZATION: the claim is a compare and set,
//     settled by Postgres when two arrive at once.
//   - WHAT IS NO LONGER NEEDED IS REMOVED after thirty days, and a
//     cancellation still owed never is.

const runId = randomUUID()

let service: TestClient
let seeded = false

type Org = { id: string; clerkOrgId: string }
const made: string[] = []

/** A new organization, as the Clerk webhook would have synced it. */
async function makeOrg(tag: string): Promise<Org> {
  const clerkOrgId = `org_recov_${tag}_${runId}`
  const { data, error } = await service
    .from('organizations')
    .insert({ clerk_org_id: clerkOrgId, name: `Recovery Test ${tag}` })
    .select('id')
    .single()
  if (error) throw new Error(`Seeding organization ${tag} failed: ${error.message}`)
  made.push(clerkOrgId)
  return { id: data.id, clerkOrgId }
}

const subId = (tag: string) => `sub_recov_${tag}_${runId}`
const custId = (tag: string) => `cus_recov_${tag}_${runId}`

/** A subscription as Stripe returns one. */
function subscription(opts: {
  id: string
  customer: string
  clerkOrgId?: string
  lookupKey?: string
  status?: Stripe.Subscription.Status
}): Stripe.Subscription {
  return {
    id: opts.id,
    object: 'subscription',
    status: opts.status ?? 'active',
    customer: opts.customer,
    metadata: opts.clerkOrgId ? { clerk_org_id: opts.clerkOrgId } : {},
    cancel_at_period_end: false,
    items: {
      object: 'list',
      data: [
        {
          id: 'si_0',
          object: 'subscription_item',
          current_period_end: 1_830_000_000,
          price: {
            id: 'price_0',
            object: 'price',
            lookup_key: opts.lookupKey ?? 'talvext_pro_monthly',
          },
        },
      ],
    },
  } as unknown as Stripe.Subscription
}

let eventCounter = 0
function event(type: string, object: unknown): Stripe.Event {
  eventCounter += 1
  return {
    id: `evt_recov_${runId}_${eventCounter}`,
    object: 'event',
    type,
    data: { object },
  } as unknown as Stripe.Event
}

function checkoutCompleted(org: { clerkOrgId: string }, tag: string) {
  return event('checkout.session.completed', {
    id: `cs_recov_${tag}_${runId}`,
    object: 'checkout.session',
    mode: 'subscription',
    customer: custId(tag),
    subscription: subId(tag),
    metadata: { clerk_org_id: org.clerkOrgId },
  })
}

/** The organization starts paying: Stripe holds the subscription and its
 * created event is applied through the real sync. */
async function pay(
  stripe: StripeStandIn,
  org: Org,
  tag: string,
  lookupKey = 'talvext_pro_monthly',
): Promise<Stripe.Subscription> {
  const sub = subscription({
    id: subId(tag),
    customer: custId(tag),
    clerkOrgId: org.clerkOrgId,
    lookupKey,
  })
  stripe.holds(sub)
  const result = await applyStripeEvent(
    service,
    event('customer.subscription.created', sub),
    stripe.deps,
  )
  if (result.action !== 'subscription applied') throw new Error(result.action)
  return sub
}

async function billingRow(orgId: string) {
  const { data, error } = await service
    .from('org_billing')
    .select('plan, status, stripe_subscription_id, checkout_session_id')
    .eq('org_id', orgId)
    .maybeSingle()
  expect(error).toBeNull()
  return data
}

async function cancellation(subscriptionId: string) {
  const { data, error } = await service
    .from('subscription_cancellations')
    .select('reason, attempts, last_error, done_at')
    .eq('subscription_id', subscriptionId)
    .maybeSingle()
  expect(error).toBeNull()
  return data
}

async function orgExists(orgId: string): Promise<boolean> {
  const { data } = await service.from('organizations').select('id').eq('id', orgId)
  return (data ?? []).length === 1
}

/**
 * The service client, with the list of cancellations narrowed to the rows
 * this run made. The retry reads EVERY cancellation still owed, and this
 * suite shares one database with every other file running beside it, so an
 * unnarrowed retry here would ask about another file's row while that file
 * is still asserting on it. Only the list is narrowed. The filter, the
 * order, the limit and every write are the real ones.
 */
function onlyThisRun(db: TestClient): TestClient {
  return {
    from(table: string) {
      const query = db.from(table as 'subscription_cancellations')
      if (table !== 'subscription_cancellations') return query
      return new Proxy(query, {
        get(target, prop, receiver) {
          if (prop === 'select') {
            return (columns: string) =>
              target.select(columns).like('subscription_id', `%_${runId}`)
          }
          return Reflect.get(target, prop, receiver) as unknown
        },
      })
    },
  } as unknown as TestClient
}

/** A Stripe failure with a class, as the SDK throws one. */
const stripeDown = () =>
  Object.assign(new Error('connect ECONNREFUSED (never stored, never reported)'), {
    type: 'StripeConnectionError',
  })

beforeAll(async () => {
  await preflight()
  service = createServiceClient()
  seeded = true
}, 60_000)

afterAll(async () => {
  if (!seeded) return
  await service.from('organizations').delete().in('clerk_org_id', made)
  // Neither recovery table follows an organization, so both are cleared by
  // hand, by this run's suffix.
  await service.from('subscription_cancellations').delete().like('subscription_id', `%_${runId}`)
  await service.from('deleted_organizations').delete().like('clerk_org_id', `%_${runId}`)
})

describe('the recovery tables are service role territory outright', () => {
  const adminUser = `user_recov_admin_${runId}`
  let org: Org
  const heldSub = subId('verbs')
  const heldOrg = `org_recov_verbs_gone_${runId}`

  beforeAll(async () => {
    org = await makeOrg('verbs')
    const { error } = await service
      .from('org_members')
      .insert({ org_id: org.id, clerk_user_id: adminUser, role: 'admin' })
    if (error) throw new Error(error.message)
    const a = await service
      .from('subscription_cancellations')
      .insert({ subscription_id: heldSub, reason: 'org_deleted' })
    const b = await service.from('deleted_organizations').insert({ clerk_org_id: heldOrg })
    if (a.error || b.error) throw new Error(a.error?.message ?? b.error?.message)
  })

  // The most a tenant can hold: an admin by the column and by the claim.
  const sessions = [
    ['anon', () => createAnonClient()],
    ...CLAIM_SHAPES.map(
      (shape) =>
        [
          `an organization admin (${shape} claim shape)`,
          () =>
            createMemberClient(
              memberToken({
                clerkUserId: adminUser,
                clerkOrgId: org.clerkOrgId,
                shape,
                claimRole: 'admin',
              }),
            ),
        ] as const,
    ),
  ] as const

  describe.each(sessions)('%s', (_name, session) => {
    it('holds no verb on subscription_cancellations', async () => {
      const db = session()
      const read = await db.from('subscription_cancellations').select('subscription_id')
      const insert = await db
        .from('subscription_cancellations')
        .insert({ subscription_id: subId('forged'), reason: 'org_deleted' })
      // Marking a debt paid is the write that would matter most.
      const update = await db
        .from('subscription_cancellations')
        .update({ done_at: new Date().toISOString() })
        .eq('subscription_id', heldSub)
      const remove = await db
        .from('subscription_cancellations')
        .delete()
        .eq('subscription_id', heldSub)
      for (const answer of [read, insert, update, remove]) {
        expect(answer.error).not.toBeNull()
        expect(answer.error!.code).toBe('42501')
      }
    })

    it('holds no verb on deleted_organizations', async () => {
      const db = session()
      const read = await db.from('deleted_organizations').select('clerk_org_id')
      // Forging one would get a living organization's next checkout canceled.
      const insert = await db
        .from('deleted_organizations')
        .insert({ clerk_org_id: org.clerkOrgId })
      const update = await db
        .from('deleted_organizations')
        .update({ deleted_at: '2000-01-01T00:00:00Z' })
        .eq('clerk_org_id', heldOrg)
      const remove = await db.from('deleted_organizations').delete().eq('clerk_org_id', heldOrg)
      for (const answer of [read, insert, update, remove]) {
        expect(answer.error).not.toBeNull()
        expect(answer.error!.code).toBe('42501')
      }
    })
  })

  it('nothing moved: both rows are as the service role wrote them', async () => {
    expect(await cancellation(heldSub)).toEqual({
      reason: 'org_deleted',
      attempts: 0,
      last_error: null,
      done_at: null,
    })
    expect(await cancellation(subId('forged'))).toBeNull()
    expect(await organizationWasDeleted(service, heldOrg)).toBe(true)
    expect(await organizationWasDeleted(service, org.clerkOrgId)).toBe(false)
  })

  it('the table refuses a reason outside its three words, and an error text too long to be a class', async () => {
    const reason = await service
      .from('subscription_cancellations')
      .insert({ subscription_id: subId('badreason'), reason: 'because' as 'org_deleted' })
    expect(reason.error?.code).toBe('23514')
    const text = await service
      .from('subscription_cancellations')
      .insert({
        subscription_id: subId('longerror'),
        reason: 'org_deleted',
        last_error: 'x'.repeat(121),
      })
    expect(text.error?.code).toBe('23514')
  })

  it('anon cannot ask the membership helper, and a member is answered from the table', async () => {
    const anon = await createAnonClient().rpc('is_org_member', { p_org_id: org.id })
    expect(anon.error).not.toBeNull()

    const other = await makeOrg('verbs_other')
    const member = createMemberClient(
      memberToken({ clerkUserId: adminUser, clerkOrgId: org.clerkOrgId, shape: 'v2' }),
    )
    expect((await member.rpc('is_org_member', { p_org_id: org.id })).data).toBe(true)
    expect((await member.rpc('is_org_member', { p_org_id: other.id })).data).toBe(false)
  })
})

describe('a cancellation outlives its organization', () => {
  it('Stripe is down at the delete: the debt is kept, and asked again until Stripe confirms', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('down')
    await pay(stripe, org, 'down')
    const sub = subId('down')

    stripe.cancelsFailWith(stripeDown())
    const result = await deleteOrganization(service, org.clerkOrgId, stripe.deps)

    expect(result.action).toBe(
      'org deleted, subscription cancel failed, recorded for retry and reported',
    )
    // The organization is gone, and the billing row that held the
    // subscription id went with it. Before migration 036 this was the end:
    // nothing in the database remembered that Stripe was still charging.
    expect(await orgExists(org.id)).toBe(false)
    expect(await billingRow(org.id)).toBeNull()
    expect(stripe.statusOf(sub)).toBe('active')
    expect(await cancellation(sub)).toEqual({
      reason: 'org_deleted',
      attempts: 1,
      // The class of the failure. Never its text.
      last_error: 'StripeConnectionError',
      done_at: null,
    })
    expect(stripe.deps.reportCancelFailure).toHaveBeenCalledTimes(1)
    expect(stripe.deps.reportCancelFailure.mock.calls[0][0]).toBe(sub)
    expect(stripe.deps.reportCancelFailure.mock.calls[0][2]).toBe('org_deleted')

    const mine = onlyThisRun(service)
    const owedNow = async () =>
      (await listOutstandingCancellations(mine, 50)).map((c) => c.subscription_id)
    expect(await owedNow()).toContain(sub)

    // The next day's run, with Stripe still down: asked again, failed
    // again, reported again, and still owed.
    const second = await retryOutstandingCancellations(mine, stripe.deps, 50)
    expect(second.failed).toBeGreaterThanOrEqual(1)
    expect((await cancellation(sub))!.attempts).toBe(2)
    expect((await cancellation(sub))!.done_at).toBeNull()
    expect(stripe.deps.reportCancelFailure.mock.calls.filter((c) => c[0] === sub)).toHaveLength(2)

    // Stripe is back.
    stripe.cancelsFailWith(null)
    await retryOutstandingCancellations(mine, stripe.deps, 50)
    expect(stripe.statusOf(sub)).toBe('canceled')
    const settled = (await cancellation(sub))!
    expect(settled.attempts).toBe(3)
    expect(settled.last_error).toBeNull()
    expect(settled.done_at).not.toBeNull()
    expect(await owedNow()).not.toContain(sub)

    // And a settled one is never asked about again.
    const asked = stripe.deps.cancelSubscription.mock.calls.filter((c) => c[0] === sub).length
    await retryOutstandingCancellations(mine, stripe.deps, 50)
    expect(stripe.deps.cancelSubscription.mock.calls.filter((c) => c[0] === sub)).toHaveLength(asked)
  })

  it('no Stripe key while a subscription id exists is a recorded, reported failure', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('nokey')
    await pay(stripe, org, 'nokey')
    const sub = subId('nokey')

    stripe.cancelsFailWith('not_configured')
    const result = await deleteOrganization(service, org.clerkOrgId, stripe.deps)

    expect(result.action).toBe(
      'org deleted, subscription cancel failed, recorded for retry and reported',
    )
    expect(await orgExists(org.id)).toBe(false)
    expect(await cancellation(sub)).toEqual({
      reason: 'org_deleted',
      attempts: 1,
      last_error: 'StripeNotConfigured',
      done_at: null,
    })
    expect(stripe.deps.reportCancelFailure).toHaveBeenCalledTimes(1)

    // The key is set. The retry does what the delete could not.
    stripe.cancelsFailWith(null)
    await retryOutstandingCancellations(onlyThisRun(service), stripe.deps, 50)
    expect(stripe.statusOf(sub)).toBe('canceled')
    expect((await cancellation(sub))!.done_at).not.toBeNull()
  })

  it('a subscription canceled by hand in the meantime is found already gone, and the debt is closed', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('byhand')
    const sub = await pay(stripe, org, 'byhand')

    stripe.cancelsFailWith(stripeDown())
    await deleteOrganization(service, org.clerkOrgId, stripe.deps)
    expect((await cancellation(sub.id))!.done_at).toBeNull()

    // The operator read the report and canceled it in the Stripe dashboard.
    stripe.holds({ ...sub, status: 'canceled' })
    stripe.cancelsFailWith(null)
    await retryOutstandingCancellations(onlyThisRun(service), stripe.deps, 50)

    const settled = (await cancellation(sub.id))!
    expect(settled.done_at).not.toBeNull()
    expect(settled.last_error).toBeNull()
  })

  it('when the cancel works, it is on record as done, and the organization is remembered as deleted', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('clean')
    await pay(stripe, org, 'clean')

    expect(await organizationWasDeleted(service, org.clerkOrgId)).toBe(false)
    const result = await deleteOrganization(service, org.clerkOrgId, stripe.deps)

    expect(result.action).toBe('org deleted, subscription canceled')
    expect(stripe.statusOf(subId('clean'))).toBe('canceled')
    expect(stripe.deps.reportCancelFailure).not.toHaveBeenCalled()
    const row = (await cancellation(subId('clean')))!
    expect(row).toMatchObject({ reason: 'org_deleted', attempts: 1, last_error: null })
    expect(row.done_at).not.toBeNull()
    expect(await organizationWasDeleted(service, org.clerkOrgId)).toBe(true)
  })

  it('an open checkout session is expired before the organization goes', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('opencs')
    const session = `cs_recov_open_${runId}`
    const { error } = await service
      .from('org_billing')
      .insert({ org_id: org.id, checkout_session_id: session })
    expect(error).toBeNull()

    const result = await deleteOrganization(service, org.clerkOrgId, stripe.deps)

    expect(result.action).toBe('org deleted')
    expect(stripe.deps.expireCheckoutSession).toHaveBeenCalledExactlyOnceWith(session)
    expect(stripe.deps.cancelSubscription).not.toHaveBeenCalled()
    expect(await orgExists(org.id)).toBe(false)
  })

  it('a cancellation is recorded once: the second call asks Stripe nothing', async () => {
    const stripe = stripeStandIn()
    const sub = subscription({ id: subId('once'), customer: custId('once') })
    stripe.holds(sub)

    expect(await cancelRecorded(service, sub.id, 'org_deleted', stripe.deps)).toBe('canceled')
    // A later event about the same subscription, for a different reason.
    expect(await cancelRecorded(service, sub.id, 'extra_subscription', stripe.deps)).toBe(
      'already_recorded',
    )
    expect(stripe.deps.cancelSubscription).toHaveBeenCalledTimes(1)
    // The first reason stands.
    expect((await cancellation(sub.id))!.reason).toBe('org_deleted')
  })
})

describe('a checkout paid after its organization is gone', () => {
  it('is canceled and reported, once, whichever event arrives first and however often', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('orphan')
    // The checkout was opened while the organization existed. Then it was
    // deleted, with nothing to cancel yet.
    expect((await deleteOrganization(service, org.clerkOrgId, stripe.deps)).action).toBe(
      'org deleted',
    )

    // And then somebody paid.
    const sub = subscription({
      id: subId('orphan'),
      customer: custId('orphan'),
      clerkOrgId: org.clerkOrgId,
    })
    stripe.holds(sub)

    const completed = await applyStripeEvent(service, checkoutCompleted(org, 'orphan'), stripe.deps)
    expect(completed.action).toBe('checkout for a deleted organization: canceled and reported')
    expect(completed.clerkOrgId).toBe(org.clerkOrgId)
    expect(stripe.statusOf(sub.id)).toBe('canceled')

    // The subscription's own events arrive too, carrying what was true when
    // they were made.
    const created = await applyStripeEvent(
      service,
      event('customer.subscription.created', sub),
      stripe.deps,
    )
    expect(created.action).toBe('subscription for a deleted organization: cancel already recorded')
    // And the checkout event is delivered a second time.
    const again = await applyStripeEvent(service, checkoutCompleted(org, 'orphan'), stripe.deps)
    expect(again.action).toBe('checkout ignored, organization deleted and subscription ended')

    expect(stripe.deps.cancelSubscription).toHaveBeenCalledExactlyOnceWith(sub.id)
    expect(stripe.deps.reportCanceledSubscription).toHaveBeenCalledExactlyOnceWith(
      sub.id,
      'orphan_checkout',
    )
    expect(stripe.deps.reportCancelFailure).not.toHaveBeenCalled()
    const row = (await cancellation(sub.id))!
    expect(row).toMatchObject({ reason: 'orphan_checkout', attempts: 1, last_error: null })
    expect(row.done_at).not.toBeNull()
    // Nothing was entitled: there is no organization to entitle.
    expect(await billingRow(org.id)).toBeNull()
  })

  it('the subscription event arriving first cancels it just the same', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('orphan2')
    await deleteOrganization(service, org.clerkOrgId, stripe.deps)
    const sub = subscription({
      id: subId('orphan2'),
      customer: custId('orphan2'),
      clerkOrgId: org.clerkOrgId,
    })
    stripe.holds(sub)

    const created = await applyStripeEvent(
      service,
      event('customer.subscription.created', sub),
      stripe.deps,
    )
    expect(created.action).toBe('subscription for a deleted organization: canceled and reported')
    const completed = await applyStripeEvent(service, checkoutCompleted(org, 'orphan2'), stripe.deps)
    expect(completed.action).toBe('checkout ignored, organization deleted and subscription ended')

    expect(stripe.deps.cancelSubscription).toHaveBeenCalledTimes(1)
    expect(stripe.deps.reportCanceledSubscription).toHaveBeenCalledTimes(1)
    expect((await cancellation(sub.id))!.reason).toBe('orphan_checkout')
  })

  it('when that cancel fails it is kept and retried, like any other', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('orphan3')
    await deleteOrganization(service, org.clerkOrgId, stripe.deps)
    const sub = subscription({
      id: subId('orphan3'),
      customer: custId('orphan3'),
      clerkOrgId: org.clerkOrgId,
    })
    stripe.holds(sub)
    stripe.cancelsFailWith(stripeDown())

    const completed = await applyStripeEvent(service, checkoutCompleted(org, 'orphan3'), stripe.deps)
    expect(completed.action).toBe(
      'checkout for a deleted organization: cancel failed, recorded for retry and reported',
    )
    expect(stripe.deps.reportCancelFailure.mock.calls[0][2]).toBe('orphan_checkout')
    // Nobody is told it was canceled, because it was not.
    expect(stripe.deps.reportCanceledSubscription).not.toHaveBeenCalled()
    expect(await cancellation(sub.id)).toMatchObject({
      reason: 'orphan_checkout',
      last_error: 'StripeConnectionError',
      done_at: null,
    })

    stripe.cancelsFailWith(null)
    await retryOutstandingCancellations(onlyThisRun(service), stripe.deps, 50)
    expect(stripe.statusOf(sub.id)).toBe('canceled')
    expect((await cancellation(sub.id))!.done_at).not.toBeNull()
  })

  it('a subscription for an organization this database never held is left alone', async () => {
    // Another environment on the same Stripe account: its events reach this
    // endpoint too. It was never here, so it was never deleted here.
    const stripe = stripeStandIn()
    const stranger = { clerkOrgId: `org_recov_never_here_${runId}` }
    const sub = subscription({
      id: subId('stranger'),
      customer: custId('stranger'),
      clerkOrgId: stranger.clerkOrgId,
    })
    stripe.holds(sub)

    const created = await applyStripeEvent(
      service,
      event('customer.subscription.created', sub),
      stripe.deps,
    )
    expect(created.action).toBe('subscription ignored, no owning org')
    // The checkout event still throws, so Stripe retries while a Clerk sync
    // may be in flight. It cancels nothing.
    await expect(
      applyStripeEvent(service, checkoutCompleted(stranger, 'stranger'), stripe.deps),
    ).rejects.toThrow('organization not synced for checkout')

    expect(stripe.deps.cancelSubscription).not.toHaveBeenCalled()
    expect(stripe.statusOf(sub.id)).toBe('active')
    expect(await cancellation(sub.id)).toBeNull()
  })
})

describe.each([
  ['with no plan grant', false],
  ['with an open plan grant', true],
] as const)('events delivered out of order, %s', (_name, granted) => {
  const tag = (name: string) => `${name}_${granted ? 'g' : 'n'}`

  /** An organization on paid Basic, and on a granted Business plan above it
   * when this run of the block is the granted one. */
  async function start(name: string, stripe: StripeStandIn) {
    const org = await makeOrg(tag(name))
    if (granted) {
      await insertGrant(service, {
        orgId: org.id,
        plan: 'business',
        reason: 'A charity, approved by hand',
        grantedBy: 'Isolation suite',
        includeManagedAi: false,
        endsAt: null,
      })
    }
    const sub = await pay(stripe, org, tag(name), 'talvext_basic_monthly')
    return { org, sub }
  }

  /** What the organization is on: the plan it pays for, and the plan in force. */
  async function plans(org: Org) {
    const e = await getEntitlements(org.clerkOrgId, service)
    return { paid: e.paidPlan, inForce: e.plan, subscription: e.stripeSubscriptionId }
  }

  it('deleted, then a stale updated: the subscription does not come back', async () => {
    const stripe = stripeStandIn()
    const { org, sub } = await start('stale', stripe)
    expect(await plans(org)).toEqual({
      paid: 'basic',
      inForce: granted ? 'business' : 'basic',
      subscription: sub.id,
    })

    // Stripe ends the subscription. Its delete event arrives first.
    stripe.holds({ ...sub, status: 'canceled' })
    const deleted = await applyStripeEvent(
      service,
      event('customer.subscription.deleted', { ...sub, status: 'canceled' }),
      STRIPE_UNTOUCHED,
    )
    expect(deleted.action).toBe('subscription canceled')
    const afterDelete = await billingRow(org.id)
    expect(afterDelete).toMatchObject({
      plan: 'free',
      status: 'canceled',
      stripe_subscription_id: null,
    })

    // Then an update made BEFORE the delete is delivered, late. Its payload
    // still says active, on Pro. The old sync wrote that, and a canceled
    // subscription was entitled again with nothing left to end it.
    const stale = await applyStripeEvent(
      service,
      event('customer.subscription.updated', {
        ...subscription({
          id: sub.id,
          customer: custId(tag('stale')),
          clerkOrgId: org.clerkOrgId,
          lookupKey: 'talvext_pro_monthly',
        }),
        status: 'active',
      }),
      stripe.deps,
    )
    expect(stale.action).toBe('subscription ignored, not a living subscription')

    expect(await billingRow(org.id)).toEqual(afterDelete)
    expect(await plans(org)).toEqual({
      paid: 'free',
      inForce: granted ? 'business' : 'free',
      subscription: null,
    })
    expect(stripe.deps.cancelSubscription).not.toHaveBeenCalled()
  })

  it('an old subscription\'s events after a newer one: the newer one keeps the row', async () => {
    const stripe = stripeStandIn()
    const { org, sub: older } = await start('old', stripe)

    // The first subscription ends, and the organization subscribes again.
    stripe.holds({ ...older, status: 'canceled' })
    await applyStripeEvent(
      service,
      event('customer.subscription.deleted', { ...older, status: 'canceled' }),
      STRIPE_UNTOUCHED,
    )
    const newer = subscription({
      id: subId(`${tag('old')}_second`),
      customer: custId(tag('old')),
      clerkOrgId: org.clerkOrgId,
      lookupKey: 'talvext_pro_monthly',
    })
    stripe.holds(newer)
    const landed = await applyStripeEvent(
      service,
      event('customer.subscription.created', newer),
      stripe.deps,
    )
    expect(landed.action).toBe('subscription applied')
    const held = await billingRow(org.id)
    expect(held).toMatchObject({ plan: 'pro', status: 'active', stripe_subscription_id: newer.id })

    // Now the old subscription's leftovers arrive. An update that says it
    // is active on Basic: the old sync replaced the current id with it.
    const staleUpdate = await applyStripeEvent(
      service,
      event('customer.subscription.updated', older),
      stripe.deps,
    )
    expect(staleUpdate.action).toBe('subscription ignored, not the current subscription')
    // Its delete, delivered a second time: the old sync took the whole row
    // to free for any subscription of this customer.
    const staleDelete = await applyStripeEvent(
      service,
      event('customer.subscription.deleted', { ...older, status: 'canceled' }),
      STRIPE_UNTOUCHED,
    )
    expect(staleDelete.action).toBe('delete ignored, unknown subscription')

    expect(await billingRow(org.id)).toEqual(held)
    expect(await plans(org)).toEqual({
      paid: 'pro',
      inForce: granted ? 'business' : 'pro',
      subscription: newer.id,
    })
    // Neither is canceled by us: the old one had ended, the new one is the
    // organization's only living subscription.
    expect(stripe.deps.cancelSubscription).not.toHaveBeenCalled()
    expect(stripe.statusOf(newer.id)).toBe('active')
  })

  it('a newer subscription whose predecessor\'s delete never arrived takes its place', async () => {
    const stripe = stripeStandIn()
    const { org, sub: older } = await start('lost', stripe)

    // The first one ended at Stripe. Its delete event has not arrived.
    stripe.holds({ ...older, status: 'canceled' })
    const newer = subscription({
      id: subId(`${tag('lost')}_second`),
      customer: custId(tag('lost')),
      clerkOrgId: org.clerkOrgId,
      lookupKey: 'talvext_pro_monthly',
    })
    stripe.holds(newer)

    const landed = await applyStripeEvent(
      service,
      event('customer.subscription.created', newer),
      stripe.deps,
    )
    expect(landed.action).toBe('subscription applied')
    // Not mistaken for a second living subscription, so not canceled.
    expect(stripe.deps.cancelSubscription).not.toHaveBeenCalled()
    expect(await billingRow(org.id)).toMatchObject({
      plan: 'pro',
      stripe_subscription_id: newer.id,
    })

    // And when the late delete of the old one does come, it changes nothing.
    const late = await applyStripeEvent(
      service,
      event('customer.subscription.deleted', { ...older, status: 'canceled' }),
      STRIPE_UNTOUCHED,
    )
    expect(late.action).toBe('delete ignored, unknown subscription')
    expect((await plans(org)).paid).toBe('pro')
  })

  it('a stale update cannot bring an older plan back: what Stripe holds now is written', async () => {
    const stripe = stripeStandIn()
    const { org, sub } = await start('plan', stripe)

    // The organization moved to Pro. Stripe holds Pro.
    const onPro = subscription({
      id: sub.id,
      customer: custId(tag('plan')),
      clerkOrgId: org.clerkOrgId,
      lookupKey: 'talvext_pro_monthly',
    })
    stripe.holds(onPro)
    await applyStripeEvent(service, event('customer.subscription.updated', onPro), stripe.deps)
    expect((await plans(org)).paid).toBe('pro')

    // An earlier update, from when it was on Basic, is delivered after.
    const stale = await applyStripeEvent(
      service,
      event('customer.subscription.updated', sub),
      stripe.deps,
    )
    expect(stale.action).toBe('subscription applied')
    expect((await plans(org)).paid).toBe('pro')
  })

  it('a payment failure delivered after the card was fixed does not mark it past due', async () => {
    const stripe = stripeStandIn()
    const { org, sub } = await start('paid', stripe)
    // Stripe holds it active: the retry of the charge went through.
    const late = await applyStripeEvent(
      service,
      event('invoice.payment_failed', {
        id: `in_recov_${tag('paid')}_${runId}`,
        object: 'invoice',
        customer: custId(tag('paid')),
      }),
      stripe.deps,
    )
    expect(late.action).toBe('payment failure read, subscription applied')
    expect(await billingRow(org.id)).toMatchObject({
      status: 'active',
      stripe_subscription_id: sub.id,
    })
  })
})

describe('a second subscription for one organization', () => {
  it('is canceled and reported, and the first keeps the row', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('extra')
    const first = await pay(stripe, org, 'extra')
    const held = await billingRow(org.id)

    // Two checkouts were paid side by side. The second subscription lands.
    const second = subscription({
      id: subId('extra_second'),
      customer: custId('extra_second'),
      clerkOrgId: org.clerkOrgId,
      lookupKey: 'talvext_business_monthly',
    })
    stripe.holds(second)

    const created = await applyStripeEvent(
      service,
      event('customer.subscription.created', second),
      stripe.deps,
    )
    expect(created.action).toBe(
      'subscription not applied, a second subscription: canceled and reported',
    )
    const completed = await applyStripeEvent(
      service,
      checkoutCompleted(org, 'extra_second'),
      stripe.deps,
    )
    // Stripe now holds it canceled, so the checkout event finds old news.
    expect(completed.action).toBe('checkout ignored, not the current subscription')

    expect(stripe.statusOf(second.id)).toBe('canceled')
    expect(stripe.statusOf(first.id)).toBe('active')
    expect(stripe.deps.cancelSubscription).toHaveBeenCalledExactlyOnceWith(second.id)
    expect(stripe.deps.reportCanceledSubscription).toHaveBeenCalledExactlyOnceWith(
      second.id,
      'extra_subscription',
    )
    const row = (await cancellation(second.id))!
    expect(row.reason).toBe('extra_subscription')
    expect(row.done_at).not.toBeNull()
    expect(await cancellation(first.id)).toBeNull()

    // The organization is on what it had: the first subscription, on Pro.
    expect(await billingRow(org.id)).toEqual(held)

    // The canceled one's delete event changes nothing either.
    const deleted = await applyStripeEvent(
      service,
      event('customer.subscription.deleted', { ...second, status: 'canceled' }),
      STRIPE_UNTOUCHED,
    )
    expect(deleted.action).toBe('delete ignored, unknown subscription')
    expect(await billingRow(org.id)).toEqual(held)
  })

  it('arriving by its checkout event first is handled the same way', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('extra2')
    const first = await pay(stripe, org, 'extra2')
    const second = subscription({
      id: subId('extra2_second'),
      customer: custId('extra2_second'),
      clerkOrgId: org.clerkOrgId,
    })
    stripe.holds(second)

    const completed = await applyStripeEvent(
      service,
      checkoutCompleted(org, 'extra2_second'),
      stripe.deps,
    )
    expect(completed.action).toBe(
      'checkout not applied, a second subscription: canceled and reported',
    )
    expect(stripe.deps.cancelSubscription).toHaveBeenCalledExactlyOnceWith(second.id)
    expect((await billingRow(org.id))!.stripe_subscription_id).toBe(first.id)
  })
})

describe('one open checkout for an organization', () => {
  it('two claims at the same moment: Postgres lets exactly one through', async () => {
    const org = await makeOrg('claim')
    // The row the clickwrap write leaves, before any checkout.
    await service.from('org_billing').insert({ org_id: org.id })
    expect(await readCheckoutSessionId(service, org.id)).toBeNull()

    const sessions = Array.from({ length: 6 }, (_, i) => `cs_recov_claim_${i}_${runId}`)
    const won = await Promise.all(
      sessions.map((session) => claimCheckoutSession(service, org.id, null, session)),
    )
    expect(won.filter(Boolean)).toHaveLength(1)
    const winner = sessions[won.indexOf(true)]
    expect(await readCheckoutSessionId(service, org.id)).toBe(winner)

    // Replacing it needs the value that is there, not a guess.
    expect(await claimCheckoutSession(service, org.id, null, 'cs_late')).toBe(false)
    expect(await claimCheckoutSession(service, org.id, 'cs_wrong', 'cs_late')).toBe(false)
    expect(await readCheckoutSessionId(service, org.id)).toBe(winner)
    const next = `cs_recov_claim_next_${runId}`
    expect(await claimCheckoutSession(service, org.id, winner, next)).toBe(true)
    expect(await readCheckoutSessionId(service, org.id)).toBe(next)
  })

  it('the slot is cleared when a subscription lands, and survives nothing else', async () => {
    const stripe = stripeStandIn()
    const org = await makeOrg('slot')
    await service.from('org_billing').insert({ org_id: org.id })
    const session = `cs_recov_slot_${runId}`
    expect(await claimCheckoutSession(service, org.id, null, session)).toBe(true)

    await pay(stripe, org, 'slot')
    expect(await billingRow(org.id)).toMatchObject({
      plan: 'pro',
      stripe_subscription_id: subId('slot'),
      checkout_session_id: null,
    })
  })

  it('no user session can write the slot, the organization own admin included', async () => {
    const org = await makeOrg('slotrls')
    const admin = `user_recov_slot_admin_${runId}`
    await service.from('org_members').insert({ org_id: org.id, clerk_user_id: admin, role: 'admin' })
    await service.from('org_billing').insert({ org_id: org.id })

    const { error } = await createMemberClient(
      memberToken({ clerkUserId: admin, clerkOrgId: org.clerkOrgId, shape: 'v2', claimRole: 'admin' }),
    )
      .from('org_billing')
      .update({ checkout_session_id: 'cs_planted' })
      .eq('org_id', org.id)
    expect(error?.code).toBe('42501')
    expect(await readCheckoutSessionId(service, org.id)).toBeNull()
  })
})

describe('what is no longer needed is removed', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

  it('after thirty days, and never a cancellation still owed', async () => {
    expect(RECOVERY_RETENTION_DAYS).toBe(30)
    const ids = {
      doneOld: subId('prune_done_old'),
      doneRecent: subId('prune_done_recent'),
      owedOld: subId('prune_owed_old'),
    }
    const gone = {
      old: `org_recov_prune_old_${runId}`,
      recent: `org_recov_prune_recent_${runId}`,
    }
    const a = await service.from('subscription_cancellations').insert([
      { subscription_id: ids.doneOld, reason: 'org_deleted', recorded_at: daysAgo(40), done_at: daysAgo(31) },
      { subscription_id: ids.doneRecent, reason: 'org_deleted', recorded_at: daysAgo(40), done_at: daysAgo(29) },
      // Owed for three months. It is the one row that must never go.
      { subscription_id: ids.owedOld, reason: 'org_deleted', recorded_at: daysAgo(90), last_attempt_at: daysAgo(1) },
    ])
    const b = await service.from('deleted_organizations').insert([
      { clerk_org_id: gone.old, deleted_at: daysAgo(31) },
      { clerk_org_id: gone.recent, deleted_at: daysAgo(29) },
    ])
    expect(a.error).toBeNull()
    expect(b.error).toBeNull()

    // The real clock: only rows older than thirty days can match, and no
    // other file in this suite makes one.
    await pruneBillingRecovery(service, new Date())

    expect(await cancellation(ids.doneOld)).toBeNull()
    expect(await cancellation(ids.doneRecent)).not.toBeNull()
    expect(await cancellation(ids.owedOld)).toMatchObject({ done_at: null })
    expect(await organizationWasDeleted(service, gone.old)).toBe(false)
    expect(await organizationWasDeleted(service, gone.recent)).toBe(true)
  })

  it('the retry asks about the one waiting longest first, and no more than its limit', async () => {
    const stripe = stripeStandIn()
    const mine = onlyThisRun(service)
    // Settle whatever earlier tests in this file left owed, so the order
    // below is about these three rows only.
    await retryOutstandingCancellations(mine, stripeStandIn().deps, 100)
    expect(await listOutstandingCancellations(mine, 100)).toEqual([])

    const never = subId('order_never')
    const longAgo = subId('order_long_ago')
    const yesterday = subId('order_yesterday')
    const { error } = await service.from('subscription_cancellations').insert([
      { subscription_id: yesterday, reason: 'org_deleted', attempts: 3, last_attempt_at: daysAgo(1) },
      { subscription_id: longAgo, reason: 'org_deleted', attempts: 1, last_attempt_at: daysAgo(9) },
      { subscription_id: never, reason: 'org_deleted', attempts: 0, last_attempt_at: null },
    ])
    expect(error).toBeNull()
    expect((await listOutstandingCancellations(mine, 100)).map((c) => c.subscription_id)).toEqual([
      never,
      longAgo,
      yesterday,
    ])

    const summary = await retryOutstandingCancellations(mine, stripe.deps, 2)
    expect(summary).toEqual({ owed: 2, done: 2, failed: 0 })
    expect(stripe.deps.cancelSubscription.mock.calls.map((c) => c[0])).toEqual([never, longAgo])
    // The third comes round on the next run.
    expect((await listOutstandingCancellations(mine, 100)).map((c) => c.subscription_id)).toEqual([
      yesterday,
    ])
  })
})
