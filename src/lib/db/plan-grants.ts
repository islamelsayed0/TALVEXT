import type { SupabaseClient } from '@supabase/supabase-js'

import type { Database, GrantablePlan, OrgPlanGrant, Organization } from './types'

/**
 * Typed data layer for plan grants (migration 033, docs/DECISIONS.md
 * 2026-12-27): a plan given to one organization with the price waived,
 * approved by the operator by hand.
 *
 * Two kinds of caller, and nothing else:
 *
 *   - The entitlement resolver and the two scheduled jobs READ the open
 *     grant, on the service role, because a plan binds every session and a
 *     scheduled run has no session at all (see the permitted caller list in
 *     admin.ts).
 *   - scripts/grant-plan.ts WRITES, on the service role, from the operator's
 *     own terminal. No route, action, page or component writes a grant, and
 *     no user session could: the table holds no write grant and no write
 *     policy for one.
 *
 * The client is a parameter, the stripe-sync.ts construction, so the
 * isolation suite drives every function here against the local stack.
 *
 * No 'server-only' import, the portal-config.ts exception: the operator
 * script runs under plain node and has to import this module. Nothing here
 * reads an environment variable or builds a client, so there is no key for a
 * browser bundle to pick up.
 *
 * What the database decides, not this module (the migration 033 guard): a
 * grant is born open, its one change is its revocation, it is never deleted,
 * and every grant and revocation writes its own audit row. A caller here
 * cannot skip any of that.
 */

type Db = SupabaseClient<Database>

export type OrgForGrant = Pick<
  Organization,
  'id' | 'name' | 'clerk_org_id' | 'status_page_slug'
>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type OrgRefKind = 'id' | 'clerk_org_id' | 'status_page_slug'

/**
 * Which column an organization reference names FIRST. An organization has
 * three handles an operator might hold: the internal uuid, the Clerk
 * organization id (always starts `org_`), and the status page slug it chose
 * for itself.
 *
 * A slug is lowercase letters, digits and dashes (migration 011), so it can
 * never start `org_`. It CAN be spelled exactly like a uuid, which is why a
 * uuid shaped reference is looked up twice by findOrganization below, and
 * why this answer alone does not settle what such a reference names.
 */
export function orgRefKind(ref: string): OrgRefKind {
  if (UUID.test(ref)) return 'id'
  if (ref.startsWith('org_')) return 'clerk_org_id'
  return 'status_page_slug'
}

/**
 * What a reference turned out to name.
 *
 *   one        exactly one organization, and by which handle. The handle
 *              matters: the id and the Clerk id never change, while a slug
 *              is the organization's own choice and can be changed or
 *              released at any time, after which another organization can
 *              take it (docs/DECISIONS.md 2026-12-28).
 *   none       nothing by that reference.
 *   ambiguous  a uuid shaped reference that is one organization's id and a
 *              DIFFERENT organization's slug. Nothing picks between them.
 */
export type OrgMatch =
  | { kind: 'one'; org: OrgForGrant; matchedBy: OrgRefKind }
  | { kind: 'none' }
  | { kind: 'ambiguous'; byId: OrgForGrant; bySlug: OrgForGrant }

async function findOrganizationBy(
  db: Db,
  column: OrgRefKind,
  ref: string,
): Promise<OrgForGrant | null> {
  const { data, error } = await db
    .from('organizations')
    .select('id, name, clerk_org_id, status_page_slug')
    .eq(column, ref)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

/**
 * The organization a reference names. Each of the three columns is unique,
 * so one column never matches more than one row. A uuid shaped reference is
 * the only kind that can match in two columns, so it is looked up in both
 * and the answer says so when they disagree.
 */
export async function findOrganization(db: Db, ref: string): Promise<OrgMatch> {
  const kind = orgRefKind(ref)
  if (kind !== 'id') {
    const org = await findOrganizationBy(db, kind, ref)
    return org ? { kind: 'one', org, matchedBy: kind } : { kind: 'none' }
  }
  // Slugs are stored lowercase, so a slug spelled like this uuid is this
  // uuid in lowercase.
  const [byId, bySlug] = await Promise.all([
    findOrganizationBy(db, 'id', ref),
    findOrganizationBy(db, 'status_page_slug', ref.toLowerCase()),
  ])
  if (byId && bySlug && byId.id !== bySlug.id) return { kind: 'ambiguous', byId, bySlug }
  if (byId) return { kind: 'one', org: byId, matchedBy: 'id' }
  if (bySlug) return { kind: 'one', org: bySlug, matchedBy: 'status_page_slug' }
  return { kind: 'none' }
}

/**
 * The organization's open grant, or null. "Open" is "not revoked", which is
 * what the unique index holds to one row. Whether an open grant still gives
 * anything depends on its end date and the clock, and that question belongs
 * to the resolver alone.
 */
export async function readOpenGrant(db: Db, orgId: string): Promise<OrgPlanGrant | null> {
  const { data, error } = await db
    .from('org_plan_grants')
    .select('*')
    .eq('org_id', orgId)
    .is('revoked_at', null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

/** Open grants for a set of organizations, keyed by org. An organization
 * with none is absent from the map. */
export async function readOpenGrantsByOrg(
  db: Db,
  orgIds: string[],
): Promise<Map<string, OrgPlanGrant>> {
  if (orgIds.length === 0) return new Map()
  const { data, error } = await db
    .from('org_plan_grants')
    .select('*')
    .in('org_id', orgIds)
    .is('revoked_at', null)
  if (error) throw new Error(error.message)
  return new Map((data ?? []).map((row) => [row.org_id, row]))
}

export type GrantWithOrg = OrgPlanGrant & { organization: OrgForGrant }

/** Grants newest first, each with its organization, for the operator's list.
 * One organization's whole history, or every open grant on the platform. */
export async function listGrants(
  db: Db,
  scope: { orgId: string } | { openOnly: true },
): Promise<GrantWithOrg[]> {
  let query = db
    .from('org_plan_grants')
    .select('*, organization:organizations!inner(id, name, clerk_org_id, status_page_slug)')
    .order('granted_at', { ascending: false })
  query = 'orgId' in scope ? query.eq('org_id', scope.orgId) : query.is('revoked_at', null)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}

export type NewGrant = {
  orgId: string
  plan: GrantablePlan
  reason: string
  grantedBy: string
  includeManagedAi: boolean
  /** ISO timestamp, or null for no end date. */
  endsAt: string | null
}

/** Writes a grant. The unique index refuses a second open grant for the same
 * organization, and that refusal arrives here as an ordinary error. */
export async function insertGrant(db: Db, grant: NewGrant): Promise<OrgPlanGrant> {
  const { data, error } = await db
    .from('org_plan_grants')
    .insert({
      org_id: grant.orgId,
      plan: grant.plan,
      reason: grant.reason,
      granted_by: grant.grantedBy,
      include_managed_ai: grant.includeManagedAi,
      ends_at: grant.endsAt,
    })
    .select()
    .single()
  if (error) throw new Error(error.message)
  return data
}

/**
 * Revokes one open grant. Matched on the grant's own id AND still open, so a
 * second revoke of the same grant changes no row and answers null instead of
 * raising. The database stamps the time.
 */
export async function revokeGrant(
  db: Db,
  grantId: string,
  revocation: { revokedBy: string; reason: string },
): Promise<OrgPlanGrant | null> {
  const { data, error } = await db
    .from('org_plan_grants')
    .update({
      revoked_at: new Date().toISOString(),
      revoked_by: revocation.revokedBy,
      revoke_reason: revocation.reason,
    })
    .eq('id', grantId)
    .is('revoked_at', null)
    .select()
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}
