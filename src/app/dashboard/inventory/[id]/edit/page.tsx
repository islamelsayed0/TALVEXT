import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { getInventoryItem } from '@/lib/db/inventory'

import { updateInventoryItemAction } from '../../actions'
import { InventoryFormScreen } from '../../screens'
import { inventoryFormDefaults } from '../../ui'

export const metadata = { title: 'Edit inventory item — Talvext' }

/**
 * Edit an item or head to deletion. The stock mark above the form reflects
 * the stored row; saving a quantity change lands back on the list where the
 * fresh derivation shows.
 */
export default async function EditInventoryItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()

  const { id } = await params
  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''

  const item = await getInventoryItem(id)
  if (!item) notFound()

  const hasRoundTrip = asString(sp.error) !== ''
  const defaults = hasRoundTrip
    ? {
        name: asString(sp.name),
        itemNumber: asString(sp.item_number),
        serialNumber: asString(sp.serial_number),
        location: asString(sp.location),
        quantity: asString(sp.quantity),
        minStock: asString(sp.min_stock),
        buyUrl: asString(sp.buy_url),
        notes: asString(sp.notes),
      }
    : inventoryFormDefaults(item)

  return (
    <InventoryFormScreen
      title="Edit item"
      subtitle={item.name}
      action={updateInventoryItemAction}
      submitLabel="Save changes"
      cancelHref="/dashboard/inventory"
      error={asString(sp.error) || undefined}
      defaults={defaults}
      item={item}
    />
  )
}
