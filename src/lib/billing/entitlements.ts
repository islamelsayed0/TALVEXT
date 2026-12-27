import 'server-only'

import { createAdminClient } from '@/lib/db/admin'
import { readOpenGrant } from '@/lib/db/plan-grants'

/**
 * The one entitlements authority (BRD F13, frozen pricing in
 * docs/DECISIONS.md 2026-08-07).
 *
 * Every feature gate in the app calls resolveEntitlements (pure, for code
 * that already holds a row) or getEntitlements (looks the row up by Clerk
 * org id). Nothing else reads org_billing columns to make a decision: a
 * feature check scattered as a raw column read is a pricing bug waiting for
 * the next plan change.
 *
 * Absence is free tier BY DEFINITION. Most orgs never touch Stripe, so most
 * orgs have no org_billing row, and that is the normal case, never an error.
 * The webhook denormalizes the plan matrix below onto the row at write time;
 * the resolver trusts those columns for a live row and falls back to the
 * matrix for absence and for canceled subscriptions.
 *
 * The read runs on the service role deliberately. The org_billing RLS grant
 * is select for the org's own admins only, but entitlements must resolve for
 * EVERY session (a member creating a monitor is limited by the same plan an
 * admin is), so the resolver reads past RLS server side and returns plan
 * facts, never Stripe identifiers, to non billing surfaces. See the
 * permitted caller list in src/lib/db/admin.ts.
 *
 * What this module never does: call Stripe. Entitlement state lives in
 * Postgres, written by the webhook; if Stripe is down, entitlements still
 * resolve.
 *
 * A second source since migration 033 (docs/DECISIONS.md 2026-12-27): a plan
 * grant, a plan the operator gave one organization with the price waived.
 * It lives in its own table precisely so that nothing the webhook writes can
 * erase it. The resolver below is the ONLY place the two meet, and the rule
 * is one sentence: the effective plan is the better of the Stripe plan and
 * a grant that is in force. Every gate keeps asking this module and none of
 * them learns that a grant exists.
 */

export type BillingPlan = 'free' | 'basic' | 'pro' | 'business'
export type BillingStatus = 'active' | 'past_due' | 'canceled'
/** The plans a grant can give. Granting free would be granting nothing. */
export type PaidPlan = Exclude<BillingPlan, 'free'>

/** Free is the least and Business the most, on every line of the matrix
 * below. That is what lets "the better of two plans" be a comparison. */
const PLAN_RANK: Record<BillingPlan, number> = { free: 0, basic: 1, pro: 2, business: 3 }

/** Managed AI answers the add on buys per month (Basic only; Pro and
 * Business already include the same allowance in the plan). */
export const AI_ADDON_ANSWERS = 300

/**
 * The frozen pricing matrix, verbatim from docs/DECISIONS.md 2026-08-07.
 * monitorLimit null means unlimited. dailyDigest is the packaging decision
 * that the digest is a paid feature (Basic and up). Alerts are deliberately
 * absent from this matrix: incident alerts are ungated forever on every
 * tier, so there is nothing to resolve.
 */
export const PLAN_LIMITS: Record<
  BillingPlan,
  {
    orgLimit: number
    monitorLimit: number | null
    aiAnswersIncluded: number
    dailyDigest: boolean
    /** Azure cost monitoring (BRD F23). Business only: the feature stores a
     * customer cloud credential, and the packaging ruling is that only the
     * top tier ever holds one. Custom plans are sold as Business
     * subscriptions today (the pricing page's contact us lane), so this
     * boolean covers them too. */
    cloudCosts: boolean
  }
> = {
  free: { orgLimit: 1, monitorLimit: 2, aiAnswersIncluded: 0, dailyDigest: false, cloudCosts: false },
  basic: { orgLimit: 1, monitorLimit: 15, aiAnswersIncluded: 0, dailyDigest: true, cloudCosts: false },
  pro: { orgLimit: 1, monitorLimit: null, aiAnswersIncluded: 300, dailyDigest: true, cloudCosts: false },
  business: { orgLimit: 10, monitorLimit: null, aiAnswersIncluded: 300, dailyDigest: true, cloudCosts: true },
}

/**
 * The org_billing columns the resolver reads. Structural rather than the
 * generated Row type so tests build inputs without every bookkeeping column;
 * the real Row satisfies this shape.
 */
export type OrgBillingRow = {
  plan: string
  status: string
  ai_answers_included: number
  ai_addon: boolean
  org_limit: number
  monitor_limit: number | null
  current_period_end: string | null
  cancel_at_period_end: boolean
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  clickwrap_accepted_at: string | null
  clickwrap_terms_version: string | null
}

/**
 * The org_plan_grants columns the resolver reads (migration 033). Structural
 * for the same reason OrgBillingRow is; the real Row satisfies this shape.
 */
export type PlanGrantRow = {
  plan: string
  include_managed_ai: boolean
  granted_at: string
  ends_at: string | null
  revoked_at: string | null
}

