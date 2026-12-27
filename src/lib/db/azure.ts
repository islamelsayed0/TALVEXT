import { auth } from '@clerk/nextjs/server'

import {
  AzureApiError,
  acquireAzureToken,
  acquireAzureTokenWithAssertion,
} from '@/lib/azure/cost-client'
import type { FederationTrust } from '@/lib/azure/federation'
import {
  describeFederationTrust,
  mintFederationAssertion,
  WorkloadIdentityUnavailableError,
} from '@/lib/azure/workload-identity'
import type { AzureRecommendation } from '@/lib/azure/advisor'
import { encryptApiKey } from '@/lib/chat/encryption'
import { createOrgScopedClient } from './client'
import { OrgNotSyncedError } from './monitors'

/**
 * The data layer for Azure cost monitoring (BRD F23, migration 026): what the
 * cloud costs screens read and write. Everything here runs on the signed in
 * admin's own session, through RLS and the column grants, so the audit
 * triggers record who acted and a member's session is refused by the
 * database, not by this file.
 *
 * The secret, once: connectAzure receives it, proves it against Azure with a
 * single sign in, encrypts it, and stores the ciphertext. It is never
 * returned, never logged, and never put in an error. Nothing in this module
 * can read it back: encrypted_secret is not in the authenticated SELECT
 * grant, so the selects below name their columns and leave it out. The one
 * reader is the daily cost collection, through lib/azure/credential-vault.ts.
 */

export type AzureConnectionSummary = {
  id: string
  subscriptionId: string
  tenantId: string
  clientId: string
  credentialExpiresAt: string | null
  createdBy: string
  createdAt: string
  lastPullAt: string | null
  lastPullStatus: string | null
  lastSuccessAt: string | null
  monthlyBudget: number | null
  /** 'secret' or 'federated' (no stored secret). */
  authKind: string
  /** When Azure Advisor was last asked for savings tips; null is never. */
  advisorCheckedAt: string | null
  advisorStatus: string | null
}

export type AzureDailyCost = {
  subscription_id: string
  day: string
  total_cost: number
  currency: string
  by_service: Record<string, number>
}

/** A refusal the admin can act on. The message is safe to show as is. */
export class AzureConnectError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AzureConnectError'
  }
}

const CONNECTION_COLUMNS =
  'id, subscription_id, tenant_id, client_id, credential_expires_at, created_by, created_at, last_pull_at, last_pull_status, last_success_at, monthly_budget, advisor_checked_at, advisor_status, auth_kind'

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
 * Why Azure turned a sign in down, in the words of the connect form. Built
 * from the status alone, the cost-client.ts rule: nothing from Azure's reply
 * and nothing the admin pasted is ever put in a message. The form calls the
 * three values what Azure's own output calls them (appId, tenant, password),
 * so the message does too.
 */
function refusal(status: number): string {
  if (status === 400 || status === 401) {
    return 'Azure refused these values. Check the appId, the tenant and the password, and that the password has not expired. Nothing was saved.'
  }
  if (status === 429) {
    return 'Azure is limiting sign ins right now. Nothing was saved. Try again in a minute.'
  }
  return `Azure could not sign in (HTTP ${status}). Nothing was saved. Try again in a minute.`
}

/**
 * Why Azure turned down a sign in made without a password. The usual cause
 * is time: a federated credential can take Azure a few minutes to accept
 * after the commands run. Status alone, like refusal() above.
 */
function federatedRefusal(status: number): string {
  if (status === 400 || status === 401) {
    return 'Azure did not accept the sign in. If you just ran the commands, give Azure a few minutes and try again. Otherwise check the appId and the tenant, and that the commands were run for this organization. Nothing was saved.'
  }
  if (status === 429) {
    return 'Azure is limiting sign ins right now. Nothing was saved. Try again in a minute.'
  }
  return `Azure could not sign in (HTTP ${status}). Nothing was saved. Try again in a minute.`
}

/**
 * What a federated credential must say for the active organization, or null
 * where this deployment cannot issue an identity token (then only the
 * password way is offered).
 */
export async function getFederationTrust(): Promise<FederationTrust | null> {
  return describeFederationTrust(await activeOrgUuid())
}

/** The org's connected subscriptions, oldest first. Admin only, by RLS. */
export async function listAzureConnections(): Promise<AzureConnectionSummary[]> {
  const { client } = await createOrgScopedClient()
  const { data, error } = await client
    .from('azure_connections')
    .select(CONNECTION_COLUMNS)
    .order('created_at', { ascending: true })
  if (error) throw error
  return data.map((row) => ({
    id: row.id,
    subscriptionId: row.subscription_id,
    tenantId: row.tenant_id,
    clientId: row.client_id,
    credentialExpiresAt: row.credential_expires_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    lastPullAt: row.last_pull_at,
    lastPullStatus: row.last_pull_status,
    lastSuccessAt: row.last_success_at,
    monthlyBudget: row.monthly_budget === null ? null : Number(row.monthly_budget),
    authKind: row.auth_kind,
    advisorCheckedAt: row.advisor_checked_at,
    advisorStatus: row.advisor_status,
  }))
}

