import { auth } from '@clerk/nextjs/server'

import { AwsApiError } from '@/lib/aws/errors'
import { assumeRoleWithWebIdentity } from '@/lib/aws/sts'
import type { FederationTrust } from '@/lib/azure/federation'
import {
  describeFederationTrust,
  mintFederationAssertion,
  WorkloadIdentityUnavailableError,
} from '@/lib/azure/workload-identity'
import { createOrgScopedClient } from './client'
import { OrgNotSyncedError } from './monitors'

/**
 * The data layer for AWS cost monitoring (migration 030): what the cloud
 * costs screens read and write for an AWS account. Everything here runs on
 * the signed in admin's own session, through RLS and the column grants, so
 * the audit triggers record who acted and a member's session is refused by
 * the database, not by this file.
 *
 * There is no secret anywhere in this module, because an AWS connection has
 * none. What is stored is the name of a role. connectAws proves the role
 * can be assumed by THIS organization before it stores anything, by trading
 * a platform identity token for credentials once; those credentials are
 * dropped on the spot and never leave the function.
 *
 * The identity token is the platform's (lib/azure/workload-identity.ts, the
 * same one the secretless Azure connection uses). It lives under the Azure
 * folder for history's sake and is not specific to Azure.
 */

export type AwsConnectionSummary = {
  id: string
  accountId: string
  roleArn: string
  createdBy: string
  createdAt: string
  lastPullAt: string | null
  lastPullStatus: string | null
  lastSuccessAt: string | null
  monthlyBudget: number | null
}

export type AwsDailyCost = {
  account_id: string
  day: string
  total_cost: number
  currency: string
  by_service: Record<string, number>
}

/** A refusal the admin can act on. The message is safe to show as is. */
export class AwsConnectError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AwsConnectError'
  }
}

const CONNECTION_COLUMNS =
  'id, account_id, role_arn, created_by, created_at, last_pull_at, last_pull_status, last_success_at, monthly_budget'

async function activeOrgUuid(): Promise<string> {
  const { client, orgId } = await createOrgScopedClient()
  const { data, error } = await client
    .from('organizations')
    .select('id')
    .eq('clerk_org_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new OrgNotSyncedError()
  return data.id
}

/**
 * Why AWS turned the role down, in the words of the connect form. Built from
 * the status alone: nothing from AWS's reply and nothing the admin pasted is
 * ever put in a message.
 */
function refusal(status: number): string {
  if (status === 400) {
    return 'AWS did not accept the sign in. If you just ran the commands, give AWS a minute and try again. Otherwise check that they were run in this account and for this organization. Nothing was saved.'
  }
  if (status === 403) {
    return 'AWS refused that role. Check that it is the role the last command printed, and that the commands were run for this organization. Nothing was saved.'
  }
  return `AWS could not sign in (HTTP ${status}). Nothing was saved. Try again in a minute.`
}

/**
 * What the AWS role must trust for the active organization, or null where
 * this deployment cannot issue an identity token. There is no other way to
 * connect AWS, so null means it cannot be connected here at all.
 */
export async function getAwsFederationTrust(): Promise<FederationTrust | null> {
  return describeFederationTrust(await activeOrgUuid())
}

/** The org's connected accounts, oldest first. Admin only, by RLS. */
export async function listAwsConnections(): Promise<AwsConnectionSummary[]> {
  const { client } = await createOrgScopedClient()
  const { data, error } = await client
    .from('aws_connections')
    .select(CONNECTION_COLUMNS)
    .order('created_at', { ascending: true })
  if (error) throw error
  return data.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    roleArn: row.role_arn,
    createdBy: row.created_by,
    createdAt: row.created_at,
    lastPullAt: row.last_pull_at,
    lastPullStatus: row.last_pull_status,
    lastSuccessAt: row.last_success_at,
    monthlyBudget: row.monthly_budget === null ? null : Number(row.monthly_budget),
  }))
}

/** by_service as stored is jsonb; keep only names that map to real numbers. */
function readServices(value: unknown): Record<string, number> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, number> = {}
  for (const [name, cost] of Object.entries(value)) {
    const n = Number(cost)
    if (Number.isFinite(n)) out[name] = n
  }
  return out
}

/** Rows asked for per request. The API caps a response at 1000 rows
 * (supabase/config.toml max_rows), so this must not be larger. */
const COST_PAGE = 1000
/** A bound on the paging, so a wrong answer cannot loop. */
const COST_MAX_PAGES = 20

/**
 * Daily rollups from `fromDay` ('YYYY-MM-DD') on, every account the org has
 * history for, oldest first. History outlives a disconnect on purpose, so an
 * account can appear here with no connection row.
 *
 * Read in pages, for the reason listAzureDailyCosts gives: the API silently
 * stops at 1000 rows and it is the newest days that would be cut, a month to
 * date that is too low with no error. The read keeps going until a page
 * comes back short, and throws rather than return a partial month.
 */
