import { redirect } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { listAwsConnections } from '@/lib/db/aws'

import { AwsDisconnectScreen } from '../../../_costs/ui'

export const metadata = { title: 'Disconnect AWS — Talvext' }

/**
 * The confirm step before a disconnect (the release address idiom: nothing
 * that removes a connection happens on a single click). No plan check: an
 * org whose plan lapsed can still take its connection back out.
 */
export default async function DisconnectAwsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  await requireAdmin()

  const id = typeof sp.id === 'string' ? sp.id : ''
  const connection = (await listAwsConnections()).find((c) => c.id === id)
  if (!connection) redirect('/dashboard/costs')

  return <AwsDisconnectScreen connectionId={connection.id} accountId={connection.accountId} />
}
