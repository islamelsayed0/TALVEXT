import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { getEntitlements } from '@/lib/billing/entitlements'
import { getAwsFederationTrust } from '@/lib/db/aws'

import { AwsConnectScreen } from '../../../_costs/ui'

export const metadata = { title: 'Connect AWS — Talvext' }

/**
 * The connect step for AWS cost monitoring. Admin only, and only on a plan
 * that includes cloud costs: anyone else is sent back to the costs page,
 * which explains why. The action checks both again, because a form can be
 * posted without this page.
 *
 * AWS is connected without a password or not at all. The trust is read from
 * a real platform token for this organization; where the deployment cannot
 * issue one it is null, and the screen says AWS cannot be connected here
 * instead of showing a form that could never succeed.
 */
export default async function ConnectAwsPage() {
  await requireAdmin()

  const { orgId } = await auth()
  const entitlements = orgId ? await getEntitlements(orgId) : null
  if (!entitlements?.cloudCosts) redirect('/dashboard/costs')

  return <AwsConnectScreen trust={await getAwsFederationTrust()} />
}
