'use server'

import { auth } from '@clerk/nextjs/server'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { TERMS_EFFECTIVE } from '@/app/(legal)/_content/terms'
import {
  AI_ADDON_PRICE_LOOKUP_KEY,
  aiAddonChange,
  CheckoutValidationError,
  lookupKeysForSelection,
  parseCheckoutSelection,
} from '@/lib/billing/checkout-rules'
import { getEntitlements } from '@/lib/billing/entitlements'
import { ensurePortalConfiguration } from '@/lib/billing/portal-config'
import { createStripeClient } from '@/lib/billing/stripe'
import { coveredByWaiver } from '@/lib/billing/waiver-view'
import { createAdminClient } from '@/lib/db/admin'
import {
  billingOrgUuid,
  claimCheckoutSession,
  readCheckoutSessionId,
  recordClickwrapAcceptance,
} from '@/lib/db/billing'
import { getActiveOrgViewer } from '@/lib/auth/org-viewer'
import { errorName, logError } from '@/lib/log'

/**
 * The two billing server actions (F13 PR 2): start a Stripe Checkout
 * session, and open the Stripe customer portal. No card field ever exists in
 * this app; both actions end in a redirect to a Stripe hosted page.
 *
 * THE CLICKWRAP GATE lives in startCheckoutAction and its order is the whole
 * point: validate the acceptance (refusing without it, whatever the browser
 * claimed), record it on the org's billing row with the terms version, and
 * only then create the checkout session. There is never a subscription whose
 * terms were not accepted first. See docs/DECISIONS.md 2026-08-07.
 *
 * Failures reach the screen through the query string (the settings actions
 * pattern); Stripe error text never does, because it can quote request
 * details. The generic copy is honest about what did not happen.
 *
 * Two rules added with migration 036 (docs/DECISIONS.md 2026-12-28), both
 * decided HERE and not on the page, because a page can be hours old by the
 * time its form is submitted:
 *
 *   - A waiver that gives the plan leaves nothing to buy. Checkout and
 *     adding the add on are refused; removing an add on already paid for is
 *     not.
 *   - An organization has one open checkout. The session is recorded on its
 *     billing row, a second admin is handed the same session, and a session
 *     that was paid a moment ago stops a second one being opened while the
 *     webhook is still on its way.
 */

const PAGE = '/dashboard/settings/billing'

/** Where Stripe sends the browser back. Built from the request's own host so
 * preview deployments return to themselves. */
async function returnBase(): Promise<string> {
  const h = await headers()
  const origin = h.get('origin')
  if (origin) return origin
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const proto = h.get('x-forwarded-proto') ?? 'https'
  return `${proto}://${host}`
}

const GENERIC_CHECKOUT_FAILURE =
  'Checkout could not be started and nothing was charged. Try again in a moment; if it keeps failing, tell us on the Get Help page.'

const WAIVED_NOTHING_TO_BUY =
  'The plan for this organization is waived, so there is nothing to pay for. Nothing was charged.'

const WAIVED_ADDON_NOT_ADDED =
  'The plan for this organization is waived, so the add on was not added and nothing was charged.'

type HeldSession =
  | { state: 'open'; url: string; choice: string | null }
  | { state: 'paid' }
  | { state: 'closed' }

/**
 * What became of the checkout session the billing row holds.
 *
 *   open    it can still be paid, and this is its address.
 *   paid    it was completed and its subscription is alive, so the webhook
 *           is about to land the plan. Nothing new may be opened.
 *   closed  it expired, or was completed for a subscription that has since
 *           ended, or Stripe no longer has it. The slot is free to reuse.
 *
 * The subscription is read with the session because "completed" alone would
 * lock an organization out for good if that subscription never came alive.
 */
