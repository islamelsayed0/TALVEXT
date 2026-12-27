import { requireAdmin } from '@/lib/auth/org-viewer'
import { listMonitorsWithRecentChecks } from '@/lib/db/monitors'
import { getOrgTimezone } from '@/lib/db/usage'

import { SystemsScreen, parseSystemsTab } from './ui'

export const metadata = { title: 'Systems — Talvext' }

/**
 * The Systems list. Server component: rows come through the org scoped data
 * layer, so RLS has already filtered them to the active organization. The
 * recent checks strip is real check history; a system with no checks says so.
 * Admin only (requireAdmin).
 *
 * This file fetches and decides; the markup is SystemsScreen in ./ui. The
 * `tab` search parameter narrows the list to one state and nothing else.
 */
export default async function MonitorsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()
  const [sp, monitors, { timezone: timeZone }] = await Promise.all([
    searchParams,
    listMonitorsWithRecentChecks(),
    getOrgTimezone(),
  ])

  return (
    <SystemsScreen
      systems={monitors}
      tab={parseSystemsTab(sp.tab)}
      nowMs={new Date().getTime()}
      timeZone={timeZone}
    />
  )
}
