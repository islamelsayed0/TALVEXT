import 'server-only'

import type { WebhookEvent } from '@clerk/nextjs/webhooks'

import { logError } from '@/lib/log'

import { createAdminClient } from './admin'
import {
  cancelRecorded,
  failureClass,
  markOrganizationDeleted,
  type CancelDeps,
} from './subscription-cancellations'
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

export type { SubscriptionCancelOutcome } from './subscription-cancellations'

export type ClerkSyncDeps = CancelDeps & {
  /**
   * Expires a Stripe Checkout session that may still be open, so it cannot
   * be paid after its organization is gone. Throws when Stripe cannot be
   * reached; the handler logs that and carries on.
   */
  expireCheckoutSession: (sessionId: string) => Promise<void>
}

/**
 * Deletes an organization that Clerk has already deleted, and first settles
 * what it may still owe or be owed at Stripe.
 *
 * The order matters, because org_billing cascades with the organization row
 * and afterward nothing in the database would remember any of it:
 *
 *   1. The organization's Clerk id is written to deleted_organizations. A
 *      checkout opened before this moment can still be paid after it, and
 *      this is how the Stripe webhook knows the subscription that follows
 *      belongs to an organization that is gone (migration 036).
 *   2. An open Checkout session is expired, so that it cannot be paid. Best
 *      effort: step 1 is what catches one that is paid anyway.
 *   3. A subscription is canceled through cancelRecorded, which WRITES THE
 *      CANCELLATION DOWN, outside the cascade, before it asks Stripe.
 *   4. The organization row is deleted.
 *
 * A failed cancel is reported and the delete still happens. Clerk has
 * already deleted the organization, so refusing here would leave a tenant's
 * rows with no organization that could ever sign in to them, and Clerk would
 * retry into the same failure. What changed with migration 036 is that the
 * failure is no longer lost: the cancellation stays in
 * subscription_cancellations and the daily job asks Stripe again until it is
 * done. A deployment with no Stripe key counts as a failure too, because a
 * subscription id means somebody is being charged.
 *
 * Safe to receive twice: a repeat finds no organization row and stops, and a
 * repeat that lands between the cancel and the delete finds the cancellation
 * already written down and leaves it to its first attempt or to the retry.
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

  await markOrganizationDeleted(db, clerkOrgId)

  const { data: billing, error: billingError } = await db
    .from('org_billing')
    .select('stripe_subscription_id, checkout_session_id')
    .eq('org_id', org.id)
    .maybeSingle()
  if (billingError) throw billingError

  const sessionId = billing?.checkout_session_id ?? null
  if (sessionId) {
    try {
      await deps.expireCheckoutSession(sessionId)
    } catch (err) {
      logError('clerk.org_deleted.checkout_expire_failed', 'failed', {
        error: failureClass(err),
      })
    }
  }

  let billingNote = ''
  const subscriptionId = billing?.stripe_subscription_id ?? null
  if (subscriptionId) {
    const outcome = await cancelRecorded(db, subscriptionId, 'org_deleted', deps)
    billingNote =
      outcome === 'failed'
        ? ', subscription cancel failed, recorded for retry and reported'
        : outcome === 'already_recorded'
          ? ', subscription cancel already recorded'
          : ', subscription canceled'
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
