import { NextResponse } from 'next/server'

import { costsWindowStart } from '@/app/dashboard/_costs/lib'
import { listCostRecommendations } from '@/lib/azure/cost-client'
import { azurePullDue } from '@/lib/azure/costs'
import { resolveEntitlements } from '@/lib/billing/entitlements'
import { createAdminClient } from '@/lib/db/admin'
import {
  listAwsConnectionsForCollection,
  listAzureConnectionsForCollection,
  readAlertRouting,
  readAwsCostRows,
  readAzureCostRows,
  readBillingByOrg,
  readPlanGrantsByOrg,
  replaceAzureRecommendations,
  stampAwsConnection,
  stampAzureConnection,
  stampCostCollectionHeartbeat,
  upsertAwsDailyCosts,
  upsertAzureDailyCosts,
  type AwsConnectionForCollection,
  type AzureConnectionForCollection,
} from '@/lib/db/cost-collection'
import { DEFAULT_TIMEZONE } from '@/lib/db/usage'
import { errorName, logError, logInfo } from '@/lib/log'
import { isAuthorizedCronRequest } from '@/lib/monitoring/cron-auth'
import { notifyCostAlert, type NotifyChannelSettings } from '@/lib/notifications/dispatch'
import { clientIp, createSlidingWindow } from '@/lib/rate-limit'

import { AWS_PULL_NETWORK, pullAwsCosts } from './aws-pull'
import { syncAzureAdvice } from './azure-advice'
import { evaluateAzureAlerts } from './azure-alerts'
import { AZURE_PULL_NETWORK, pullAzureCosts } from './azure-pull'
import { cancelLimitFor, recoverBilling } from './billing-recovery'

/**
 * Cloud cost collection: the daily Azure and AWS cost pulls, the savings
 * tips and the cost alerts, as a scheduled job of their own
 * (docs/DECISIONS.md 2026-12-26).
 *
 * Why this is not part of the monitoring sweep any more. The pulls used to
 * ride /api/cron/check-monitors, ahead of the stamp that says the sweep is
 * alive, inside the same sixty seconds. A cloud that answered slowly could
 * hold the sweep until the platform stopped it, and the heartbeat was then
 * never written: monitoring had done its work and still read as dead. Here a
 * slow cloud can cost this job its own run and nothing else. The sweep makes
 * no call to Azure or AWS at all, and a test holds it to that.
 *
 * The schedule is Vercel Cron, once a day (vercel.json), which sends a GET
 * with `Authorization: Bearer <CRON_SECRET>`. POST runs the same job, for a
 * manual run or for an extra external schedule. Running it more often is
 * safe and costs the customer nothing: a connection is due once per UTC day,
 * measured from last_pull_at, which is stamped on every ATTEMPT. So a run
 * that finds nothing due makes two reads and no call to any cloud, and a
 * failing credential costs one call a day however often the job runs. That
 * matters most for AWS, which bills the customer about a cent a request.
 *
 * What one run does, for each connection that is due and whose plan
 * includes cloud costs (checked BEFORE any call to a cloud): the pull, one
 * attempt and no retry (./azure-pull.ts, ./aws-pull.ts); for Azure, the
 * savings tips with the token already in hand (./azure-advice.ts); then the
 * alerts (./azure-alerts.ts). Each of those steps never throws, and the loop
 * wraps them again anyway, so one organization's refusal cannot stop the
 * next organization's pull.
 *
 * Its own heartbeat (migration 032): the `costs` row of platform_heartbeat,
 * stamped at the end of every authorized run, whether or not any pull
 * succeeded and whether or not anything was due. A tenant's refused credential is that
 * tenant's staleness notice on the cloud costs page; it is never a failed
 * step here and never the operator's page.
 *
 * Auth and posture are the sweep's, exactly: the CRON_SECRET bearer token
 * checked before anything else (the same isAuthorizedCronRequest), 401 and
 * no database client without it, the route excluded from Clerk middleware
 * under /api/cron (src/proxy.ts), and the service role client, because a
 * scheduled run carries no user session. Every query the collection makes
 * with that client is in src/lib/db/cost-collection.ts and is scoped by the
 * connection's own row. No tenant data is logged, only counts and error
 * names.
 *
 * One step that is not about cloud costs rides the end of the run
 * (./billing-recovery.ts, migration 036): Stripe is asked again about every
 * subscription cancel that failed earlier. It is here because this is the
 * project's one scheduled job on Vercel Cron, and it runs after the
 * heartbeat is stamped so that it can never be why the heartbeat is missing.
 * Its queries are in src/lib/db/subscription-cancellations.ts.
 */

