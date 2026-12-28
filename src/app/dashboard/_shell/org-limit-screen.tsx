import Link from 'next/link'

import { BILLING_PATH } from '@/lib/billing/org-limit-paths'

/**
 * The clear screen the org count gate shows in place of a page (F13 PR 3,
 * docs/DECISIONS.md 2026-08-07). Rendered inside the shell on purpose: the
 * organization switcher in the header stays reachable, which is the way
 * back. Nothing about the org is deleted or locked for anyone else; this is
 * one person being over their own plan's allowance.
 *
 * An admin is also shown the way to this organization's Billing page, which
 * stays open to them (docs/DECISIONS.md 2026-12-28): a subscription this
 * organization pays for must stay reachable, to manage or to cancel.
 */
export function OrgLimitScreen({
  allowance,
  position,
  total,
  isAdmin = false,
}: {
  allowance: number
  position: number
  total: number
  isAdmin?: boolean
}) {
  return (
    <main
      id="main-content"
      className="mx-auto w-full max-w-[600px] flex-1 animate-fade-up px-8 pt-[64px] pb-[72px]"
    >
      <h1 className="text-title text-foreground">
        This organization is outside your plan
      </h1>
      <p className="mt-3 text-[14.5px] leading-relaxed text-muted-foreground">
        Your plan includes {allowance === 1 ? 'one organization' : `${allowance} organizations`},
        and you belong to {total}. By join date this is number {position}, so it
        sits outside the allowance. Nothing here has been deleted, and other
        members of this organization are not affected; it is just not open to
        you while you are over the limit.
      </p>
      <p className="mt-3 text-[14.5px] leading-relaxed text-muted-foreground">
        To work here: switch to one of your included organizations with the
        switcher above, and either upgrade it to Business (up to 10
        organizations, in Settings, then Billing) or leave an organization you
        no longer need.
      </p>
      {isAdmin ? (
        <p className="mt-3 text-[14.5px] leading-relaxed text-muted-foreground">
          Billing for this organization stays open to you as an admin. If it
          pays for a plan, you can manage or cancel that subscription on its{' '}
          <Link href={BILLING_PATH} className="text-link underline hover:text-foreground">
            Billing page
          </Link>
          .
        </p>
      ) : null}
      <p className="mt-6 text-[12px] text-quiet">
        Incident alerts for every organization keep running regardless. Limits
        never touch alerting.
      </p>
    </main>
  )
}
