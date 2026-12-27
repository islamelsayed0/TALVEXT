import 'server-only'

import type { WebhookEvent } from '@clerk/nextjs/webhooks'

import { createAdminClient } from './admin'
import type { OrgMemberRole } from './types'

/**
 * Applies a verified Clerk webhook event to the database.
 *
 * Runs on the service role client because a webhook carries no user session:
 * there is no token to scope by, which is exactly the narrow case admin.ts
 * exists for. Signature verification happens in the route handler BEFORE
 * anything here runs; this module trusts its input on that basis alone.
 *
 * Handlers are written to be idempotent (upserts, delete-if-exists) because
 * Clerk retries deliveries on non-2xx responses and duplicates are expected.
 */

/**
 * Clerk org roles arrive namespaced ('org:admin'). The app's role vocabulary
 * (owner/admin/technician/member, org_members.role check constraint) is
 * app level; owner and technician are assigned in app, never by Clerk.
 * Exported for tests.
 */
export function mapClerkRole(clerkRole: string): OrgMemberRole {
  switch (clerkRole) {
    case 'org:admin':
    case 'admin':
      return 'admin'
    default:
      return 'member'
  }
}

/** Result of handling one event; the route logs this, never the payload. */
export type SyncResult = { action: string; clerkOrgId?: string }

type Db = ReturnType<typeof createAdminClient>

/** How an attempt to cancel a subscription ended, short of throwing. */
export type SubscriptionCancelOutcome = 'canceled' | 'already_ended' | 'not_configured'

export type ClerkSyncDeps = {
  /**
   * Cancels a Stripe subscription now. Resolves 'not_configured' when the
   * deployment has no Stripe key, and throws when Stripe refuses or cannot
   * be reached. Injected so this module stays database only and the tests
   * exercise the handler without a Stripe network call; the route passes
   * the real one from src/lib/billing/org-deletion.ts.
   */
  cancelSubscription: (subscriptionId: string) => Promise<SubscriptionCancelOutcome>
  /** Told when the cancel threw, so a person can cancel by hand. Never throws. */
  reportCancelFailure: (subscriptionId: string, err: unknown) => Promise<void>
}

/**
 * Deletes an organization that Clerk has already deleted, and first cancels
 * the paid subscription it may still hold.
 *
 * The order matters. org_billing cascades with the organization row, so the
 * subscription id has to be read, and the subscription canceled, before the
 * delete: afterward nothing in the database remembers that Stripe is still
 * charging someone.
 *
 * A failed cancel is reported and the delete still happens. Clerk has
 * already deleted the organization, so refusing here would leave a tenant's
 * rows with no organization that could ever sign in to them, and Clerk would
 * retry into the same failure. The operator gets the subscription id to
 * finish the cancel by hand.
 *
 * Safe to receive twice: a repeat finds no organization row and stops, and a
 * repeat that lands between the cancel and the delete finds a subscription
 * Stripe has already ended, which is not a failure.
 *
 * Exported for tests, with the client as a parameter for the same reason
 * stripe-sync.ts takes one.
 */
export async function deleteOrganization(
  db: Pick<Db, 'from'>,
  clerkOrgId: string,
  deps: ClerkSyncDeps,
): Promise<SyncResult> {
  const { data: org, error: orgError } = await db
    .from('organizations')
    .select('id')
    .eq('clerk_org_id', clerkOrgId)
    .maybeSingle()
  if (orgError) throw orgError
  if (!org) return { action: 'org delete ignored, org unknown', clerkOrgId }

  const { data: billing, error: billingError } = await db
    .from('org_billing')
    .select('stripe_subscription_id')
    .eq('org_id', org.id)
    .maybeSingle()
  if (billingError) throw billingError

  let billingNote = ''
  const subscriptionId = billing?.stripe_subscription_id ?? null
  if (subscriptionId) {
    try {
      const outcome = await deps.cancelSubscription(subscriptionId)
      billingNote =
        outcome === 'not_configured'
          ? ', subscription left, stripe not configured'
          : ', subscription canceled'
    } catch (err) {
      await deps.reportCancelFailure(subscriptionId, err)
      billingNote = ', subscription cancel failed and reported'
    }
  }

  // Cascades to org_members, org_billing and every other org table via the FKs.
  const { error } = await db.from('organizations').delete().eq('id', org.id)
  if (error) throw error
  return { action: `org deleted${billingNote}`, clerkOrgId }
}

export async function applyClerkEvent(
  evt: WebhookEvent,
  deps: ClerkSyncDeps,
): Promise<SyncResult> {
  const db = createAdminClient()

  switch (evt.type) {
    case 'organization.created':
    case 'organization.updated': {
      const { error } = await db.from('organizations').upsert(
        { clerk_org_id: evt.data.id, name: evt.data.name },
        { onConflict: 'clerk_org_id' },
      )
      if (error) throw error
      return { action: 'org upserted', clerkOrgId: evt.data.id }
    }

    case 'organization.deleted': {
      if (!evt.data.id) return { action: 'org delete ignored, no id' }
      return deleteOrganization(db, evt.data.id, deps)
    }

    case 'organizationMembership.created':
    case 'organizationMembership.updated': {
      const clerkOrgId = evt.data.organization.id
      // The org row may not exist yet: Clerk does not guarantee event order
      // and organization.created can arrive after the first membership event.
      // Upserting the org here makes ordering irrelevant.
      const { data: org, error: orgError } = await db
        .from('organizations')
        .upsert(
          { clerk_org_id: clerkOrgId, name: evt.data.organization.name },
          { onConflict: 'clerk_org_id' },
        )
        .select('id')
        .single()
      if (orgError) throw orgError

      const { error } = await db.from('org_members').upsert(
        {
          org_id: org.id,
          clerk_user_id: evt.data.public_user_data.user_id,
          role: mapClerkRole(evt.data.role),
        },
        { onConflict: 'org_id,clerk_user_id' },
      )
      if (error) throw error
      return { action: 'membership upserted', clerkOrgId }
    }

    case 'organizationMembership.deleted': {
      const clerkOrgId = evt.data.organization.id
      const { data: org, error: orgError } = await db
        .from('organizations')
        .select('id')
        .eq('clerk_org_id', clerkOrgId)
        .maybeSingle()
      if (orgError) throw orgError
      if (!org) return { action: 'membership delete ignored, org unknown', clerkOrgId }

      const { error } = await db
        .from('org_members')
        .delete()
        .eq('org_id', org.id)
        .eq('clerk_user_id', evt.data.public_user_data.user_id)
      if (error) throw error
      return { action: 'membership deleted', clerkOrgId }
    }

    default:
      // Signed and valid, just not an event this sync cares about.
      return { action: `ignored ${evt.type}` }
  }
}
