import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { getInventoryItem } from '@/lib/db/inventory'

import { DeleteInventoryItemScreen } from '../../screens'

export const metadata = { title: 'Delete inventory item — Talvext' }

/** The confirmation for deletion: its own page, fully server side. */
export default async function DeleteInventoryItemPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  await requireAdmin()

  const { id } = await params
  const item = await getInventoryItem(id)
  if (!item) notFound()

  return <DeleteInventoryItemScreen item={item} />
}
