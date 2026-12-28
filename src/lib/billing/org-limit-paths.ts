/**
 * The one part of the dashboard that stays open to an admin whose
 * organization is outside their plan's allowance (docs/DECISIONS.md
 * 2026-12-28).
 *
 * The organization limit screen replaces every page of an organization a
 * person is over the limit for. It used to replace Billing too, and that is
 * the one page it must not: an admin has to be able to reach the
 * subscription that organization pays for, to manage it or to cancel it. The
 * Terms promise cancellation from the Billing page at any time (section
 * 9.4), and an organization nobody can cancel keeps being charged.
 *
 * No 'server-only' import: the gate that reads this is a client component,
 * because only the browser knows which page is showing inside a layout.
 */
export const BILLING_PATH = '/dashboard/settings/billing'

/** True for the Billing page and the pages under it (the cancel and add on
 * confirmations), and for nothing else. */
export function staysOpenOverLimit(pathname: string | null | undefined): boolean {
  if (!pathname) return false
  return pathname === BILLING_PATH || pathname.startsWith(`${BILLING_PATH}/`)
}
