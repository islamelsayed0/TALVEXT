import { requireAdmin } from '@/lib/auth/org-viewer'
import { listMonitorsWithRecentChecks } from '@/lib/db/monitors'
import { getOrgTimezone } from '@/lib/db/usage'

import { MonitorsScreen } from './screens'

export const metadata = { title: 'Monitors — Talvext' }

/**
 * The monitors list. Server component: rows come through the org scoped data
 * layer, so RLS has already filtered them to the active organization. The
 * recent checks strip is real check history; a monitor with no checks says
 * so. Admin only (requireAdmin). The page fetches and the screen decides.
 */
export default async function MonitorsPage() {
  await requireAdmin()
  const [monitors, { timezone: timeZone }] = await Promise.all([
    listMonitorsWithRecentChecks(),
    getOrgTimezone(),
  ])

  return (
    <MonitorsScreen
      monitors={monitors}
      nowMs={new Date().getTime()}
      timeZone={timeZone}
    />
  )
}
