import 'server-only'

import type { createAdminClient } from './admin'
import type { SubscriptionCancellation, SubscriptionCancellationReason } from './types'

/**
 * Cancellations Talvext owes Stripe, and the record of organizations it has
 * deleted (migration 036, docs/DECISIONS.md 2026-12-28).
 *
 * The problem this closes. A subscription has to be canceled when its
 * organization is deleted, when it was paid for after that delete, and when
 * an organization ends up with two. Every one of those cancels is a call to
 * Stripe that can fail, and until now a failure was reported once and then
 * forgotten: the row that held the subscription id cascaded away with the
 * organization.
 *
 * So the order is always the same, and cancelRecorded is the one place that
 * keeps it: WRITE the cancellation down, then ask Stripe, then stamp the
 * answer. A cancel that fails stays in the table, outside any organization's
 * cascade, and retryOutstandingCancellations (called by the daily scheduled
 * job) asks again until Stripe confirms the subscription is canceled or
 * says it is already gone.
 *
 * "Stripe is not configured" is a FAILURE here, not a skip. A subscription
 * id exists, so somebody is being charged, and a deployment that has lost
 * its key cannot stop that. The row stays owed and the operator is told.
 *
 * Service role only, like both webhooks that call it: neither table has a
 * policy or a grant for any user session. The client is a parameter, the
 * stripe-sync.ts construction, so the isolation suite drives every function
 * here against the local stack. The Stripe half is injected (CancelDeps) so
 * this module stays database only; src/lib/billing/org-deletion.ts supplies
 * the real one.
 */

type Db = Pick<ReturnType<typeof createAdminClient>, 'from'>

/** How an attempt to cancel a subscription ended, short of throwing. */
export type SubscriptionCancelOutcome = 'canceled' | 'already_ended' | 'not_configured'

export type CancelDeps = {
  /**
   * Cancels a Stripe subscription now. Resolves 'already_ended' when Stripe
   * no longer has a subscription by that id that can be canceled, resolves
   * 'not_configured' when the deployment has no Stripe key, and throws when
   * Stripe refuses or cannot be reached.
   */
  cancelSubscription: (subscriptionId: string) => Promise<SubscriptionCancelOutcome>
  /** Told when a cancel did not happen, so a person can see it. Never throws. */
  reportCancelFailure: (
    subscriptionId: string,
    err: unknown,
    reason: SubscriptionCancellationReason,
  ) => Promise<void>
}

/** The deployment has no Stripe key while a subscription still needs
 * canceling. Its name is what reaches the table and the operator. */
export class StripeNotConfiguredError extends Error {
  constructor() {
    super('Stripe is not configured, so the subscription was not canceled.')
    this.name = 'StripeNotConfigured'
  }
}

/**
 * The class of a failure, never its text. A Stripe error's own `name` is
 * plain "Error"; its class is in `type` ("StripeConnectionError"), so that
 * is read first. Anything else gives its name. Safe to store and to report:
 * a class name quotes no request detail.
 */
export function failureClass(err: unknown): string {
  if (!(err instanceof Error)) return 'unknown'
  const type = (err as { type?: unknown }).type
  if (typeof type === 'string' && /^Stripe[A-Za-z]{1,60}$/.test(type)) return type
  return /^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(err.name) ? err.name : 'Error'
}

/** The stored reason as one of the three words the column allows. The check
 * constraint makes anything else unreachable; a row shaped by hand reads as
 * the oldest reason there is. */
function knownReason(value: string): SubscriptionCancellationReason {
  return value === 'orphan_checkout' || value === 'extra_subscription' ? value : 'org_deleted'
}

// ---------------------------------------------------------------------------
// The record of deleted organizations.

/** Writes down that this database held the organization and is deleting it.
 * Called BEFORE the delete; writing it twice is one row. */
export async function markOrganizationDeleted(db: Db, clerkOrgId: string): Promise<void> {
  const { error } = await db
    .from('deleted_organizations')
    .upsert({ clerk_org_id: clerkOrgId }, { onConflict: 'clerk_org_id', ignoreDuplicates: true })
  if (error) throw error
}

/** Whether this database held an organization by that Clerk id and deleted
 * it. False for an id it never knew, which is how a subscription from
 * another environment on the same Stripe account is left alone. */
export async function organizationWasDeleted(db: Db, clerkOrgId: string): Promise<boolean> {
  const { data, error } = await db
    .from('deleted_organizations')
    .select('clerk_org_id')
    .eq('clerk_org_id', clerkOrgId)
    .maybeSingle()
  if (error) throw error
  return data !== null
}

// ---------------------------------------------------------------------------
// The cancellations.

async function readCancellation(
  db: Db,
  subscriptionId: string,
): Promise<SubscriptionCancellation | null> {
  const { data, error } = await db
    .from('subscription_cancellations')
    .select('*')
    .eq('subscription_id', subscriptionId)
    .maybeSingle()
  if (error) throw error
  return data
}

/**
 * Writes the cancellation down if it is not already there, and answers with
 * the row and whether this call created it. The first reason recorded for a
 * subscription stands: a later event about the same subscription does not
 * rewrite why it was owed.
 */
