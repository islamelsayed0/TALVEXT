import { requireAdmin } from '@/lib/auth/org-viewer'
import { isLowStock, listInventoryItems } from '@/lib/db/inventory'
import { getOrgTimezone } from '@/lib/db/usage'

import { InventoryScreen, inventoryView } from './ui'

export const metadata = { title: 'Inventory — Talvext' }

/**
 * The inventory list (F15). Admin only end to end: requireAdmin redirects a
 * member, the nav never offers them the route, and RLS refuses their
 * queries loudly regardless. Rows arrive low stock first then by name from
 * the data layer, so what needs reordering is always at the top.
 */
export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()

  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''
  const q = asString(sp.q)
  const lowOnly = asString(sp.low) === '1'

  // Two reads: everything the search matched, and the whole inventory. The
  // sentence under the page name counts the whole inventory, so it never
  // loses meaning while a search is on. The filters count inside the search,
  // so the number on a filter is the number of rows it shows. The timezone
  // is for the day an item changed.
  const [matched, all, { timezone: timeZone }] = await Promise.all([
    listInventoryItems({ q: q || undefined }),
    listInventoryItems(),
    getOrgTimezone(),
  ])
  const { items, found } = inventoryView(matched, lowOnly)
  const nowMs = new Date().getTime()

  return (
    <InventoryScreen
      items={items}
      total={all.length}
      low={all.filter(isLowStock).length}
      found={found}
      q={q}
      lowOnly={lowOnly}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
