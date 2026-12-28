import type { Entitlements } from './entitlements'
import { projectPlan } from './plan-projection'

/**
 * What the billing screen says about a waived plan (migration 033,
 * docs/DECISIONS.md 2026-12-27), as sentences. Pure, so the wording and the
 * conditions around it are unit tested without rendering a page that needs a
 * signed in session.
 *
 * The screen's job here is to tell the truth in both directions: a waived
 * organization is not asked to pay, and an organization that is waived AND
 * still paying is told that it is, and that it need not.
 *
 * Type imports only: the entitlements module is server only, and this one is
 * also read by the audit log's display helpers.
 */

/** A plan's name as the product spells it: "pro" is "Pro". The billing
 * screen's own PLAN_NAMES says the same thing; a test pins the two together.
 * Takes a string because the audit log and the operator script hold the plan
 * as the database stores it. */
export function planLabel(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1)
}

/**
 * A waiver's end as a calendar date with its year: "June 30, 2027". In UTC,
 * like every server rendered time in the app, so the page never depends on
 * where the server runs. Empty for a value that is not a date.
 */
export function formatWaiverDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

export type WaiverView = {
  /**
   * True when the waiver is what gives the plan on screen, or gives the same
   * plan the organization also pays for. False when the paid plan is the
   * higher of the two and the waiver only stands behind it.
   */
  covers: boolean
  /** Who waived it and until when. One or two short sentences. */
  term: string
  /** Anything else the organization should know, one sentence group each.
   * Empty when the term says it all. */
  notes: string[]
}

type WaiverFacts = Pick<
  Entitlements,
  | 'plan'
  | 'paidPlan'
  | 'waiver'
  | 'aiAnswersIncluded'
  | 'cancelAtPeriodEnd'
  | 'currentPeriodEnd'
>

/**
 * True when a waiver in force gives the plan the organization is on, so
 * there is nothing for it to buy. The billing screen hides its offers on
 * this, and the checkout and add on actions refuse on the same answer, so a
 * form opened before the waiver was granted cannot buy what the waiver
 * already covers (docs/DECISIONS.md 2026-12-28).
 */
export function coveredByWaiver(entitlements: Pick<Entitlements, 'plan' | 'waiver'>): boolean {
  return entitlements.waiver !== null && entitlements.waiver.plan === entitlements.plan
}

/** The waiver as the billing screen words it, or null with no waiver in
 * force. `now` is a parameter so what happens after an end date can be
 * tested without a clock. */
export function waiverView(entitlements: WaiverFacts, now: Date = new Date()): WaiverView | null {
  const { waiver } = entitlements
  if (!waiver) return null

  const until = waiver.endsAt ? formatWaiverDate(waiver.endsAt) : ''
  const paying = entitlements.paidPlan !== 'free'

  if (!coveredByWaiver(entitlements)) {
    // The organization pays for more than the waiver gives. Nothing about its
    // plan comes from the waiver today, so the screen stays the paid screen
    // and says in one line that the waiver is there.
    const name = planLabel(waiver.plan)
    return {
      covers: false,
      term: until
        ? `A waiver for the ${name} plan is also in place until ${until}. It keeps this organization on ${name} if the subscription ends before then.`
        : `A waiver for the ${name} plan is also in place, with no end date. It keeps this organization on ${name} if the subscription ends.`,
      notes: [],
    }
  }

  const notes: string[] = []

  if (until) {
    // What is left once the waiver ends: the paid plan, but only if the
    // subscription is still running then. One already scheduled to end
    // first leaves nothing behind it.
    const { afterWaiver } = projectPlan(entitlements, now)
    notes.push(
      afterWaiver !== null && afterWaiver !== 'free'
        ? `After ${until} this organization stays on the ${planLabel(afterWaiver)} plan it pays for.`
        : `After ${until} this organization moves to the Free tier. Nothing is deleted.`,
    )
  }

  if (entitlements.aiAnswersIncluded === 0) {
    notes.push(
      'Managed AI answers are not part of the waiver. The assistant runs on your own AI provider key, and that provider bills you for what you use.',
    )
  }

  if (paying && !entitlements.cancelAtPeriodEnd) {
    // "Keep the plan" is only true for as long as the waiver runs, so a
    // waiver with an end date says so.
    const keep = until
      ? `You still have a paid subscription. The waiver covers the plan until ${until}, so you can cancel the subscription under Manage billing and keep the plan until then.`
      : 'You still have a paid subscription. The waiver covers the plan, so you can cancel the subscription under Manage billing and keep the plan.'
    notes.push(
      !waiver.managedAi && entitlements.aiAnswersIncluded > 0
        ? `${keep} Your managed AI answers come from the subscription and would stop with it.`
        : keep,
    )
  }

  return {
    covers: true,
    term: until ? `Waived by Talvext until ${until}.` : 'Waived by Talvext. No end date.',
    notes,
  }
}
