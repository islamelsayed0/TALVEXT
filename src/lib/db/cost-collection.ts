import 'server-only'

import type { AzureRecommendation } from '@/lib/azure/advisor'
import type { NotifyChannelSettings } from '@/lib/notifications/dispatch'

import type { createAdminClient } from './admin'
import { readOpenGrantsByOrg } from './plan-grants'
import type { OrgBilling, OrgPlanGrant, Tables, TablesInsert } from './types'
import { DEFAULT_TIMEZONE } from './usage'

/**
 * Every read and write the daily cloud cost collection makes
 * (src/app/api/cron/collect-costs/route.ts, project rule 7).
 *
 * Runs on the service role for the reason the sweep does: a scheduled job
 * carries no user session, so there is no token to scope by, and it must
 * work across every organization in one pass. RLS is therefore NOT in the
 * room for anything in this file. Each function that touches tenant rows is
 * scoped explicitly, by the connection's own row id or by org_id together
 * with the subscription or account, and that filter IS the tenant boundary
 * here. A function that takes an org id never accepts one from a request:
 * the route only ever passes the org_id of the connection row it is working
 * on.
 *
 * The one other caller is the pull made the moment a connection is saved
 * (collect-costs/first-pull.ts). It writes the same service role only
 * columns the job does, so it has to come through here. Its org id is the
 * one the save resolved from the signed in session, never a form field, and
 * it finds its row by that org together with the subscription or account.
 *
 * The client is a parameter, the stripe-sync.ts construction, so a caller
 * passes createAdminClient() and nothing in this module can be reached from
 * a session by accident.
 *
 * Failures throw with the database's message and nothing else. No function
 * here logs: the caller decides which failures are one organization's
 * problem and which are the platform's.
 */

type Db = ReturnType<typeof createAdminClient>

// ---------------------------------------------------------------------------
// What is connected, and who is entitled.

/** The columns the pull, the savings tips and the alerts need. Never the
 * ciphertext: only lib/azure/credential-vault.ts reads that, at the moment
 * of the sign in. */
const AZURE_COLLECTION_COLUMNS =
  'id, org_id, subscription_id, tenant_id, client_id, auth_kind, last_pull_at, credential_expires_at, credential_alerted_threshold, monthly_budget, budget_alerted_for_month, anomaly_alerted_for_day'

export type AzureConnectionForCollection = Pick<
  Tables<'azure_connections'>,
  | 'id'
  | 'org_id'
  | 'subscription_id'
  | 'tenant_id'
  | 'client_id'
  | 'auth_kind'
  | 'last_pull_at'
  | 'credential_expires_at'
  | 'credential_alerted_threshold'
  | 'monthly_budget'
  | 'budget_alerted_for_month'
  | 'anomaly_alerted_for_day'
>

/** Every Azure connection on the platform. The route decides which are due. */
export async function listAzureConnectionsForCollection(
  db: Db,
): Promise<AzureConnectionForCollection[]> {
  const { data, error } = await db.from('azure_connections').select(AZURE_COLLECTION_COLUMNS)
  if (error) throw new Error(error.message)
  return data ?? []
}

const AWS_COLLECTION_COLUMNS =
  'id, org_id, account_id, role_arn, last_pull_at, monthly_budget, budget_alerted_for_month, anomaly_alerted_for_day'

export type AwsConnectionForCollection = Pick<
  Tables<'aws_connections'>,
  | 'id'
  | 'org_id'
  | 'account_id'
  | 'role_arn'
  | 'last_pull_at'
  | 'monthly_budget'
  | 'budget_alerted_for_month'
  | 'anomaly_alerted_for_day'
>

/**
 * One organization's connection for one subscription, for the pull made the
 * moment it is saved (collect-costs/first-pull.ts), or null when there is no
 * such row. Both halves of the scope are in the query: the caller passes the
 * organization the session resolved, and a subscription another organization
 * connected is simply not found. last_success_at is here because it is the
 * whole rule for whether a first pull is still owed.
 */
export type AzureConnectionForFirstPull = Pick<
  Tables<'azure_connections'>,
  | 'id'
  | 'org_id'
  | 'subscription_id'
  | 'tenant_id'
  | 'client_id'
  | 'auth_kind'
  | 'last_success_at'
>