export async function listAwsDailyCosts(fromDay: string): Promise<AwsDailyCost[]> {
  const { client } = await createOrgScopedClient()
  const rows: AwsDailyCost[] = []
  for (let page = 0; page < COST_MAX_PAGES; page++) {
    const { data, error } = await client
      .from('aws_daily_costs')
      .select('account_id, day, total_cost, currency, by_service')
      .gte('day', fromDay)
      // Both columns, so the order is total and no row can fall between pages.
      .order('day', { ascending: true })
      .order('account_id', { ascending: true })
      .range(page * COST_PAGE, (page + 1) * COST_PAGE - 1)
    if (error) throw error
    for (const row of data) {
      rows.push({
        account_id: row.account_id,
        day: row.day,
        total_cost: Number(row.total_cost),
        currency: row.currency,
        by_service: readServices(row.by_service),
      })
    }
    if (data.length < COST_PAGE) return rows
  }
  throw new Error('AWS daily costs: more rows than the page bound allows.')
}

/**
 * Connects an account, or points one already connected at a different role.
 *
 * The role is tried first: one request to AWS, one attempt, no retry. The
 * token it is tried with is minted for the SESSION'S OWN organization, read
 * from its org row before anything else and never from the form. That is
 * the confused deputy defense: a role's name is not a secret, so an admin
 * can paste another company's, and what AWS then receives is a token whose
 * audience names the admin's own organization, which that company's role
 * does not trust. A refused role never reaches the database.
 *
 * Assuming the role proves the identity provider, the trust policy and the
 * audience. It cannot prove the role may read costs or that Cost Explorer
 * is turned on in the account; that is the first pull's job, and the screen
 * says so if it fails. No cost request is made here, because AWS charges
 * the customer for each one. The caller starts the first pull after the
 * save, and only for an account with no numbers yet. The organization the
 * row was saved under, read from the session, is handed back for that.
 *
 * The caller has already checked the plan. Input is already parsed
 * (parseAwsConnectForm).
 */
export async function connectAws(input: {
  accountId: string
  roleArn: string
}): Promise<{ orgId: string }> {
  const orgUuid = await activeOrgUuid()

  try {
    // The answer is credentials for the customer's account. They are not
    // kept: the call's success is the whole proof.
    await assumeRoleWithWebIdentity({
      roleArn: input.roleArn,
      webIdentityToken: await mintFederationAssertion(orgUuid),
    })
  } catch (err) {
    if (err instanceof WorkloadIdentityUnavailableError) {
      throw new AwsConnectError(
        'AWS cannot be connected on this Talvext right now. Nothing was saved. Try again later.',
      )
    }
    if (err instanceof AwsApiError) throw new AwsConnectError(refusal(err.status))
    // A timeout or a dropped connection. The error's own text is not shown:
    // it is not written for a person, and nothing of the request belongs in
    // a message.
    throw new AwsConnectError('AWS did not answer. Nothing was saved. Try again in a minute.')
  }

  const { client } = await createOrgScopedClient()
  const { userId } = await auth()
  if (!userId) throw new Error('No signed in user on this session.')

  const { data: existing, error: exErr } = await client
    .from('aws_connections')
    .select('id, role_arn')
    .eq('org_id', orgUuid)
    .eq('account_id', input.accountId)
    .maybeSingle()
  if (exErr) throw exErr

  // The same account and the same role again: it just signed in, and there
  // is nothing stored to replace.
  if (existing && existing.role_arn === input.roleArn) return { orgId: orgUuid }

  // The same account through a different role. One update, so the budget
  // and the pull history stay as they are; the table's own check keeps the
  // role inside the account the row is for.
  if (existing) {
    const { error } = await client
      .from('aws_connections')
      .update({ role_arn: input.roleArn })
      .eq('id', existing.id)
    if (error) throw error
    return { orgId: orgUuid }
  }

  const { error: insErr } = await client
    .from('aws_connections')
    .insert({
      org_id: orgUuid,
      account_id: input.accountId,
      role_arn: input.roleArn,
      created_by: userId,
    })
    .select('id')
    .single()
  if (insErr) throw insErr
  return { orgId: orgUuid }
}

/** Sets or clears (null) one connection's monthly budget. */
export async function setAwsBudget(
  connectionId: string,
  monthlyBudget: number | null,
): Promise<void> {
  const { client } = await createOrgScopedClient()
  const { data, error } = await client
    .from('aws_connections')
    .update({ monthly_budget: monthlyBudget })
    .eq('id', connectionId)
    .select('id')
  if (error) throw error
  // RLS turns another org's id, or a member's session, into zero rows.
  if (data.length === 0) {
    throw new AwsConnectError('That connection is gone. Reload the page.')
  }
}

/**
 * Disconnects: deletes the connection row. The daily cost history carries
 * no foreign key to it and stays, on purpose. Deleting a row that is
 * already gone is not an error; the admin wanted it gone.
 */
export async function disconnectAws(connectionId: string): Promise<void> {
  const { client } = await createOrgScopedClient()
  const { error } = await client.from('aws_connections').delete().eq('id', connectionId)
  if (error) throw error
}
