import { requireAdmin } from '@/lib/auth/org-viewer'
import { isLowStock, listInventoryItems } from '@/lib/db/inventory'
import { getOrgTimezone } from '@/lib/db/usage'

import { InventoryScreen } from './ui'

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

  // Two reads, the articles construction: the narrowed rows to show, and
  // the unfiltered set for the header counts so they never lose meaning
  // while a filter is active. The timezone is for the day an item changed.
  const [items, all, { timezone: timeZone }] = await Promise.all([
    listInventoryItems({ q: q || undefined, lowOnly }),
    listInventoryItems(),
    getOrgTimezone(),
  ])
  const nowMs = new Date().getTime()

  return (
    <InventoryScreen
      items={items}
      total={all.length}
      low={all.filter(isLowStock).length}
      q={q}
      lowOnly={lowOnly}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