async function readHeldSession(
  stripe: ReturnType<typeof createStripeClient>,
  sessionId: string,
): Promise<HeldSession> {
  let session
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['subscription'] })
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === 'resource_missing') return { state: 'closed' }
    throw err
  }
  if (session.status === 'open' && session.url) {
    return { state: 'open', url: session.url, choice: session.metadata?.choice ?? null }
  }
  if (session.status === 'complete') {
    const sub = session.subscription
    const ended =
      !sub ||
      typeof sub === 'string' ||
      sub.status === 'canceled' ||
      sub.status === 'incomplete_expired'
    return ended ? { state: 'closed' } : { state: 'paid' }
  }
  return { state: 'closed' }
}

export async function startCheckoutAction(formData: FormData): Promise<void> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)
  const { orgId: clerkOrgId } = await auth()
  if (!clerkOrgId) redirect('/select-org')

  let failure: string | null = null
  let checkoutUrl: string | null = null
  try {
    const selection = parseCheckoutSelection({
      plan: String(formData.get('plan') ?? ''),
      aiAddon: formData.get('ai_addon') === 'on',
      termsAccepted: formData.get('accept_terms') === 'on',
    })

    // paidPlan, not plan, here and in the two actions below: each of them
    // is about a Stripe subscription, and a waived organization (migration
    // 033) can be on a plan with no subscription behind it.
    const entitlements = await getEntitlements(clerkOrgId)
    if (entitlements.paidPlan !== 'free') {
      throw new CheckoutValidationError(
        'This organization already has a plan. Plan changes and cancellation live in Manage billing.',
      )
    }
    // The billing screen offers no plan while a waiver gives one. A form
    // that was already open when the waiver was granted still posts here.
    if (coveredByWaiver(entitlements)) {
      throw new CheckoutValidationError(WAIVED_NOTHING_TO_BUY)
    }

    const db = createAdminClient()
    const orgUuid = await billingOrgUuid(db, clerkOrgId)
    if (!orgUuid) {
      // The Clerk webhook has not landed this org yet; a retry moments later
      // succeeds. Refusing beats checking out an org we cannot entitle.
      throw new CheckoutValidationError(
        'Your organization is still being set up. Try again in a moment.',
      )
    }

    // The legal gate, recorded BEFORE any Stripe session exists.
    await recordClickwrapAcceptance(db, orgUuid, TERMS_EFFECTIVE)

    const stripe = createStripeClient()
    const keys = lookupKeysForSelection(selection)
    // What was chosen, as one word, stamped on the session so a later
    // attempt can tell whether the open session is for the same thing.
    const choice = keys.join('+')

    // One open checkout per organization. Whatever session the billing row
    // holds is looked at first.
    const heldId = await readCheckoutSessionId(db, orgUuid)
    const held = heldId ? await readHeldSession(stripe, heldId) : null
    if (held?.state === 'paid') {
      throw new CheckoutValidationError(
        'A checkout for this organization was paid a moment ago. The plan appears here as soon as Stripe confirms it.',
      )
    }
    if (held?.state === 'open' && held.choice === choice) {
      // Another admin, or this one in another tab, already started the same
      // checkout. Both finish the one session.
      checkoutUrl = held.url
    } else {
      if (held?.state === 'open' && heldId) {
        // Open, but for a different choice. It is closed first, so the old
        // tab cannot be paid beside the new one. If Stripe will not close it
        // (it was paid in this very moment), nothing new is opened.
        try {
          await stripe.checkout.sessions.expire(heldId)
        } catch {
          throw new CheckoutValidationError(
            'Another checkout for this organization is still open. Finish or close it, then try again.',
          )
        }
      }

      const { data: prices } = await stripe.prices.list({ lookup_keys: keys, limit: 10 })
      const priceByKey = new Map(prices.map((p) => [p.lookup_key, p.id]))
      const lineItems = keys.map((key) => {
        const priceId = priceByKey.get(key)
        if (!priceId) throw new Error(`price missing for lookup key ${key}`)
        return { price: priceId, quantity: 1 }
      })

      const base = await returnBase()
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        line_items: lineItems,
        // The org id rides on the session AND the subscription so the webhook
        // can attribute either event shape (stripe-sync.ts).
        client_reference_id: clerkOrgId,
        metadata: { clerk_org_id: clerkOrgId, choice },
        subscription_data: { metadata: { clerk_org_id: clerkOrgId } },
        // Reuse the org's customer if one exists (a canceled subscriber coming
        // back), so their invoice history stays in one place.
        ...(entitlements.stripeCustomerId
          ? { customer: entitlements.stripeCustomerId }
          : {}),
        success_url: `${base}${PAGE}?checkout=success`,
        cancel_url: `${base}${PAGE}?checkout=canceled`,
      })
      if (!session.url) throw new Error('checkout session has no url')

      // The claim. If another admin claimed the slot between the read above
      // and here, this session loses: it is expired, and its address is
      // never sent to a browser, so it can never be paid.
      const won = await claimCheckoutSession(db, orgUuid, heldId, session.id)
      if (!won) {
        try {
          await stripe.checkout.sessions.expire(session.id)
        } catch {
          // Nobody holds its address, and Stripe expires it within a day.
        }
        throw new CheckoutValidationError(
          'Another admin started checkout for this organization a moment ago. Try again to continue with it.',
        )
      }
      checkoutUrl = session.url
    }
  } catch (err) {
    if (err instanceof CheckoutValidationError) {
      failure = err.message
    } else {
      logError('billing.checkout.failed', 'failed', { error: errorName(err) })
      failure = GENERIC_CHECKOUT_FAILURE
    }
  }

  if (failure !== null) {
    redirect(`${PAGE}?${new URLSearchParams({ error: failure })}`)
  }
  redirect(checkoutUrl!)
}

