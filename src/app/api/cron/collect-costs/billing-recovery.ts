import { SUBSCRIPTION_CANCEL } from '@/lib/billing/org-deletion'
import type { createAdminClient } from '@/lib/db/admin'
import {
  pruneBillingRecovery,
  retryOutstandingCancellations,
  type CancelDeps,
  type RetrySummary,
} from '@/lib/db/subscription-cancellations'
import { logError } from '@/lib/log'

/**
 * The daily second ask for every subscription Talvext still owes Stripe a
 * cancel for (migration 036, docs/DECISIONS.md 2026-12-28).
 *
 * A cancel is asked for once at the moment it is needed: when an
 * organization is deleted, or when a subscription turns up that has no
 * organization or is a second one. If that call fails, the cancellation
 * stays written down in subscription_cancellations, and this step asks
 * again, once a day, until Stripe confirms it or says the subscription is
 * already gone.
 *
 * Why it rides the cost collection job. It needs a scheduled run that
 * carries no user session, and this is the one Vercel Cron job the project
 * has. It runs AFTER the heartbeat is stamped, on purpose: a slow Stripe can
 * cost this step its time and nothing else. The cost job's own lesson, the
 * other way round.
 *
 * Bounded three ways. A few cancellations a run, oldest ask first, so the
 * rest come round on later days; fewer still when the pulls left little of
 * the function's time; and each call to Stripe is given a few seconds, after
 * which the attempt is recorded as failed and asked again tomorrow.
 * An attempt cut short is safe to repeat: a cancel that did reach Stripe is
 * found already ended the next time.
 *
 * Never throws. A failure to cancel is recorded and reported by the layer
 * itself; a failure to read or write the table is logged and reported here.
 */

type Db = ReturnType<typeof createAdminClient>

/** How many owed cancellations one run asks about. */
export const CANCEL_RETRY_LIMIT = 4
/** How long one ask is given before it is recorded as failed. */
export const CANCEL_ATTEMPT_TIMEOUT_MS = 4_000

/**
 * How many asks fit in the time the run has left. The cost pulls come first
 * and can use most of the function's sixty seconds; whatever does not fit
 * today is asked tomorrow, and a run with no room asks nothing rather than
 * be stopped by the platform halfway through an ask.
 */
export function cancelLimitFor(roomMs: number): number {
  const fits = Math.floor(roomMs / CANCEL_ATTEMPT_TIMEOUT_MS)
  return Math.max(0, Math.min(CANCEL_RETRY_LIMIT, fits))
}

class CancelTimedOut extends Error {
  constructor() {
    super('The cancel did not answer in time.')
    this.name = 'CancelTimedOut'
  }
}

/** The same deps, with the call to Stripe given a deadline. */
export function withDeadline(deps: CancelDeps, ms: number): CancelDeps {
  return {
    ...deps,
    cancelSubscription: (subscriptionId) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new CancelTimedOut()), ms)
        deps.cancelSubscription(subscriptionId).then(
          (outcome) => {
            clearTimeout(timer)
            resolve(outcome)
          },
          (err: unknown) => {
            clearTimeout(timer)
            reject(err)
          },
        )
      }),
  }
}

function dbMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  const message = (err as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : 'unknown'
}

export async function recoverBilling(
  db: Db,
  options: { deps?: CancelDeps; now?: Date; limit?: number; timeoutMs?: number } = {},
): Promise<RetrySummary | null> {
  const deps = withDeadline(
    options.deps ?? SUBSCRIPTION_CANCEL,
    options.timeoutMs ?? CANCEL_ATTEMPT_TIMEOUT_MS,
  )
  const limit = options.limit ?? CANCEL_RETRY_LIMIT
  let summary: RetrySummary | null = null
  try {
    // No room this run: nothing is read and nothing is asked.
    summary =
      limit > 0
        ? await retryOutstandingCancellations(db, deps, limit)
        : { owed: 0, done: 0, failed: 0 }
  } catch (err) {
    // The table could not be read or written. PostgREST's own message, which
    // names a column or a constraint and never a row.
    logError(
      'cron.costs.cancellations_failed',
      'failed',
      { error: dbMessage(err) },
      { report: true },
    )
  }
  try {
    await pruneBillingRecovery(db, options.now ?? new Date())
  } catch (err) {
    logError('cron.costs.cancellations_failed', 'failed', { error: dbMessage(err) })
  }
  return summary
}
