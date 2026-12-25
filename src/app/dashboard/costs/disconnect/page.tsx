import { redirect } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { listAzureConnections } from '@/lib/db/azure'

import { DisconnectScreen } from '../../_costs/ui'

export const metadata = { title: 'Disconnect Azure — Talvext' }

/**
 * The confirm step before a disconnect (the release address idiom: nothing
 * that deletes a credential happens on a single click). No plan check: an
 * org whose plan lapsed can still take its credential back out.
 */
export default async function DisconnectAzurePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  await requireAdmin()

  const id = typeof sp.id === 'string' ? sp.id : ''
  const connection = (await listAzureConnections()).find((c) => c.id === id)
  if (!connection) redirect('/dashboard/costs')

  return (
    <DisconnectScreen
      connectionId={connection.id}
      subscriptionId={connection.subscriptionId}
      hasPassword={connection.authKind !== 'federated'}
    />
  )
}