export async function openPortalAction(): Promise<void> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)
  const { orgId: clerkOrgId } = await auth()
  if (!clerkOrgId) redirect('/select-org')

  let failure: string | null = null
  let portalUrl: string | null = null
  try {
    const entitlements = await getEntitlements(clerkOrgId)
    if (!entitlements.stripeCustomerId) {
      throw new CheckoutValidationError(
        'There is no billing account for this organization yet. Choosing a plan creates one.',
      )
    }
    const stripe = createStripeClient()
    const base = await returnBase()
    // The configuration is ours, in code (portal-config.ts): plan switching,
    // cancel at period end, invoices, card updates. Passing it explicitly
    // means the portal never depends on whatever the dashboard's default
    // happens to be.
    const configuration = await ensurePortalConfiguration(stripe)
    const session = await stripe.billingPortal.sessions.create({
      customer: entitlements.stripeCustomerId,
      configuration: configuration.id,
      return_url: `${base}${PAGE}`,
    })
    portalUrl = session.url
  } catch (err) {
    if (err instanceof CheckoutValidationError) {
      failure = err.message
    } else {
      logError('billing.portal.failed', 'failed', { error: errorName(err) })
      failure =
        'The billing portal could not be opened. Try again in a moment; if it keeps failing, tell us on the Get Help page.'
    }
  }

  if (failure !== null) {
    redirect(`${PAGE}?${new URLSearchParams({ error: failure })}`)
  }
  redirect(portalUrl!)
}

/**
 * Adds or removes the AI Chat add on on a Basic subscription, in app,
 * because Stripe's portal cannot manage a second subscription item. The
 * subscription is edited directly with prorations; the WEBHOOK remains the
 * entitlement writer (the edit fires customer.subscription.updated, and the
 * screen shows pending until it lands, the checkout pattern exactly).
 */
