import { auth } from '@clerk/nextjs/server'
import { redirect } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { getEntitlements } from '@/lib/billing/entitlements'
import { getFederationTrust, listAzureConnections } from '@/lib/db/azure'

import { defaultExpiry } from '../../_costs/lib'
import { ConnectScreen } from '../../_costs/ui'

export const metadata = { title: 'Connect Azure — Talvext' }

/**
 * The connect step for Azure cost monitoring. Admin only, and only on a plan
 * that includes cloud costs: anyone else is sent back to the costs page,
 * which explains why. The action checks both again, because a form can be
 * posted without this page.
 *
 * `from` is a connection's row id, used to replace an expiring password: the
 * three ids are filled in from that row, so the admin pastes one value. It
 * is the row id and not the subscription id so that no Azure identifier is
 * put in the address bar.
 */
export default async function ConnectAzurePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  await requireAdmin()

  const { orgId } = await auth()
  const entitlements = orgId ? await getEntitlements(orgId) : null
  if (!entitlements?.cloudCosts) redirect('/dashboard/costs')

  const from = typeof sp.from === 'string' ? sp.from : ''
  const existing = from
    ? ((await listAzureConnections()).find((c) => c.id === from) ?? null)
    : null

  return (
    <ConnectScreen
      initial={{
        subscriptionId: existing?.subscriptionId ?? '',
        tenantId: existing?.tenantId ?? '',
        clientId: existing?.clientId ?? '',
        expiresOn: '',
      }}
      defaultExpiry={defaultExpiry(new Date().getTime())}
      replacing={existing !== null}
      trust={await getFederationTrust()}
    />
  )
}