/**
 * Azure Advisor's current cost recommendations for one subscription, in no
 * promised order (the page ranks them). Admin only, by RLS. The stored set
 * is bounded per subscription by the pull, well under one API page.
 */
export async function listAzureRecommendations(
  subscriptionId: string,
): Promise<AzureRecommendation[]> {
  const { client } = await createOrgScopedClient()
  const { data, error } = await client
    .from('azure_recommendations')
    .select(
      'recommendation_id, impact, problem, solution, resource_name, resource_type, savings_amount, annual_savings_amount, savings_currency',
    )
    .eq('subscription_id', subscriptionId)
  if (error) throw error
  return data.map((row) => ({
    id: row.recommendation_id,
    impact: row.impact === 'High' || row.impact === 'Medium' ? row.impact : 'Low',
    problem: row.problem,
    solution: row.solution,
    resourceName: row.resource_name,
    resourceType: row.resource_type,
    savingsAmount: row.savings_amount === null ? null : Number(row.savings_amount),
    annualSavingsAmount:
      row.annual_savings_amount === null ? null : Number(row.annual_savings_amount),
    savingsCurrency: row.savings_currency,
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
/** A bound on the paging, so a wrong answer cannot loop. Far past any real
 * org: two months of days for more than three hundred subscriptions. */
const COST_MAX_PAGES = 20

/**
 * Daily rollups from `fromDay` ('YYYY-MM-DD') on, every subscription the org
 * has history for, oldest first. History outlives a disconnect on purpose,
 * so a subscription can appear here with no connection row.
 *
 * Read in pages. The API silently stops at 1000 rows, and with the rows in
 * day order it is the newest days that would be cut: a month to date that is
 * too low, with no error. An org with many subscriptions would hit that, so
 * the read keeps going until a page comes back short, and throws rather than
 * return a partial month if it somehow never does.
 */
export async function listAzureDailyCosts(fromDay: string): Promise<AzureDailyCost[]> {
  const { client } = await createOrgScopedClient()
  const rows: AzureDailyCost[] = []
  for (let page = 0; page < COST_MAX_PAGES; page++) {
    const { data, error } = await client
      .from('azure_daily_costs')
      .select('subscription_id, day, total_cost, currency, by_service')
      .gte('day', fromDay)
      // Both columns, so the order is total and no row can fall between pages.
      .order('day', { ascending: true })
      .order('subscription_id', { ascending: true })
      .range(page * COST_PAGE, (page + 1) * COST_PAGE - 1)
    if (error) throw error
    for (const row of data) {
      rows.push({
        subscription_id: row.subscription_id,
        day: row.day,
        total_cost: Number(row.total_cost),
        currency: row.currency,
        by_service: readServices(row.by_service),
      })
    }
    if (data.length < COST_PAGE) return rows
  }
  throw new Error('Azure daily costs: more rows than the page bound allows.')
}

/**
 * Connects a subscription, or replaces the secret of one already connected.
 *
 * The credential is tried first: one sign in against the admin's own tenant,
 * one attempt, no retry. A refused credential never reaches the database.
 * The sign in proves the tenant, the appId and the password; it cannot prove
 * the cost role, which Azure can take a few minutes to hand out after the
 * command runs. That is the first pull's job, and the screen says so if it
 * fails.
 *
 * The caller has already checked the plan. Input is already parsed
 * (parseConnectForm): lower case ids in Azure's format, a trimmed secret.
 *
 * Hands back the organization it saved under, read from the session, so the
 * caller can start the first pull for exactly that organization.
 */
export async function connectAzure(
  input:
    | {
        kind: 'secret'
        subscriptionId: string
        tenantId: string
        clientId: string
        clientSecret: string
        expiresAt: string | null
      }
    | { kind: 'federated'; subscriptionId: string; tenantId: string; clientId: string },
): Promise<{ orgId: string }> {
  // A federated sign in is made for THIS organization, so its org is
  // resolved before Azure is asked. The audience comes from the session's
  // own org row, never from the form, so pasting another company's tenant
  // and appId gets a token their Azure refuses (lib/azure/federation.ts).
  // The password way keeps its order: Azure first, the database after.
  const federatedOrg = input.kind === 'federated' ? await activeOrgUuid() : null

  try {
    if (federatedOrg !== null) {
      await acquireAzureTokenWithAssertion({
        tenantId: input.tenantId,
        clientId: input.clientId,
        assertion: await mintFederationAssertion(federatedOrg),
      })
    } else if (input.kind === 'secret') {
      await acquireAzureToken({
        tenantId: input.tenantId,
        clientId: input.clientId,
        clientSecret: input.clientSecret,
      })
    }
  } catch (err) {
    if (err instanceof WorkloadIdentityUnavailableError) {
      throw new AzureConnectError(
        'Connecting without a password is not available on this Talvext right now. Nothing was saved. Use the password way, or try again later.',
      )
    }
    if (err instanceof AzureApiError && input.kind === 'federated') {
      throw new AzureConnectError(federatedRefusal(err.status))
    }
    if (err instanceof AzureApiError) throw new AzureConnectError(refusal(err.status))
    // A timeout or a dropped connection. The error's own text is not shown:
    // it is not written for a person, and nothing of the request belongs in
    // a message.
    throw new AzureConnectError(
      'Azure did not answer. Nothing was saved. Try again in a minute.',
    )
  }

  const orgUuid = federatedOrg ?? (await activeOrgUuid())
  const { client } = await createOrgScopedClient()
  const { userId } = await auth()
  if (!userId) throw new Error('No signed in user on this session.')

  const encrypted = input.kind === 'secret' ? encryptApiKey(input.clientSecret) : null
  const expiresAt = input.kind === 'secret' ? input.expiresAt : null

  const { data: existing, error: exErr } = await client
    .from('azure_connections')
    .select('id, tenant_id, client_id, auth_kind, monthly_budget')
    .eq('org_id', orgUuid)
    .eq('subscription_id', input.subscriptionId)
    .maybeSingle()
  if (exErr) throw exErr

  // The same service principal with a new secret: replace the secret in
  // place. The update grant covers exactly these two columns, so the budget
  // and the pull history stay as they are.
  const samePrincipal =
    existing &&
    existing.tenant_id === input.tenantId &&
    existing.client_id === input.clientId &&
    existing.auth_kind === input.kind
  if (samePrincipal && input.kind === 'secret') {
    const { error } = await client
      .from('azure_connections')
      .update({ encrypted_secret: encrypted, credential_expires_at: expiresAt })
      .eq('id', existing.id)
    if (error) throw error
    return { orgId: orgUuid }
  }
  // The same federated connection again: it just signed in, and there is
  // nothing stored to replace.
  if (samePrincipal) return { orgId: orgUuid }

  // A different service principal for a subscription already connected, or
  // the same one changing how it signs in. The tenant, the appId and the
  // kind hold no update grant, so the row is replaced; the
  // budget is the admin's own setting and is carried across.
  //
  // Known limit: this is a delete and then an insert, two requests, not one
  // transaction, because the unique (org, subscription) rule means the new
  // row cannot exist beside the old one. If the insert failed after the
  // delete, the old credential and the budget would be gone and the admin
  // would connect again; the cost history is untouched either way. Making
  // it atomic needs a database function, which is a migration of its own.
  const carriedBudget = existing?.monthly_budget ?? null
  if (existing) {
    const { error } = await client.from('azure_connections').delete().eq('id', existing.id)
    if (error) throw error
  }

  const { data: created, error: insErr } = await client
    .from('azure_connections')
    .insert({
      org_id: orgUuid,
      subscription_id: input.subscriptionId,
      tenant_id: input.tenantId,
      client_id: input.clientId,
      auth_kind: input.kind,
      encrypted_secret: encrypted,
      credential_expires_at: expiresAt,
      created_by: userId,
    })
    // Named column on purpose: a bare select() asks for every column, and
    // the ciphertext is not readable on this session.
    .select('id')
    .single()
  if (insErr) throw insErr

  if (carriedBudget !== null) {
    const { error } = await client
      .from('azure_connections')
      .update({ monthly_budget: carriedBudget })
      .eq('id', created.id)
    if (error) throw error
  }
  return { orgId: orgUuid }
}

/** Sets or clears (null) one connection's monthly budget. */
export async function setAzureBudget(
  connectionId: string,
  monthlyBudget: number | null,
): Promise<void> {
  const { client } = await createOrgScopedClient()
  const { data, error } = await client
    .from('azure_connections')
    .update({ monthly_budget: monthlyBudget })
    .eq('id', connectionId)
    .select('id')
  if (error) throw error
  // RLS turns another org's id, or a member's session, into zero rows.
  if (data.length === 0) {
    throw new AzureConnectError('That connection is gone. Reload the page.')
  }
}

/**
 * Disconnects: deletes the credential row. The daily cost history carries no
 * foreign key to it and stays, on purpose. Deleting a row that is already
 * gone is not an error; the admin wanted it gone.
 */
export async function disconnectAzure(connectionId: string): Promise<void> {
  const { client } = await createOrgScopedClient()
  const { error } = await client.from('azure_connections').delete().eq('id', connectionId)
  if (error) throw error
}