export async function setAiAddonAction(formData: FormData): Promise<void> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)
  const { orgId: clerkOrgId } = await auth()
  if (!clerkOrgId) redirect('/select-org')

  const enable = formData.get('addon') === 'enable'

  let failure: string | null = null
  try {
    const entitlements = await getEntitlements(clerkOrgId)
    if (entitlements.paidPlan !== 'basic' || !entitlements.stripeSubscriptionId) {
      throw new CheckoutValidationError(
        'The AI Chat add on attaches to an active Basic plan. Pro and Business already include managed AI answers.',
      )
    }
    if (entitlements.status !== 'active') {
      throw new CheckoutValidationError(
        'Sort the payment state out under Manage billing first, then change the add on.',
      )
    }
    // Adding is a purchase, and a waiver that gives the plan leaves nothing
    // to buy. The confirm page may have been opened before the waiver was
    // granted, so the rule is held here. Removing is never refused: it is
    // how an organization stops paying for what it no longer needs.
    if (enable && coveredByWaiver(entitlements)) {
      throw new CheckoutValidationError(WAIVED_ADDON_NOT_ADDED)
    }

    const stripe = createStripeClient()
    const sub = await stripe.subscriptions.retrieve(entitlements.stripeSubscriptionId)
    const change = aiAddonChange(
      sub.items.data.map((item) => ({ id: item.id, lookupKey: item.price.lookup_key })),
      enable,
    )

    if (change.op === 'add') {
      const { data: prices } = await stripe.prices.list({
        lookup_keys: [AI_ADDON_PRICE_LOOKUP_KEY],
        limit: 1,
      })
      const price = prices[0]
      if (!price) throw new Error('add on price missing; run npm run stripe:seed')
      await stripe.subscriptions.update(sub.id, {
        items: [{ price: price.id, quantity: 1 }],
        proration_behavior: 'create_prorations',
      })
    } else if (change.op === 'remove') {
      await stripe.subscriptions.update(sub.id, {
        items: [{ id: change.itemId, deleted: true }],
        proration_behavior: 'create_prorations',
      })
    }
    // noop falls through: the subscription already matches, and the screen
    // simply shows the state it is in.
  } catch (err) {
    if (err instanceof CheckoutValidationError) {
      failure = err.message
    } else {
      logError('billing.addon.failed', 'failed', { error: errorName(err) })
      failure =
        'The add on change did not go through and nothing was charged. Try again in a moment; if it keeps failing, tell us on the Get Help page.'
    }
  }

  if (failure !== null) {
    redirect(`${PAGE}?${new URLSearchParams({ error: failure })}`)
  }
  redirect(`${PAGE}?addon=${enable ? 'adding' : 'removing'}`)
}

/**
 * Schedules or unschedules cancellation at period end (the in app cancel
 * door). Reached only through the confirmation page, which has already said
 * what happens and when in real dates and dollars: the no single click moves
 * money rule covers stopping and restarting money alike. The WEBHOOK remains
 * the entitlement writer: this edit fires customer.subscription.updated,
 * which lands cancel_at_period_end in org_billing (migration 025), and the
 * screen shows pending until it does. Stripe's portal cancel writes the very
 * same flag through the very same webhook, so both doors read back
 * identically.
 */
export async function setCancelAtPeriodEndAction(formData: FormData): Promise<void> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)
  const { orgId: clerkOrgId } = await auth()
  if (!clerkOrgId) redirect('/select-org')

  const op = String(formData.get('ending') ?? '')
  let failure: string | null = null
  let done: 'scheduled' | 'resumed' | null = null
  try {
    if (op !== 'schedule' && op !== 'resume') {
      throw new CheckoutValidationError('That is not a change this page can make.')
    }
    const entitlements = await getEntitlements(clerkOrgId)
    if (entitlements.paidPlan === 'free' || !entitlements.stripeSubscriptionId) {
      throw new CheckoutValidationError(
        'There is no subscription on this organization to change.',
      )
    }
    const stripe = createStripeClient()
    await stripe.subscriptions.update(entitlements.stripeSubscriptionId, {
      cancel_at_period_end: op === 'schedule',
    })
    done = op === 'schedule' ? 'scheduled' : 'resumed'
  } catch (err) {
    if (err instanceof CheckoutValidationError) {
      failure = err.message
    } else {
      logError('billing.cancel.failed', 'failed', { error: errorName(err) })
      failure =
        'The change could not be made and nothing about your plan moved. Try again in a moment; if it keeps failing, tell us on the Get Help page.'
    }
  }

  if (failure !== null) {
    redirect(`${PAGE}?${new URLSearchParams({ error: failure })}`)
  }
  redirect(`${PAGE}?ending=${done}`)
}