export async function recordCancellation(
  db: Db,
  subscriptionId: string,
  reason: SubscriptionCancellationReason,
): Promise<{ row: SubscriptionCancellation; created: boolean }> {
  const { data, error } = await db
    .from('subscription_cancellations')
    .upsert(
      { subscription_id: subscriptionId, reason },
      { onConflict: 'subscription_id', ignoreDuplicates: true },
    )
    .select('*')
  if (error) throw error
  if (data.length > 0) return { row: data[0], created: true }

  const existing = await readCancellation(db, subscriptionId)
  if (!existing) throw new Error('a recorded cancellation could not be read back')
  return { row: existing, created: false }
}

/** How one attempt on a recorded cancellation ended. */
export type CancelAttempt = 'canceled' | 'already_ended' | 'failed'

/**
 * Asks Stripe once, for a cancellation that is already written down, and
 * stamps the answer. A failure is reported and stamped with its class; it
 * never throws for Stripe's sake, so the caller's own work (deleting the
 * organization, answering the webhook) goes on. A database error does throw:
 * the row is the only memory of the debt, so not being able to write it is
 * the caller's failure too.
 */
export async function attemptCancellation(
  db: Db,
  row: Pick<SubscriptionCancellation, 'subscription_id' | 'reason' | 'attempts'>,
  deps: CancelDeps,
): Promise<CancelAttempt> {
  const attemptedAt = new Date().toISOString()
  let outcome: SubscriptionCancelOutcome | null = null
  let failure: unknown = null
  try {
    outcome = await deps.cancelSubscription(row.subscription_id)
    if (outcome === 'not_configured') failure = new StripeNotConfiguredError()
  } catch (err) {
    failure = err
  }

  if (failure !== null || outcome === null) {
    // Reported first: it never throws, and a report must not depend on the
    // write that follows it.
    await deps.reportCancelFailure(row.subscription_id, failure, knownReason(row.reason))
    const { error } = await db
      .from('subscription_cancellations')
      .update({
        attempts: row.attempts + 1,
        last_attempt_at: attemptedAt,
        last_error: failureClass(failure),
      })
      .eq('subscription_id', row.subscription_id)
    if (error) throw error
    return 'failed'
  }

  const { error } = await db
    .from('subscription_cancellations')
    .update({
      attempts: row.attempts + 1,
      last_attempt_at: attemptedAt,
      last_error: null,
      done_at: attemptedAt,
    })
    .eq('subscription_id', row.subscription_id)
  if (error) throw error
  return outcome === 'already_ended' ? 'already_ended' : 'canceled'
}

/** What cancelRecorded did. 'already_recorded' means an earlier call owns
 * this cancellation: it is done, or the retry has it. */
export type RecordedCancel = CancelAttempt | 'already_recorded'

/**
 * The whole path: write the cancellation down, then ask Stripe, then stamp
 * the answer. Every cancel Talvext makes on its own initiative goes through
 * here, so none can be lost to a failed call.
 *
 * A subscription already written down is not asked about again here. If it
 * is done there is nothing to do, and if it is still owed the scheduled
 * retry has it; asking on every repeated event would report the same failure
 * once per delivery.
 */
export async function cancelRecorded(
  db: Db,
  subscriptionId: string,
  reason: SubscriptionCancellationReason,
  deps: CancelDeps,
): Promise<RecordedCancel> {
  const { row, created } = await recordCancellation(db, subscriptionId, reason)
  if (!created) return 'already_recorded'
  return attemptCancellation(db, row, deps)
}

/** Cancellations still owed, the one asked longest ago first. */
export async function listOutstandingCancellations(
  db: Db,
  limit: number,
): Promise<SubscriptionCancellation[]> {
  const { data, error } = await db
    .from('subscription_cancellations')
    .select('*')
    .is('done_at', null)
    .order('last_attempt_at', { ascending: true, nullsFirst: true })
    .limit(limit)
  if (error) throw error
  return data
}

export type RetrySummary = { owed: number; done: number; failed: number }

/**
 * Asks Stripe again about every cancellation still owed, up to `limit` a
 * run. Called by the daily scheduled job. One that fails again is reported
 * again, every run, until a person or Stripe settles it: a subscription
 * canceled by hand in the Stripe dashboard is found already gone on the next
 * run and stamped done.
 */
export async function retryOutstandingCancellations(
  db: Db,
  deps: CancelDeps,
  limit: number,
): Promise<RetrySummary> {
  const owed = await listOutstandingCancellations(db, limit)
  const summary: RetrySummary = { owed: owed.length, done: 0, failed: 0 }
  for (const row of owed) {
    const attempt = await attemptCancellation(db, row, deps)
    if (attempt === 'failed') summary.failed += 1
    else summary.done += 1
  }
  return summary
}

/** How long a finished cancellation and a deleted organization's id are
 * kept. Long enough to outlast any checkout opened before the delete (a
 * Stripe Checkout session lives a day at most) and every retry of the events
 * that follow, and short enough that an identifier is not kept forever. */
export const RECOVERY_RETENTION_DAYS = 30

/**
 * Removes what is no longer needed: cancellations finished more than thirty
 * days ago, and deleted organization ids older than that. A cancellation
 * still owed is never removed, however old.
 */
export async function pruneBillingRecovery(db: Db, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - RECOVERY_RETENTION_DAYS * 86_400_000).toISOString()
  const done = await db
    .from('subscription_cancellations')
    .delete()
    .not('done_at', 'is', null)
    .lt('done_at', cutoff)
  if (done.error) throw done.error
  const gone = await db.from('deleted_organizations').delete().lt('deleted_at', cutoff)
  if (gone.error) throw gone.error
}