/** A grant that is in force right now: not revoked and not past its end. */
export type PlanWaiver = {
  plan: PaidPlan
  grantedAt: string
  /** null means no end date. */
  endsAt: string | null
  /** Whether the grant includes the plan's managed AI answers. Off unless
   * the operator said otherwise: those answers run on the platform's key. */
  managedAi: boolean
}

export type Entitlements = {
  /** The EFFECTIVE plan: the better of the Stripe plan and a grant in force.
   * What every gate and every limit below follows. */
  plan: BillingPlan
  /** What the Stripe subscription alone gives: free when there is none or
   * it was canceled. The billing actions that edit or cancel a subscription
   * read this, never `plan`, because a waived organization may have no
   * subscription to edit. */
  paidPlan: BillingPlan
  /** The grant in force, or null. Present even when the Stripe plan is the
   * better of the two, so the billing screen can say both things. */
  waiver: PlanWaiver | null
  /** The state of the Stripe subscription. A waiver does not change it. */
  status: BillingStatus
  orgLimit: number
  /** null means unlimited. */
  monitorLimit: number | null
  /** Total managed AI answers per month, add on already folded in. Zero
   * means the managed path is closed. BYOK chat never consults this. */
  aiAnswersIncluded: number
  aiAddon: boolean
  dailyDigest: boolean
  /** Azure cost monitoring (BRD F23), Business only. */
  cloudCosts: boolean
  currentPeriodEnd: string | null
  /** The subscription is scheduled to end at currentPeriodEnd: access
   * continues until then, nothing more is charged, the screen says so. */
  cancelAtPeriodEnd: boolean
  /** Present once the org has ever checked out; what "Manage billing" needs. */
  stripeCustomerId: string | null
  /** Present while a subscription exists; what the add on toggle edits. */
  stripeSubscriptionId: string | null
  clickwrapAcceptedAt: string | null
  clickwrapTermsVersion: string | null
}

/** Free tier, the resolver's floor and fallback. */
export const FREE_ENTITLEMENTS: Entitlements = {
  plan: 'free',
  paidPlan: 'free',
  waiver: null,
  status: 'active',
  orgLimit: PLAN_LIMITS.free.orgLimit,
  monitorLimit: PLAN_LIMITS.free.monitorLimit,
  aiAnswersIncluded: PLAN_LIMITS.free.aiAnswersIncluded,
  aiAddon: false,
  dailyDigest: PLAN_LIMITS.free.dailyDigest,
  cloudCosts: PLAN_LIMITS.free.cloudCosts,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  clickwrapAcceptedAt: null,
  clickwrapTermsVersion: null,
}

function isBillingPlan(value: string): value is BillingPlan {
  return value === 'free' || value === 'basic' || value === 'pro' || value === 'business'
}

function isBillingStatus(value: string): value is BillingStatus {
  return value === 'active' || value === 'past_due' || value === 'canceled'
}

function isPaidPlan(value: string): value is PaidPlan {
  return value === 'basic' || value === 'pro' || value === 'business'
}

/**
 * The Stripe half: billing row to entitlements, pure. The rules, in order:
 *
 *   - No row: free. The normal case for every org that never opened billing.
 *   - Unrecognizable plan or status: free. The check constraints make this
 *     unreachable from the database; the guard is for a row shaped by hand.
 *   - Canceled: free LIMITS, but the row's Stripe customer id and clickwrap
 *     record survive, so a returning subscriber reuses their customer and
 *     their acceptance history is never erased.
 *   - Active and past_due: the row's denormalized columns as written by the
 *     webhook. past_due keeps its entitlements on purpose: Stripe is still
 *     retrying the card, the billing screen shows the state honestly, and
 *     cutting service over a bank hiccup is the kind of silent failure the
 *     frozen pricing forbids. The webhook flips status to canceled when
 *     Stripe gives up, and that is when the limits drop.
 *
 * This is the Stripe half alone. resolveEntitlements below is what callers
 * use; it lays a grant over this.
 */
function resolvePaid(row: OrgBillingRow | null | undefined): Entitlements {
  if (!row) return FREE_ENTITLEMENTS
  if (!isBillingPlan(row.plan) || !isBillingStatus(row.status)) {
    return FREE_ENTITLEMENTS
  }

  // A canceled subscription resolves to free limits, and so does any row
  // whose plan IS free: a row can exist before checkout completes (the
  // clickwrap stamp creates one), and free means the matrix says free, never
  // whatever a partially written column happens to hold. Belt and braces
  // with migration 023, which defaults monitor_limit to 2 so the row itself
  // does not read as unlimited.
  if (row.status === 'canceled' || row.plan === 'free') {
    return {
      ...FREE_ENTITLEMENTS,
      status: row.status,
      stripeCustomerId: row.stripe_customer_id,
      stripeSubscriptionId: row.stripe_subscription_id,
      clickwrapAcceptedAt: row.clickwrap_accepted_at,
      clickwrapTermsVersion: row.clickwrap_terms_version,
    }
  }

  return {
    plan: row.plan,
    paidPlan: row.plan,
    waiver: null,
    status: row.status,
    orgLimit: row.org_limit,
    monitorLimit: row.monitor_limit,
    aiAnswersIncluded: row.ai_answers_included,
    aiAddon: row.ai_addon,
    dailyDigest: PLAN_LIMITS[row.plan].dailyDigest,
    cloudCosts: PLAN_LIMITS[row.plan].cloudCosts,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    clickwrapAcceptedAt: row.clickwrap_accepted_at,
    clickwrapTermsVersion: row.clickwrap_terms_version,
  }
}

