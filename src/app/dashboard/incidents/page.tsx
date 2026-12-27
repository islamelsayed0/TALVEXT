import { requireAdmin } from '@/lib/auth/org-viewer'
import { listIncidents, RESOLVED_LIMIT } from '@/lib/db/incidents'
import { getOrgTimezone } from '@/lib/db/usage'

import { OutagesScreen, parseOutagesTab, resolvedWithin } from './ui'

export const metadata = { title: 'Outages — Talvext' }

/**
 * The Outages screen. Server component: rows come through the org scoped
 * layer, so RLS has filtered them. The outages still open, and behind the
 * other filter the ones that ended this week. Everything shown is real: the
 * system, when it went down, how long for, and how often it came back and
 * fell over again. Who has an outage, the tickets about it and a line saying
 * what is wrong have no data behind them on this page and are left out, not
 * faked. Admin only (requireAdmin); members never see outages.
 *
 * This file fetches and decides; the markup is OutagesScreen in ./ui.
 */
export default async function IncidentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()
  const [sp, { open, resolved }, { timezone: timeZone }] = await Promise.all([
    searchParams,
    listIncidents(),
    getOrgTimezone(),
  ])
  const nowMs = new Date().getTime()
  const fixed = resolvedWithin(resolved, nowMs)

  return (
    <OutagesScreen
      open={open}
      fixed={fixed}
      // The data layer returns only the most recent resolved outages. When
      // every one of them is from this week, older ones from this week may
      // have been cut off, so the count is a floor and the page says so.
      fixedCapped={
        resolved.length >= RESOLVED_LIMIT && fixed.length === resolved.length
      }
      tab={parseOutagesTab(sp.tab)}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
