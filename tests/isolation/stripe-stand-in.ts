import type Stripe from 'stripe'
import { vi } from 'vitest'

import type { ClerkSyncDeps } from '@/lib/db/clerk-sync'
import type { StripeSyncDeps } from '@/lib/db/stripe-sync'
import type { SubscriptionCancelOutcome } from '@/lib/db/subscription-cancellations'

// A stand in for Stripe, for the suites that drive the two webhook syncs
// against the local stack (docs/DECISIONS.md 2026-12-28).
//
// Since migration 036 the Stripe sync does not write what an event SAYS. It
// reads the subscription from Stripe as it is NOW and writes that, so that an
// event delivered late cannot write the past. A test of that needs two
// things it can set apart: what an event's payload claims, and what Stripe
// holds. This is the second half. A test tells it what Stripe holds, hands
// its `deps` to the sync, and reads back what the sync asked of it.
//
// It keeps the one rule of the real thing that the sync relies on: a
// subscription that has been canceled stays canceled, and asking to cancel
// it again answers "already ended".
//
// This file lives in tests/isolation/ with the harness it serves, and
// CLAUDE.md rule 8 covers it too.

/** Stripe's own way of saying it has nothing by that id. */
function missing(id: string): Error {
  return Object.assign(new Error(`No such subscription: ${id}`), { code: 'resource_missing' })
}

export function stripeStandIn() {
  const held = new Map<string, Stripe.Subscription>()
  let cancelAnswer: (() => Promise<SubscriptionCancelOutcome>) | null = null

  const deps = {
    retrieveSubscription: vi.fn(async (id: string) => {
      const sub = held.get(id)
      if (!sub) throw missing(id)
      return sub
    }),
    cancelSubscription: vi.fn(async (id: string): Promise<SubscriptionCancelOutcome> => {
      if (cancelAnswer) return cancelAnswer()
      const sub = held.get(id)
      if (!sub || sub.status === 'canceled' || sub.status === 'incomplete_expired') {
        return 'already_ended'
      }
      held.set(id, { ...sub, status: 'canceled' })
      return 'canceled'
    }),
    reportCancelFailure: vi.fn<StripeSyncDeps['reportCancelFailure']>(async () => {}),
    reportCanceledSubscription: vi.fn<StripeSyncDeps['reportCanceledSubscription']>(
      async () => {},
    ),
    expireCheckoutSession: vi.fn<ClerkSyncDeps['expireCheckoutSession']>(async () => {}),
  } satisfies StripeSyncDeps & ClerkSyncDeps

  return {
    deps,
    /** What Stripe holds for this subscription from now on. */
    holds(sub: Stripe.Subscription) {
      held.set(sub.id, sub)
    },
    /** Stripe no longer has it at all. */
    forgets(id: string) {
      held.delete(id)
    },
    /** The status Stripe holds, or null when it holds nothing by that id. */
    statusOf(id: string): Stripe.Subscription.Status | null {
      return held.get(id)?.status ?? null
    },
    /** Every cancel from now on throws this, or answers as a deployment
     * with no Stripe key does. null puts the real behavior back. */
    cancelsFailWith(failure: Error | 'not_configured' | null) {
      cancelAnswer =
        failure === null
          ? null
          : failure === 'not_configured'
            ? async () => 'not_configured'
            : async () => {
                throw failure
              }
    },
  }
}

export type StripeStandIn = ReturnType<typeof stripeStandIn>

/**
 * For a path that must reach Stripe for nothing: every call throws. A
 * subscription delete is final at Stripe and needs no second read, and an
 * event that belongs to no organization here is left alone.
 */
export const STRIPE_UNTOUCHED: StripeSyncDeps & ClerkSyncDeps = {
  retrieveSubscription: () => {
    throw new Error('this test path must not read from Stripe')
  },
  cancelSubscription: () => {
    throw new Error('this test path must not cancel anything at Stripe')
  },
  reportCancelFailure: () => {
    throw new Error('this test path must not report a failed cancel')
  },
  reportCanceledSubscription: () => {
    throw new Error('this test path must not report a cancel')
  },
  expireCheckoutSession: () => {
    throw new Error('this test path must not expire a checkout session')
  },
}
