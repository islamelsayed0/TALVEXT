import { currentUser } from '@clerk/nextjs/server'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { resolveUserNames } from '@/lib/auth/user-names'
import { listAwsConnections, listAwsDailyCosts } from '@/lib/db/aws'
import { listAzureConnections, listAzureDailyCosts } from '@/lib/db/azure'
import { readSweepHeartbeat } from '@/lib/db/heartbeat'
import { listIncidents, RESOLVED_LIMIT } from '@/lib/db/incidents'
import { listInventoryItems } from '@/lib/db/inventory'
import { listMonitorsWithRecentChecks } from '@/lib/db/monitors'
import { listTickets } from '@/lib/db/tickets'
import { getOrgTimezone } from '@/lib/db/usage'
import { sweepIsStale } from '@/lib/monitoring/heartbeat'

import { localDay, pullState, summarizeCosts } from './_costs/lib'
import {
  attentionEmpty,
  attentionRows,
  attentionTabs,
  buildAttention,
  buildStrip,
  checkedLabel,
  cloudOverview,
  countSystems,
  filterAttention,
  greeting,
  lowStock,
  parseShow,
  recoveredToday,
  statusSentence,
  systemsOverview,
  unconfirmedDown,
  type CloudAccount,
} from './_home/lib'
import { DashboardHome } from './_home/ui'
import { summarizeTickets } from './_overview/lib'
import { monitorStatus } from './monitors/ui'

export const metadata = { title: 'Dashboard — Talvext' }

/**
 * The dashboard: the admin home. One sentence says whether anything is
 * wrong, one strip counts what there is, and one table lists what needs a
 * person: systems that are down, then requests nobody has picked up. Under
 * that, the systems with their recent checks, what is running low, and what
 * the cloud has cost this month when a cloud account is connected.
 *
 * Everything is real data from the org scoped layer, so RLS has filtered
 * every row before this component sees it. Nothing here has a value without
 * a source. Search, who a ticket belongs to and a board of who has what are
 * not on this page because they do not exist yet, and they are left out
 * rather than drawn empty.
 *
 * The pages this screen draws from are unchanged and one link away.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireAdmin()

  const nowMs = new Date().getTime()

  const [
    sp,
    user,
    monitors,
    incidents,
    tickets,
    items,
    azure,
    aws,
    sweep,
    { timezone: timeZone },
  ] = await Promise.all([
    searchParams,
    currentUser(),
    // The same rows the Systems page reads, with each system's recent checks
    // for the strip. One query, in place of the one without them.
    listMonitorsWithRecentChecks(),
    listIncidents(),
    // Only unfinished tickets, asked for by status. The whole table would
    // be cut off at the API row limit for a long lived organization, and an
    // open ticket lost that way would let this page say nobody is waiting.
    Promise.all([listTickets('open'), listTickets('in_progress')]).then(
      ([open, inProgress]) => [...open, ...inProgress],
    ),
    listInventoryItems(),
    listAzureConnections(),
    listAwsConnections(),
    readSweepHeartbeat(nowMs),
    getOrgTimezone(),
  ])

  const attention = buildAttention({ openIncidents: incidents.open, tickets })
  const show = parseShow(sp.show)
  const shown = filterAttention(attention, show)

  const statuses = monitors.map((m) => ({
    id: m.id,
    name: m.name,
    status: monitorStatus(m),
  }))
  const watching = unconfirmedDown({
    monitors: statuses,
    openIncidentMonitorIds: incidents.open.map((i) => i.monitor_id),
  })
  const recovered = recoveredToday({
    resolvedIncidents: incidents.resolved,
    nowMs,
    timeZone,
    fetchLimit: RESOLVED_LIMIT,
  })

  // The cloud tables are read only once an account is connected, and only
  // from the first of this month: the dashboard shows the month so far and
  // nothing older. An organization with no cloud account asks for nothing.
  const monthStart = `${localDay(nowMs, timeZone).slice(0, 7)}-01`
  const [azureRows, awsRows, names] = await Promise.all([
    azure.length > 0 ? listAzureDailyCosts(monthStart) : [],
    aws.length > 0 ? listAwsDailyCosts(monthStart) : [],
    // Who asked, for the requests on the page. A name that cannot be
    // resolved is said as "A member".
    resolveUserNames(
      shown.map((i) => (i.kind === 'ticket' ? i.submittedBy : null)),
    ),
  ])
  const accounts: CloudAccount[] = [
    ...azure.map((c) => ({
      cloud: 'azure' as const,
      id: c.subscriptionId,
      connection: c,
      rows: azureRows.filter((r) => r.subscription_id === c.subscriptionId),
    })),
    ...aws.map((c) => ({
      cloud: 'aws' as const,
      id: c.accountId,
      connection: c,
      rows: awsRows.filter((r) => r.account_id === c.accountId),
    })),
  ].map(({ cloud, id, connection, rows }) => {
    const summary = summarizeCosts({ rows, nowMs, timeZone })
    return {
      cloud,
      id,
      currency: summary.currency,
      // No row for this month is "not reported yet", never zero.
      monthToDate: summary.latestDay === null ? null : summary.monthToDate,
      budget: connection.monthlyBudget,
      pull: pullState(connection, nowMs),
    }
  })
  const cloud = cloudOverview(accounts, timeZone)

  const stock = lowStock(items)
  const ticketCounts = summarizeTickets(tickets, nowMs, timeZone)

  // Staleness suppresses the sentence rather than decorating it. Every
  // monitor keeps its last known status when the sweep dies, so without this
  // the page would say nothing is down from data hours old.
  const stale = sweepIsStale(sweep)
  const down = attention.filter((i) => i.kind === 'incident').length

  return (
    <DashboardHome
      greeting={greeting(nowMs, timeZone, user?.firstName ?? null)}
      sentence={statusSentence({
        down,
        waiting: attention.length - down,
        recovered: recovered.count,
        recoveredCapped: recovered.capped,
        watching,
        systems: countSystems(statuses.map((m) => m.status)),
        sweepStale: stale,
      })}
      checked={monitors.length === 0 ? null : checkedLabel(sweep)}
      strip={buildStrip({
        monitors: monitors.length,
        monitorsDown: statuses.filter((m) => m.status === 'down').length,
        openOutages: incidents.open.length,
        recovered,
        ticketsWaiting: ticketCounts.open,
        ticketsInProgress: ticketCounts.inProgress,
        items: stock.total,
        itemsLow: stock.low,
        cloud,
      })}
      tabs={attentionTabs(attention, show)}
      rows={attentionRows(shown, { names, nowMs, timeZone })}
      emptyText={attentionEmpty(show, stale)}
      addSystem={monitors.length === 0}
      systems={systemsOverview(
        monitors.map((m) => ({ ...m, status: monitorStatus(m) })),
      )}
      stock={stock}
      cloud={cloud}
    />
  )
}