/**
 * The grant as a waiver in force at `now`, or null. A grant gives nothing
 * when it was revoked, when its end has passed, or when the row is not one
 * this build can read (an unknown plan, an end date that is not a date). The
 * check constraints make the last case unreachable from the database; like
 * the guard in resolvePaid it is for a row shaped by hand, and it fails
 * toward giving nothing.
 */
export function activeWaiver(
  grant: PlanGrantRow | null | undefined,
  now: Date,
): PlanWaiver | null {
  if (!grant) return null
  if (grant.revoked_at !== null) return null
  if (!isPaidPlan(grant.plan)) return null
  if (grant.ends_at !== null) {
    const endsMs = Date.parse(grant.ends_at)
    if (!Number.isFinite(endsMs) || endsMs <= now.getTime()) return null
  }
  return {
    plan: grant.plan,
    grantedAt: grant.granted_at,
    endsAt: grant.ends_at,
    managedAi: grant.include_managed_ai,
  }
}

/**
 * Billing row and grant to entitlements, pure. The one entitlements
 * authority, and the one place a grant and a Stripe plan meet.
 *
 * With no grant in force this is the Stripe half, unchanged. With one, each
 * limit is the better of the two, taken line by line:
 *
 *   - The plan is the higher of the two. A grant below the plan an
 *     organization pays for never lowers it, and a grant above it raises it.
 *   - Organizations, monitors, the daily digest and cloud costs follow the
 *     plan matrix for the granted plan, or the Stripe row, whichever gives
 *     more.
 *   - Managed AI answers are NOT part of a grant unless the grant says so
 *     (include_managed_ai, off by default). They run on the platform's own
 *     provider key and cost the operator money per answer; the owner's
 *     ruling is that a waived organization's assistant runs on its own key
 *     and that usage stays its own. So a waived Pro resolves to zero managed
 *     answers, and the managed path stays closed. An allowance the
 *     organization pays Stripe for (a Basic add on, a paid Pro) is theirs
 *     regardless and survives here untouched.
 *
 * Everything that describes the Stripe subscription itself (status, the add
 * on, the period, the Stripe ids, the clickwrap record) passes through as
 * the row has it. A grant is not a subscription and does not pretend to be:
 * an organization whose subscription was canceled reads as canceled AND
 * keeps the granted plan, which is the case this exists for.
 *
 * `now` is a parameter so the end date can be tested without a clock.
 */
export function resolveEntitlements(
  row: OrgBillingRow | null | undefined,
  grant: PlanGrantRow | null = null,
  now: Date = new Date(),
): Entitlements {
  const paid = resolvePaid(row)
  const waiver = activeWaiver(grant, now)
  if (!waiver) return paid

  const granted = PLAN_LIMITS[waiver.plan]
  const grantedAiAnswers = waiver.managedAi ? granted.aiAnswersIncluded : 0
  return {
    ...paid,
    plan: PLAN_RANK[waiver.plan] > PLAN_RANK[paid.plan] ? waiver.plan : paid.plan,
    waiver,
    orgLimit: Math.max(paid.orgLimit, granted.orgLimit),
    monitorLimit:
      paid.monitorLimit === null || granted.monitorLimit === null
        ? null
        : Math.max(paid.monitorLimit, granted.monitorLimit),
    aiAnswersIncluded: Math.max(paid.aiAnswersIncluded, grantedAiAnswers),
    dailyDigest: paid.dailyDigest || granted.dailyDigest,
    cloudCosts: paid.cloudCosts || granted.cloudCosts,
  }
}

/**
 * Effective entitlements for an org by Clerk org id. Service role reads: the
 * org row, then its billing row and its open grant together. An org missing
 * from Postgres entirely (webhook lag on a brand new org) is free tier like
 * any other absence; gates degrade to the free experience rather than
 * erroring a signup.
 *
 * The client and the clock are parameters for the isolation suite (the
 * org-access.ts construction); every caller in the app passes neither.
 */
export async function getEntitlements(
  clerkOrgId: string,
  db: ReturnType<typeof createAdminClient> = createAdminClient(),
  now: Date = new Date(),
): Promise<Entitlements> {
  const { data: org, error: orgError } = await db
    .from('organizations')
    .select('id')
    .eq('clerk_org_id', clerkOrgId)
    .maybeSingle()
  if (orgError) throw orgError
  if (!org) return FREE_ENTITLEMENTS

  const [billingResult, grant] = await Promise.all([
    db.from('org_billing').select('*').eq('org_id', org.id).maybeSingle(),
    readOpenGrant(db, org.id),
  ])
  if (billingResult.error) throw billingResult.error

  return resolveEntitlements(billingResult.data, grant, now)
}