export async function readAzureConnectionForFirstPull(
  db: Db,
  scope: { orgId: string; subscriptionId: string },
): Promise<AzureConnectionForFirstPull | null> {
  const { data, error } = await db
    .from('azure_connections')
    .select('id, org_id, subscription_id, tenant_id, client_id, auth_kind, last_success_at')
    .eq('org_id', scope.orgId)
    .eq('subscription_id', scope.subscriptionId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

/** Every AWS connection on the platform. The route decides which are due. */
export async function listAwsConnectionsForCollection(
  db: Db,
): Promise<AwsConnectionForCollection[]> {
  const { data, error } = await db.from('aws_connections').select(AWS_COLLECTION_COLUMNS)
  if (error) throw new Error(error.message)
  return data ?? []
}

/** The AWS twin of readAzureConnectionForFirstPull, on the same rule. */
export type AwsConnectionForFirstPull = Pick<
  Tables<'aws_connections'>,
  'id' | 'org_id' | 'account_id' | 'role_arn' | 'last_success_at'
>

export async function readAwsConnectionForFirstPull(
  db: Db,
  scope: { orgId: string; accountId: string },
): Promise<AwsConnectionForFirstPull | null> {
  const { data, error } = await db
    .from('aws_connections')
    .select('id, org_id, account_id, role_arn, last_success_at')
    .eq('org_id', scope.orgId)
    .eq('account_id', scope.accountId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

/**
 * The billing rows for a set of organizations, keyed by org. An org with no
 * row is absent from the map, which resolveEntitlements reads as the free
 * plan. The plan is checked BEFORE any call to a cloud, so a lapsed plan
 * stops spending the customer's quota at once.
 */
export async function readBillingByOrg(db: Db, orgIds: string[]): Promise<Map<string, OrgBilling>> {
  if (orgIds.length === 0) return new Map()
  const { data, error } = await db.from('org_billing').select('*').in('org_id', orgIds)
  if (error) throw new Error(error.message)
  return new Map((data ?? []).map((row) => [row.org_id, row]))
}

/**
 * The open plan grants for a set of organizations, keyed by org (migration
 * 033). Read beside the billing rows and handed to resolveEntitlements with
 * them: a granted Business plan carries cloud costs exactly as a paid one
 * does, and an organization with a grant may have no billing row at all.
 */
export async function readPlanGrantsByOrg(
  db: Db,
  orgIds: string[],
): Promise<Map<string, OrgPlanGrant>> {
  return readOpenGrantsByOrg(db, orgIds)
}

/**
 * Where a cost alert would go and which timezone each org keeps, read once
 * for the whole run. Never throws: a failed read only silences this run's
 * alerts, nothing is stamped, and they go out with the next run. The
 * database's messages come back in `failures` for the route to log.
 */
export async function readAlertRouting(
  db: Db,
  orgIds: string[],
): Promise<{
  settingsByOrg: Map<string, NotifyChannelSettings>
  zoneByOrg: Map<string, string>
  failures: string[]
}> {
  const settingsByOrg = new Map<string, NotifyChannelSettings>()
  const zoneByOrg = new Map<string, string>()
  const failures: string[] = []
  if (orgIds.length === 0) return { settingsByOrg, zoneByOrg, failures }

  const [settingsRes, orgsRes] = await Promise.all([
    db
      .from('org_notification_settings')
      .select(
        'org_id, notification_email, discord_webhook, slack_webhook, email_on_open, email_on_resolve, alert_cooldown_minutes',
      )
      .in('org_id', orgIds),
    db.from('organizations').select('id, timezone').in('id', orgIds),
  ])
  if (settingsRes.error) {
    failures.push(settingsRes.error.message)
  } else {
    for (const row of settingsRes.data) {
      settingsByOrg.set(row.org_id, {
        notificationEmail: row.notification_email,
        discordWebhook: row.discord_webhook,
        slackWebhook: row.slack_webhook,
        emailOnOpen: row.email_on_open,
        emailOnResolve: row.email_on_resolve,
        alertCooldownMinutes: row.alert_cooldown_minutes,
      })
    }
  }
  if (orgsRes.error) {
    failures.push(orgsRes.error.message)
  } else {
    for (const org of orgsRes.data) zoneByOrg.set(org.id, org.timezone ?? DEFAULT_TIMEZONE)
  }
  return { settingsByOrg, zoneByOrg, failures }
}

// ---------------------------------------------------------------------------
// Azure writes and the one read the alerts make.

/** Store a pull's days. Idempotent on (org, subscription, day): Azure
 * restates recent days and the newest answer replaces the stored one. */
export async function upsertAzureDailyCosts(
  db: Db,
  rows: TablesInsert<'azure_daily_costs'>[],
): Promise<void> {
  const { error } = await db
    .from('azure_daily_costs')
    .upsert(rows, { onConflict: 'org_id,subscription_id,day' })
  if (error) throw new Error(error.message)
}

/** The ledgers on one Azure connection that only the job writes: the pull,
 * the savings tips check, and the three alert ledgers. No user session holds
 * a write grant on any of these columns (migrations 026 to 028). */
export type AzureConnectionLedger = Pick<
  Tables<'azure_connections'>,
  | 'last_pull_at'
  | 'last_pull_status'
  | 'last_success_at'
  | 'advisor_checked_at'
  | 'advisor_status'
  | 'credential_alerted_threshold'
  | 'budget_alerted_for_month'
  | 'anomaly_alerted_for_day'
>

export async function stampAzureConnection(
  db: Db,
  connectionId: string,
  columns: Partial<AzureConnectionLedger>,
): Promise<void> {
  const { error } = await db.from('azure_connections').update(columns).eq('id', connectionId)
  if (error) throw new Error(error.message)
}

/**
 * Make the stored savings tips for one subscription exactly the set Azure
 * listed at `seenAt`: upsert what it listed, then delete whatever it no
 * longer lists. Both statements carry the org and the subscription.
 */
export async function replaceAzureRecommendations(
  db: Db,
  scope: { orgId: string; subscriptionId: string },
  recommendations: AzureRecommendation[],
  seenAt: string,
): Promise<void> {
  if (recommendations.length > 0) {
    const { error } = await db.from('azure_recommendations').upsert(
      recommendations.map((tip) => ({
        org_id: scope.orgId,
        subscription_id: scope.subscriptionId,
        recommendation_id: tip.id,
        impact: tip.impact,
        problem: tip.problem,
        solution: tip.solution,
        resource_name: tip.resourceName,
        resource_type: tip.resourceType,
        savings_amount: tip.savingsAmount,
        annual_savings_amount: tip.annualSavingsAmount,
        savings_currency: tip.savingsCurrency,
        last_seen_at: seenAt,
      })),
      { onConflict: 'org_id,subscription_id,recommendation_id' },
    )
    if (error) throw new Error(error.message)
  }
  // Whatever Azure no longer lists was not seen this time.
  const { error: goneError } = await db
    .from('azure_recommendations')
    .delete()
    .eq('org_id', scope.orgId)
    .eq('subscription_id', scope.subscriptionId)
    .lt('last_seen_at', seenAt)
  if (goneError) throw new Error(goneError.message)
}

/** One subscription's stored days from `fromDay` on, oldest first: what the
 * budget and unusual day alerts judge. */
export async function readAzureCostRows(
  db: Db,
  scope: { orgId: string; subscriptionId: string },
  fromDay: string,
) {
  const { data, error } = await db
    .from('azure_daily_costs')
    .select('day, total_cost, currency, by_service')
    .eq('org_id', scope.orgId)
    .eq('subscription_id', scope.subscriptionId)
    .gte('day', fromDay)
    .order('day', { ascending: true })
  if (error) throw new Error(error.message)
  return data
}

// ---------------------------------------------------------------------------
// AWS writes and the one read the alerts make.

export async function upsertAwsDailyCosts(
  db: Db,
  rows: TablesInsert<'aws_daily_costs'>[],
): Promise<void> {
  const { error } = await db
    .from('aws_daily_costs')
    .upsert(rows, { onConflict: 'org_id,account_id,day' })
  if (error) throw new Error(error.message)
}

/** The ledgers on one AWS connection that only the job writes. An AWS row
 * has no password, so it has no expiry ledger to stamp (migration 030). */
export type AwsConnectionLedger = Pick<
  Tables<'aws_connections'>,
  | 'last_pull_at'
  | 'last_pull_status'
  | 'last_success_at'
  | 'budget_alerted_for_month'
  | 'anomaly_alerted_for_day'
>

export async function stampAwsConnection(
  db: Db,
  connectionId: string,
  columns: Partial<AwsConnectionLedger>,
): Promise<void> {
  const { error } = await db.from('aws_connections').update(columns).eq('id', connectionId)
  if (error) throw new Error(error.message)
}

export async function readAwsCostRows(
  db: Db,
  scope: { orgId: string; accountId: string },
  fromDay: string,
) {
  const { data, error } = await db
    .from('aws_daily_costs')
    .select('day, total_cost, currency, by_service')
    .eq('org_id', scope.orgId)
    .eq('account_id', scope.accountId)
    .gte('day', fromDay)
    .order('day', { ascending: true })
  if (error) throw new Error(error.message)
  return data
}

// ---------------------------------------------------------------------------
// The job's own heartbeat.

/**
 * Records that cost collection ran (migration 032): its own row in
 * platform_heartbeat, apart from the monitoring sweep's. Nothing the cost
 * job does or fails to do can move the sweep's row, and the reverse.
 *
 * The same fields the sweep stamps, with the same meaning. last_run_at moves
 * on every run. last_success_at moves only when no platform step failed, so
 * a job that keeps running with a broken step is visibly distinct from a
 * healthy one. A step here is the platform's own work, such as listing the
 * connections; one organization's refused credential is not a step failure,
 * it is that organization's stale numbers. run_count is not sent: the
 * trigger on the table increments it.
 *
 * Throws when the write fails AND when it matches no row. An update that
 * touches nothing returns no error, and a heartbeat that silently is not
 * written is the exact failure this table exists to prevent.
 */
export async function stampCostCollectionHeartbeat(
  db: Db,
  run: { ranAt: string; stepFailures: number; durationMs: number },
): Promise<void> {
  const { data, error } = await db
    .from('platform_heartbeat')
    .update({
      last_run_at: run.ranAt,
      ...(run.stepFailures === 0 ? { last_success_at: run.ranAt } : {}),
      step_failures: run.stepFailures,
      duration_ms: run.durationMs,
    })
    .eq('id', 'costs')
    .select('id')
  if (error) throw new Error(error.message)
  if (!data || data.length === 0) {
    throw new Error('platform_heartbeat has no costs row; migration 032 is not applied')
  }
}
