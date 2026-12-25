import { localDay, summarizeCosts } from '@/app/dashboard/_costs/lib'
import {
  budgetMonthKey,
  credentialDaysLeft,
  decideBudgetAlert,
  decideCredentialAlert,
  findCostAnomaly,
  type CostDay,
  type CredentialThreshold,
} from '@/lib/azure/alerts'
import type { Cloud } from '@/lib/cloud/words'
import { errorName, logError } from '@/lib/log'
import {
  buildAnomalyAlert,
  buildBudgetAlert,
  buildCredentialExpiryAlert,
  type CostAlertMessage,
} from '@/lib/notifications/cost-alerts'

/**
 * The three cloud cost alerts (migration 027): the password is about to
 * expire, the month passed its budget, a day cost far more than a typical
 * one. Runs once per connection per day, right after the pull, because that
 * is the one moment the numbers are new. Every decision is a pure function
 * in src/lib/azure/alerts.ts; this reads, sends and stamps, through three
 * functions the sweep hands in so the order of those steps can be tested
 * without a database or a network.
 *
 * A ledger is stamped only when something was actually attempted on a
 * channel. An org with nowhere to send hears about a budget it is still
 * over on the day it configures an address, instead of never.
 *
 * The expiry warning is judged even when the pull failed: an expired
 * password is the likeliest reason it failed. Budget and unusual day are
 * judged only after a successful pull, because without one the stored
 * numbers are the same ones judged yesterday. The month to date comes from
 * summarizeCosts, the function the screen's headline uses, so the email and
 * the page it links to cannot disagree about the total.
 *
 * Never throws: it can never fail the sweep. Returns how many alerts went
 * out.
 *
 * AWS uses this same function (migration 030). An AWS account arrives as a
 * connection whose id is the account id and whose expiry and expiry ledger
 * are null, so the password step decides nothing and stamps nothing, and
 * the budget and unusual day steps run exactly as they do for Azure.
 * `ctx.cloud` only chooses the words of the message and the name the
 * failure is logged under. Left out, it is Azure.
 */

export type AzureAlertConnection = {
  subscription_id: string
  credential_expires_at: string | null
  credential_alerted_threshold: string | null
  monthly_budget: number | null
  budget_alerted_for_month: string | null
  anomaly_alerted_for_day: string | null
}

export type AzureAlertStamp = {
  credential_alerted_threshold?: string | null
  budget_alerted_for_month?: string | null
  anomaly_alerted_for_day?: string | null
}

/** A stored cost row as the database returns it. */
export type StoredCostRow = {
  day: string
  total_cost: number | string
  currency: string
  by_service: unknown
}

export type AzureAlertDeps = {
  /** This subscription's rows from the start of last month on, oldest first. */
  readCostRows: () => Promise<StoredCostRow[]>
  notify: (
    message: CostAlertMessage,
    gate: 'always' | 'emailOnOpen',
  ) => Promise<{ attempted: boolean }>
  stamp: (columns: AzureAlertStamp) => Promise<void>
}

export async function evaluateAzureAlerts(
  connection: AzureAlertConnection,
  ctx: { nowMs: number; pulled: boolean; timeZone: string; costsUrl: string; cloud?: Cloud },
  deps: AzureAlertDeps,
): Promise<number> {
  let sent = 0
  const stamp: AzureAlertStamp = {}
  const cloud = ctx.cloud ?? 'azure'

  try {
    const credential = decideCredentialAlert({
      expiresAt: connection.credential_expires_at,
      alertedThreshold: connection.credential_alerted_threshold as CredentialThreshold | null,
      nowMs: ctx.nowMs,
    })
    if (credential.notify && connection.credential_expires_at) {
      const { attempted } = await deps.notify(
        buildCredentialExpiryAlert({
          subscriptionId: connection.subscription_id,
          threshold: credential.notify,
          daysLeft: credentialDaysLeft(connection.credential_expires_at, ctx.nowMs),
          expiresAtIso: connection.credential_expires_at,
          costsUrl: ctx.costsUrl,
        }),
        'emailOnOpen',
      )
      if (attempted) {
        stamp.credential_alerted_threshold = credential.newAlertedThreshold
        sent++
      }
    } else if (
      credential.notify === null &&
      credential.newAlertedThreshold !== connection.credential_alerted_threshold
    ) {
      // Far off again: the ledger is cleared so next year warns afresh.
      stamp.credential_alerted_threshold = credential.newAlertedThreshold
    }

    if (ctx.pulled) {
      const rows: CostDay[] = (await deps.readCostRows()).map((row) => ({
        day: row.day,
        total_cost: Number(row.total_cost),
        currency: row.currency,
        by_service: numericEntries(row.by_service),
      }))

      const summary = summarizeCosts({ rows, nowMs: ctx.nowMs, timeZone: ctx.timeZone })
      const budget =
        connection.monthly_budget === null ? null : Number(connection.monthly_budget)
      const decision = decideBudgetAlert({
        // Null until Azure has reported a day of this month: an unknown
        // total is not a total of zero.
        monthToDate:
          summary.latestDay !== null && summary.currency !== null ? summary.monthToDate : null,
        budget,
        alertedForMonth: connection.budget_alerted_for_month,
        monthKey: budgetMonthKey(localDay(ctx.nowMs, ctx.timeZone)),
      })
      if (decision.notify && budget !== null && summary.currency !== null) {
        const { attempted } = await deps.notify(
          buildBudgetAlert({
            subscriptionId: connection.subscription_id,
            month: summary.month,
            monthToDate: summary.monthToDate,
            budget,
            currency: summary.currency,
            costsUrl: ctx.costsUrl,
            cloud,
          }),
          'always',
        )
        if (attempted) {
          stamp.budget_alerted_for_month = decision.newAlertedForMonth
          sent++
        }
      }

      const anomaly = findCostAnomaly({
        rows,
        today: new Date(ctx.nowMs).toISOString().slice(0, 10),
        after: connection.anomaly_alerted_for_day,
      })
      if (anomaly) {
        const { attempted } = await deps.notify(
          buildAnomalyAlert({
            subscriptionId: connection.subscription_id,
            anomaly,
            costsUrl: ctx.costsUrl,
            cloud,
          }),
          'emailOnOpen',
        )
        if (attempted) {
          stamp.anomaly_alerted_for_day = anomaly.day
          sent++
        }
      }
    }
  } catch (err) {
    logError(cloud === 'aws' ? 'cron.aws.alerts_failed' : 'cron.azure.alerts_failed', 'failed', {
      error: errorName(err),
    })
  }

  // Stamped even after a failure above: whatever was sent before it must not
  // be sent again tomorrow.
  if (Object.keys(stamp).length > 0) {
    try {
      await deps.stamp(stamp)
    } catch (err) {
      logError(cloud === 'aws' ? 'cron.aws.stamp_failed' : 'cron.azure.stamp_failed', 'failed', {
        error: errorName(err),
      })
    }
  }
  return sent
}

/** The by_service jsonb as plain numbers; anything else in it is dropped. */
function numericEntries(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Record<string, number> = {}
  for (const [name, cost] of Object.entries(value)) {
    const n = Number(cost)
    if (Number.isFinite(n)) out[name] = n
  }
  return out
}
