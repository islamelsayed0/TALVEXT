import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { getMonitor } from '@/lib/db/monitors'
import { DeleteMonitorScreen } from '../../screens'

export const metadata = { title: 'Delete monitor — Talvext' }

/** The confirmation for deletion: its own page, fully server side. */
export default async function DeleteMonitorPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  await requireAdmin()

  const { id } = await params
  const monitor = await getMonitor(id)
  if (!monitor) notFound()

  return <DeleteMonitorScreen monitor={monitor} />
}