// Never static, never cached: every invocation must do the work.
export const dynamic = 'force-dynamic'
// The ceiling the sweep already deploys with, so it is known to be within
// the plan. The run budget below is what keeps the job inside it.
export const maxDuration = 60

/**
 * How long a run keeps STARTING pulls. Past it, the connections not yet
 * reached are left exactly as they were: not attempted, not stamped, still
 * due, and first in line for the next run because the list is worked oldest
 * attempt first. The gap to maxDuration is room for the pull already under
 * way to finish and for the heartbeat to be written.
 */
const RUN_BUDGET_MS = 35_000
/** Kept back from the cancel retries for their own database writes and the
 * response, so the platform never stops the function mid ask. */
const RECOVERY_RESERVE_MS = 6_000

type Db = ReturnType<typeof createAdminClient>

type Routing = {
  settingsByOrg: Map<string, NotifyChannelSettings>
  zoneByOrg: Map<string, string>
}

type AzureCounts = { due: number; pulled: number; failed: number; alerts: number; tips: number }
type AwsCounts = { due: number; pulled: number; failed: number; alerts: number }

/** One Azure subscription: the pull, the savings tips, the alerts. */
async function collectAzure(
  db: Db,
  connection: AzureConnectionForCollection,
  ctx: { nowMs: number; baseUrl: string },
  routing: Routing,
  counts: AzureCounts,
): Promise<void> {
  const attemptedAt = new Date().toISOString()
  const scope = { orgId: connection.org_id, subscriptionId: connection.subscription_id }

  const result = await pullAzureCosts(
    connection,
    { nowMs: ctx.nowMs, attemptedAt },
    {
      ...AZURE_PULL_NETWORK,
      upsert: (rows) => upsertAzureDailyCosts(db, rows),
      stamp: (columns) => stampAzureConnection(db, connection.id, columns),
    },
  )
  // Disconnected between the list and the pull: nothing to do, and nothing
  // to stamp on a row that no longer exists.
  if (result.outcome === 'gone') return
  const pulled = result.outcome === 'pulled'
  if (pulled) counts.pulled++
  else counts.failed++

  if (result.outcome === 'pulled') {
    // Savings tips, with the token already in hand. Extra by design: it
    // never throws, so a refusal here cannot turn a good cost pull into a
    // failed one.
    const accessToken = result.accessToken
    const advice = await syncAzureAdvice(attemptedAt, {
      fetchRecommendations: () =>
        listCostRecommendations({ subscriptionId: connection.subscription_id, accessToken }),
      replace: (recommendations, seenAt) =>
        replaceAzureRecommendations(db, scope, recommendations, seenAt),
      stamp: (status, at) =>
        stampAzureConnection(db, connection.id, { advisor_checked_at: at, advisor_status: status }),
    })
    counts.tips += advice.kept
  }

  // The alerts, after the pull and whatever it did. The expiry warning is
  // judged even when the pull failed: an expired password is the likeliest
  // reason it failed, and that is exactly when the admin needs to hear it.
  const settings = routing.settingsByOrg.get(connection.org_id)
  if (!settings) return
  const timeZone = routing.zoneByOrg.get(connection.org_id) ?? DEFAULT_TIMEZONE
  counts.alerts += await evaluateAzureAlerts(
    connection,
    { nowMs: ctx.nowMs, pulled, timeZone, costsUrl: `${ctx.baseUrl}/dashboard/costs` },
    {
      readCostRows: () => readAzureCostRows(db, scope, costsWindowStart(ctx.nowMs, timeZone)),
      notify: (message, gate) => notifyCostAlert(settings, message, gate),
      stamp: (columns) => stampAzureConnection(db, connection.id, columns),
    },
  )
}

