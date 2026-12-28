import 'server-only'

import Stripe from 'stripe'

import type { ClerkSyncDeps } from '@/lib/db/clerk-sync'
import {
  failureClass,
  type CancelDeps,
  type SubscriptionCancelOutcome,
} from '@/lib/db/subscription-cancellations'
import type { SubscriptionCancellationReason } from '@/lib/db/types'
import { logError, logInfo, type LogEvent } from '@/lib/log'
import { reportOpsError } from '@/lib/ops/report'

import { createStripeClient, StripeConfigError } from './stripe'

/**
 * The Stripe half of every cancel Talvext makes on its own initiative.
 *
 * It began as the Stripe half of deleting an organization. When Clerk
 * reports an organization deleted, clerk-sync.ts deletes its row, and
 * org_billing goes with it by cascade. Nothing else knew about the
 * subscription, so before this module a deleted organization on a paid plan
 * kept being charged with no Billing page left to cancel from.
 *
 * Two more callers since migration 036 (docs/DECISIONS.md 2026-12-28): the
 * Stripe webhook, when a subscription turns up for an organization that was
 * deleted or that already has one, and the daily scheduled job, which asks
 * again about every cancel that failed. All three go through
 * src/lib/db/subscription-cancellations.ts, which writes the cancellation
 * down before calling anything here.
 *
 * The cancel is immediate, with Stripe's defaults: no proration and no final
 * invoice. Nothing is refunded for the period already paid, which is what
 * the Terms say (sections 9.7 and 20).
 */

function isResourceMissing(err: unknown): boolean {
  return err instanceof Stripe.errors.StripeInvalidRequestError && err.code === 'resource_missing'
}

/**
 * Cancels a subscription now. 'not_configured' when the deployment has no
 * Stripe key: the caller records that as a failure, because a subscription
 * id means somebody is being charged. 'already_ended' when Stripe no longer
 * has a subscription by that id that can be canceled, which is what a repeat
 * finds after the first cancel succeeded, and what the retry finds after a
 * person canceled it by hand. Every other failure throws, for the caller to
 * record and report.
 *
 * When Stripe refuses the cancel as a bad request, the subscription is read
 * once to see whether it has in fact ended. Without that, a refusal Stripe
 * words differently from "no such subscription" would be retried forever
 * for a subscription that is already gone.
 */
export async function cancelSubscriptionNow(
  subscriptionId: string,
): Promise<SubscriptionCancelOutcome> {
  let stripe: Stripe
  try {
    stripe = createStripeClient()
  } catch (err) {
    if (err instanceof StripeConfigError) return 'not_configured'
    throw err
  }
  try {
    await stripe.subscriptions.cancel(subscriptionId)
    return 'canceled'
  } catch (err) {
    if (isResourceMissing(err)) return 'already_ended'
    if (err instanceof Stripe.errors.StripeInvalidRequestError) {
      let status: Stripe.Subscription.Status
      try {
        status = (await stripe.subscriptions.retrieve(subscriptionId)).status
      } catch (readErr) {
        if (isResourceMissing(readErr)) return 'already_ended'
        // The refusal is what happened; the read was only a second opinion.
        throw err
      }
      if (status === 'canceled' || status === 'incomplete_expired') return 'already_ended'
    }
    throw err
  }
}

/**
 * Expires a Stripe Checkout session that is still open, so it can no longer
 * be paid. Called when its organization is deleted. Quiet when there is no
 * key, and quiet when Stripe says the session cannot be expired: it was
 * already paid or already expired, and a paid one is caught by the webhook
 * (stripe-sync.ts cancels a subscription whose organization was deleted).
 * Anything else throws for the caller to log; nothing depends on it.
 */
export async function expireCheckoutSession(sessionId: string): Promise<void> {
  let stripe: Stripe
  try {
    stripe = createStripeClient()
  } catch (err) {
    if (err instanceof StripeConfigError) return
    throw err
  }
  try {
    await stripe.checkout.sessions.expire(sessionId)
  } catch (err) {
    if (err instanceof Stripe.errors.StripeInvalidRequestError) return
    throw err
  }
}

const CANCEL_FAILED: Record<SubscriptionCancellationReason, LogEvent> = {
  org_deleted: 'clerk.org_deleted.cancel_failed',
  orphan_checkout: 'stripe.orphan_checkout.cancel_failed',
  extra_subscription: 'stripe.extra_subscription.cancel_failed',
}

/**
 * Tells the operator that a subscription Talvext meant to cancel is still
 * running. The cancellation is written down and asked again every day, so
 * this is a notice and not the only memory of it; the operator can also
 * cancel it by hand in the Stripe dashboard, and the next retry will find it
 * gone.
 *
 * The line carries the failure's class and the subscription id, and that id
 * is the one exception this codebase makes to keeping Stripe identifiers out
 * of its logs: the organization that held it may already be deleted. No
 * name, no address, and no Stripe error text, which can quote request
 * details.
 *
 * Awaited by the caller rather than fired and forgotten: the webhook answers
 * right after, and a report that is still in flight when the function is
 * frozen is a report that never arrives. reportOpsError never throws.
 */
export async function reportCancelFailure(
  subscriptionId: string,
  err: unknown,
  why: SubscriptionCancellationReason = 'org_deleted',
): Promise<void> {
  const event = CANCEL_FAILED[why]
  const reason = `${failureClass(err)}, subscription ${subscriptionId}`
  logError(event, 'failed', { error: reason })
  await reportOpsError({ event, reason })
}

const CANCELED_UNASKED: Record<
  Exclude<SubscriptionCancellationReason, 'org_deleted'>,
  LogEvent
> = {
  orphan_checkout: 'stripe.orphan_checkout.canceled',
  extra_subscription: 'stripe.extra_subscription.canceled',
}

/**
 * Tells the operator that Talvext canceled a subscription nobody asked it to
 * cancel: one paid for after its organization was deleted, or a second one
 * for an organization that already had a plan. The cancel worked, and the
 * customer may still have been charged for it, so a person has to look.
 */
export async function reportCanceledSubscription(
  subscriptionId: string,
  why: Exclude<SubscriptionCancellationReason, 'org_deleted'>,
): Promise<void> {
  const event = CANCELED_UNASKED[why]
  const reason = `subscription ${subscriptionId} canceled, check for a charge to refund`
  logInfo(event, 'ok', { note: reason })
  await reportOpsError({ event, reason })
}

/** The Stripe half every recorded cancel needs. */
export const SUBSCRIPTION_CANCEL: CancelDeps = {
  cancelSubscription: cancelSubscriptionNow,
  reportCancelFailure,
}

/** What the Clerk webhook route hands the sync. */
export const ORG_DELETION_BILLING: ClerkSyncDeps = {
  ...SUBSCRIPTION_CANCEL,
  expireCheckoutSession,
}
