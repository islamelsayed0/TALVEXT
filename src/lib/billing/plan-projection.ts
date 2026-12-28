import type { BillingPlan, Entitlements } from './entitlements'

/**
 * Which plan an organization will be on LATER, worked out in one place
 * (docs/DECISIONS.md 2026-12-28).
 *
 * Two screens tell an admin what happens when a subscription ends: the
 * cancel confirmation and the "scheduled to end" notice on the billing
 * screen. A waived organization has two clocks running, the paid period and
 * the waiver, and each screen used to guess from what is true today. Both
 * guesses could be wrong. A Pro subscriber with a Basic waiver was told
 * Free. A Basic subscriber whose Business waiver ends first was told
 * Business.
 *
 * So the question is asked properly, of both clocks:
 *
 *   afterSubscription  the plan the moment the paid period has ended and the
 *                      subscription with it. A waiver holds a plan then only
 *                      if it is still in force at that moment.
 *   afterWaiver        the plan the moment the waiver has ended. The paid
 *                      plan remains only if the subscription is still running
 *                      at that moment: not when it is already scheduled to
 *                      end first.
 *
 * Pure, and type imports only, so the pages and waiver-view.ts both use it
 * and the cases are unit tested without a session.
 */

type ProjectionFacts = Pick<
  Entitlements,
  'paidPlan' | 'waiver' | 'currentPeriodEnd' | 'cancelAtPeriodEnd'
>

export type PlanProjection = {
  afterSubscription: {
    plan: BillingPlan
    /** When a waiver is what holds that plan, the waiver's own end: an ISO
     * time, or null for no end date. Always null when the plan is free. */
    waivedUntil: string | null
  }
  /** null when there is no waiver, or the waiver has no end date. */
  afterWaiver: BillingPlan | null
}

function parseMs(iso: string | null): number | null {
  if (iso === null) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

export function projectPlan(facts: ProjectionFacts, now: Date = new Date()): PlanProjection {
  const { waiver } = facts
  const nowMs = now.getTime()
  // When the subscription would end if it were canceled: the end of the
  // period already paid for. A period end that is missing or already behind
  // us (the webhook has not written the new one yet) means "about now".
  const subscriptionEndMs = Math.max(parseMs(facts.currentPeriodEnd) ?? nowMs, nowMs)
  const waiverEndMs = waiver ? parseMs(waiver.endsAt) : null
  const waiverHasEnd = waiver !== null && waiver.endsAt !== null

  const waiverOutlastsSubscription =
    waiver !== null && (!waiverHasEnd || (waiverEndMs !== null && waiverEndMs > subscriptionEndMs))

  let afterWaiver: BillingPlan | null = null
  if (waiver !== null && waiverHasEnd) {
    const paying = facts.paidPlan !== 'free'
    const subscriptionEndsFirst =
      facts.cancelAtPeriodEnd && (waiverEndMs === null || subscriptionEndMs <= waiverEndMs)
    afterWaiver = paying && !subscriptionEndsFirst ? facts.paidPlan : 'free'
  }

  return {
    afterSubscription: waiverOutlastsSubscription
      ? { plan: waiver.plan, waivedUntil: waiver.endsAt }
      : { plan: 'free', waivedUntil: null },
    afterWaiver,
  }
}