/**
 * One AWS account: the pull, then the alerts. There is no stored credential
 * to read: pullAwsCosts mints an identity token for the organization that
 * owns the row, trades it for fifteen minute credentials, and makes the one
 * cost request. The alerts are the Azure ones, word for word apart from the
 * cloud's name: evaluateAzureAlerts is handed the account as a connection
 * with no password to expire.
 */
async function collectAws(
  db: Db,
  connection: AwsConnectionForCollection,
  ctx: { nowMs: number; baseUrl: string },
  routing: Routing,
  counts: AwsCounts,
): Promise<void> {
  const scope = { orgId: connection.org_id, accountId: connection.account_id }

  const pulled = await pullAwsCosts(
    connection,
    { nowMs: ctx.nowMs, attemptedAt: new Date().toISOString() },
    {
      ...AWS_PULL_NETWORK,
      upsert: (rows) => upsertAwsDailyCosts(db, rows),
      stamp: (columns) => stampAwsConnection(db, connection.id, columns),
    },
  )
  if (pulled) counts.pulled++
  else counts.failed++

  const settings = routing.settingsByOrg.get(connection.org_id)
  if (!settings) return
  const timeZone = routing.zoneByOrg.get(connection.org_id) ?? DEFAULT_TIMEZONE
  counts.alerts += await evaluateAzureAlerts(
    {
      subscription_id: connection.account_id,
      // No password, so nothing to expire and no expiry ledger.
      credential_expires_at: null,
      credential_alerted_threshold: null,
      monthly_budget: connection.monthly_budget,
      budget_alerted_for_month: connection.budget_alerted_for_month,
      anomaly_alerted_for_day: connection.anomaly_alerted_for_day,
    },
    {
      nowMs: ctx.nowMs,
      pulled,
      timeZone,
      costsUrl: `${ctx.baseUrl}/dashboard/costs`,
      cloud: 'aws',
    },
    {
      readCostRows: () => readAwsCostRows(db, scope, costsWindowStart(ctx.nowMs, timeZone)),
      notify: (message, gate) => notifyCostAlert(settings, message, gate),
      // Only the two ledgers an AWS row has. The expiry ledger is never in
      // the stamp for a connection with no expiry.
      stamp: (columns) =>
        stampAwsConnection(db, connection.id, {
          ...(columns.budget_alerted_for_month !== undefined
            ? { budget_alerted_for_month: columns.budget_alerted_for_month }
            : {}),
          ...(columns.anomaly_alerted_for_day !== undefined
            ? { anomaly_alerted_for_day: columns.anomaly_alerted_for_day }
            : {}),
        }),
    },
  )
}

/** When a connection was last attempted, as a number to sort by. Never
 * attempted sorts as the oldest of all. */
function attemptMs(lastPullAt: string | null): number {
  if (lastPullAt === null) return 0
  const ms = Date.parse(lastPullAt)
  return Number.isNaN(ms) ? 0 : ms
}

/** Oldest attempt first, and a connection never attempted before anything.
 * A run that had to stop early therefore starts the next one with exactly
 * the connections it did not reach. */
function attemptOrder(a: { lastPullAt: string | null }, b: { lastPullAt: string | null }): number {
  return attemptMs(a.lastPullAt) - attemptMs(b.lastPullAt)
}

/** The database's own message for a failed platform read or write. These
 * come from src/lib/db/cost-collection.ts, which throws PostgREST's message
 * and nothing from a row. */
function dbMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * The origin to build dashboard links from, taken from the request the
 * scheduler made, as the sweep does. The route is bearer token protected, so
 * the only caller able to influence this header already holds CRON_SECRET.
 */
