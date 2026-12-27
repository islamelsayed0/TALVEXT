import 'server-only'

import Stripe from 'stripe'

import type { ClerkSyncDeps, SubscriptionCancelOutcome } from '@/lib/db/clerk-sync'
import { errorName, logError } from '@/lib/log'
import { reportOpsError } from '@/lib/ops/report'

import { createStripeClient, StripeConfigError } from './stripe'

/**
 * The Stripe half of deleting an organization.
 *
 * When Clerk reports an organization deleted, clerk-sync.ts deletes its row,
 * and org_billing goes with it by cascade. Nothing else knew about the
 * subscription, so before this module a deleted organization on a paid plan
 * kept being charged with no Billing page left to cancel from. The sync now
 * calls these two functions before the row goes.
 *
 * The cancel is immediate, with Stripe's defaults: no proration and no final
 * invoice. Nothing is refunded for the period already paid, which is what
 * the Terms say (sections 9.7 and 20).
 */

/**
 * Cancels a subscription now. 'not_configured' when the deployment has no
 * Stripe key, which is a skip and not a failure: with no key nothing here
 * could have created a subscription either. 'already_ended' when Stripe no
 * longer knows a subscription by that id that can be canceled, which is what
 * a repeat delivery finds after the first one succeeded. Every other failure
 * throws, for the caller to report.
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
    if (
      err instanceof Stripe.errors.StripeInvalidRequestError &&
      err.code === 'resource_missing'
    ) {
      return 'already_ended'
    }
    throw err
  }
}

/**
 * Tells the operator that a subscription outlived its organization, so it
 * can be canceled by hand in the Stripe dashboard.
 *
 * The line carries the error's class and the subscription id, and that id is
 * the one exception this codebase makes to keeping Stripe identifiers out of
 * its logs: by the time anyone reads this, the row that held the id has been
 * deleted, so the report is the only place left to find it. No name, no
 * address, and no Stripe error text, which can quote request details.
 *
 * Awaited by the caller rather than fired and forgotten: the webhook answers
 * right after, and a report that is still in flight when the function is
 * frozen is a report that never arrives. reportOpsError never throws.
 */
export async function reportCancelFailure(subscriptionId: string, err: unknown): Promise<void> {
  const reason = `${errorName(err)}, subscription ${subscriptionId}`
  logError('clerk.org_deleted.cancel_failed', 'failed', { error: reason })
  await reportOpsError({ event: 'clerk.org_deleted.cancel_failed', reason })
}

/** What the Clerk webhook route hands the sync. */
export const ORG_DELETION_BILLING: ClerkSyncDeps = {
  cancelSubscription: cancelSubscriptionNow,
  reportCancelFailure,
}
