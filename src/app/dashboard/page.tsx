import { requireAdmin } from '@/lib/auth/org-viewer'
import { resolveUserNames } from '@/lib/auth/user-names'
import { readSweepHeartbeat } from '@/lib/db/heartbeat'
import { listIncidents, RESOLVED_LIMIT } from '@/lib/db/incidents'
import { listMonitorsWithStats } from '@/lib/db/monitors'
import { listTickets } from '@/lib/db/tickets'
import { getOrgTimezone } from '@/lib/db/usage'
import { sweepIsStale } from '@/lib/monitoring/heartbeat'

import {
  buildHandledToday,
  buildNeedsYou,
  checkedLabel,
  inProgressCount,
  todayHeadline,
  unconfirmedDown,
} from './_today/lib'
import { TodayView } from './_today/ui'
import { monitorStatus } from './monitors/ui'

export const metadata = { title: 'Today — Talvext' }

/**
 * Today: the admin home. It answers one question within five seconds, which is
 * whether anything needs the IT person, and then shows what was handled today
 * without them.
 *
 * One list, whatever the source: a system that is down, then a request nobody
 * has picked up. Everything is real data from the org scoped layer, so RLS has
 * filtered every row before this component sees it. Nothing here has a value
 * without a source: fixes, fix levels and anything a helper on the computer
 * would report are absent until that helper exists, not faked.
 *
 * The pages this screen draws from (incidents, tickets, monitors) are
 * unchanged and one link away.
 */
export default async function TodayPage() {
  await requireAdmin()

  const nowMs = new Date().getTime()

  const [monitors, incidents, tickets, sweep, { timezone: timeZone }] =
    await Promise.all([
      listMonitorsWithStats(),
      listIncidents(),
      // Only unfinished tickets, asked for by status. The whole table would
      // be cut off at the API row limit for a long lived organization, and an
      // open ticket lost that way would let this page say nobody is waiting.
      Promise.all([listTickets('open'), listTickets('in_progress')]).then(
        ([open, inProgress]) => [...open, ...inProgress],
      ),
      readSweepHeartbeat(nowMs),
      getOrgTimezone(),
    ])

  const needsYou = buildNeedsYou({
    openIncidents: incidents.open,
    tickets,
  })
  const down = needsYou.filter((i) => i.kind === 'incident').length
  const waiting = needsYou.length - down
  const inProgress = inProgressCount({
    tickets,
    openIncidentIds: incidents.open.map((i) => i.id),
  })

  const watching = unconfirmedDown({
    monitors: monitors.map((m) => ({
      id: m.id,
      name: m.name,
      status: monitorStatus(m),
    })),
    openIncidentMonitorIds: incidents.open.map((i) => i.monitor_id),
  })

  const handled = buildHandledToday({
    resolvedIncidents: incidents.resolved,
    nowMs,
    timeZone,
    fetchLimit: RESOLVED_LIMIT,
  })

  // Staleness suppresses the headline rather than decorating it. Every monitor
  // keeps its last known status when the sweep dies, so without this the page
  // would say "All calm" from data hours old.
  const stale = sweepIsStale(sweep)
  const headline = todayHeadline({
    down,
    waiting,
    inProgress,
    handled: handled.items.length,
    handledCapped: handled.capped,
    watching,
    monitors: monitors.length,
    sweepStale: stale,
  })

  // Who asked, for the requests on the page. A name that cannot be resolved
  // is simply left out; the card then says only when it was asked.
  const names = await resolveUserNames(
    needsYou.map((i) => (i.kind === 'ticket' ? i.submittedBy : null)),
  )

  return (
    <TodayView
      headline={headline}
      needsYou={needsYou}
      names={names}
      checked={monitors.length === 0 ? null : checkedLabel(sweep)}
      watching={watching}
      inProgress={inProgress}
      handled={handled}
      noMonitors={monitors.length === 0}
      stale={stale}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