function requestBaseUrl(request: Request): string {
  const url = new URL(request.url)
  const host = request.headers.get('host') ?? url.host
  const proto = host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https'
  return `${proto}://${host}`
}

/**
 * The sweep's two windows, for the same two problems. Unauthorized attempts
 * are limited per IP so the bearer check is not an unlimited guessing
 * oracle. Authorized runs are limited globally because a valid token is not
 * a licence to stack runs: each holds a service role client for up to a
 * minute. The real schedule calls once a day and never comes near either.
 */
const unauthorizedWindow = createSlidingWindow({ max: 10, windowMs: 60_000 })
const authorizedWindow = createSlidingWindow({ max: 6, windowMs: 60_000 })

async function runCollection(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    // Counted only on failure, and before any database work: a refused
    // caller must never be able to make this route open a client.
    const attempt = unauthorizedWindow.check(clientIp(request.headers))
    if (!attempt.allowed) {
      return NextResponse.json({ error: 'too many requests' }, { status: 429 })
    }
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  if (!authorizedWindow.check('costs').allowed) {
    return NextResponse.json({ error: 'too many requests' }, { status: 429 })
  }

  const db = createAdminClient()
  const startedMs = Date.now()
  const ctx = { nowMs: startedMs, baseUrl: requestBaseUrl(request) }

  const azure: AzureCounts = { due: 0, pulled: 0, failed: 0, alerts: 0, tips: 0 }
  const aws: AwsCounts = { due: 0, pulled: 0, failed: 0, alerts: 0 }
  // The platform's own failed steps, by name. One organization's refused
  // credential is never in here.
  const stepFailures: string[] = []
  let deferred = 0

  // Each cloud is listed on its own, so one list failing still lets the
  // other cloud's connections be collected.
  const [azureList, awsList] = await Promise.all([
    listAzureConnectionsForCollection(db).catch((err: unknown) => {
      logError('cron.azure.list_failed', 'failed', { error: dbMessage(err) })
      stepFailures.push('listing azure connections')
      return [] as AzureConnectionForCollection[]
    }),
    listAwsConnectionsForCollection(db).catch((err: unknown) => {
      logError('cron.aws.list_failed', 'failed', { error: dbMessage(err) })
      stepFailures.push('listing aws connections')
      return [] as AwsConnectionForCollection[]
    }),
  ])
  const azureDue = azureList.filter((row) => azurePullDue(row.last_pull_at, ctx.nowMs))
  const awsDue = awsList.filter((row) => azurePullDue(row.last_pull_at, ctx.nowMs))

  // The entitlement gate, BEFORE any call to a cloud: cloud cost monitoring
  // is a paid feature, and a lapsed plan stops spending the customer's quota
  // at once. The connection row itself stays, so upgrading again resumes
  // pulls without a reconnect. If the plans cannot be read, nothing is
  // pulled: guessing an entitlement would spend a customer's quota on it.
  const dueOrgIds = [...new Set([...azureDue, ...awsDue].map((row) => row.org_id))]
  let entitledOrg: (orgId: string) => boolean = () => false
  try {
    // The paid plan and a plan the operator granted are both read, and the
    // resolver returns the better of the two (migration 033).
    const [billingByOrg, grantsByOrg] = await Promise.all([
      readBillingByOrg(db, dueOrgIds),
      readPlanGrantsByOrg(db, dueOrgIds),
    ])
    const now = new Date(ctx.nowMs)
    entitledOrg = (orgId) =>
      resolveEntitlements(billingByOrg.get(orgId), grantsByOrg.get(orgId), now).cloudCosts
  } catch (err) {
    logError('cron.costs.entitlements_failed', 'failed', { error: dbMessage(err) })
    stepFailures.push('reading plans')
  }
  const azureEntitled = azureDue.filter((row) => entitledOrg(row.org_id))
  const awsEntitled = awsDue.filter((row) => entitledOrg(row.org_id))

  // Where an alert would go, read once for the run. A failed read only
  // silences this run's alerts: nothing is stamped, so they go out next run.
  const routing = await readAlertRouting(db, [
    ...new Set([...azureEntitled, ...awsEntitled].map((row) => row.org_id)),
  ])
  if (routing.failures.length > 0) {
    logError('cron.costs.routing_failed', 'failed', { reads: routing.failures.length })
  }

  // One list for both clouds, oldest attempt first, so that when the budget
  // runs out it is not always the same cloud that waits.
  const work = [
    ...azureEntitled.map((connection) => ({
      lastPullAt: connection.last_pull_at,
      counts: azure,
      run: () => collectAzure(db, connection, ctx, routing, azure),
    })),
    ...awsEntitled.map((connection) => ({
      lastPullAt: connection.last_pull_at,
      counts: aws,
      run: () => collectAws(db, connection, ctx, routing, aws),
    })),
  ].sort(attemptOrder)

  for (const [index, item] of work.entries()) {
    if (Date.now() - startedMs > RUN_BUDGET_MS) {
      // Left untouched on purpose: no attempt was made, so nothing is
      // stamped and they are still due.
      deferred = work.length - index
      break
    }
    item.counts.due++
    try {
      await item.run()
    } catch (err) {
      // The steps inside never throw, so this is not expected to run. It is
      // here so that if one ever does, it costs one connection and not the
      // rest of the list. Name only, never an identifier (the log.ts rule).
      item.counts.failed++
      logError('cron.costs.connection_failed', 'failed', { error: errorName(err) })
    }
  }

  if (stepFailures.length > 0) {
    // Reported to the operator channel: this is the platform failing, not
    // one organization's configuration.
    logError(
      'cron.costs.steps_failed',
      'failed',
      { steps: stepFailures.length, reasons: stepFailures.join('; ') },
      { report: true },
    )
  }

  // The heartbeat, after everything else and before the response. A run that
  // got this far ran, whatever any single pull did. Wrapped so it can never
  // fail the run: the pulls and their writes have already happened.
  try {
    await stampCostCollectionHeartbeat(db, {
      ranAt: new Date().toISOString(),
      stepFailures: stepFailures.length,
      durationMs: Date.now() - startedMs,
    })
  } catch (err) {
    logError(
      'cron.costs.heartbeat_stamp_failed',
      'failed',
      { error: dbMessage(err) },
      { report: true },
    )
  }

  // Subscription cancels still owed to Stripe, asked again (migration 036).
  // After the heartbeat on purpose, and it never throws. It is given only
  // the time the pulls left, less a reserve for its own writes.
  const roomMs = maxDuration * 1000 - RECOVERY_RESERVE_MS - (Date.now() - startedMs)
  const cancellations = await recoverBilling(db, { limit: cancelLimitFor(roomMs) })

  logInfo('cron.costs.complete', stepFailures.length > 0 ? 'failed' : 'ok', {
    azure_due: azure.due,
    azure_pulled: azure.pulled,
    azure_failed: azure.failed,
    azure_alerts: azure.alerts,
    azure_tips: azure.tips,
    aws_due: aws.due,
    aws_pulled: aws.pulled,
    aws_failed: aws.failed,
    aws_alerts: aws.alerts,
    deferred,
    ...(cancellations
      ? {
          cancels_owed: cancellations.owed,
          cancels_done: cancellations.done,
          cancels_failed: cancellations.failed,
        }
      : {}),
  })

  return NextResponse.json({
    azure,
    aws,
    deferred,
    failures: stepFailures.length,
    // Counts only, like everything above: how many owed cancels this run
    // asked about and how they ended. null when the table could not be read.
    cancellations,
  })
}

// Vercel Cron calls with GET. POST is the contract an external scheduler
// would use, as it is for the sweep. Both require the same bearer token and
// run the same job.
export async function GET(request: Request) {
  return runCollection(request)
}

export async function POST(request: Request) {
  return runCollection(request)
}
