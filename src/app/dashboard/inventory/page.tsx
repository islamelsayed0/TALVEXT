import { requireAdmin } from '@/lib/auth/org-viewer'
import { listInventoryItems } from '@/lib/db/inventory'

import { InventoryScreen } from './screens'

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
  // the unfiltered set for the headline so it never loses meaning while a
  // filter is active.
  const [items, all] = await Promise.all([
    listInventoryItems({ q: q || undefined, lowOnly }),
    listInventoryItems(),
  ])

  return <InventoryScreen items={items} all={all} q={q} lowOnly={lowOnly} />
}
