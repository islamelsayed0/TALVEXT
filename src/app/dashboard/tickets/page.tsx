import {
  describeOwnership,
  filterTickets,
  getTicketViewer,
  isTerminalTicketStatus,
  listTicketsForRequester,
  listTicketsWithPeople,
  MEMBER_LIST_TERMINAL_DAYS,
  needsOwner,
  parseTicketListFilter,
  ticketListFilterQuery,
} from '@/lib/db/tickets'
import type { TicketStatus } from '@/lib/db/types'
import { getOrgTimezone } from '@/lib/db/usage'

import { summarizeTickets } from '../_overview/lib'
import { requestLine } from '../_staff/lib'
import { takeTicketAction } from './actions'
import {
  hiddenNote,
  MyRequestsScreen,
  myRequestsSentence,
  QUEUE_FILTERS,
  queueSentence,
  sameFilter,
  ticketNote,
  TicketsScreen,
} from './ui'
import { ticketWhen } from './when'

export const metadata = { title: 'Tickets — Talvext' }

const LIST = '/dashboard/tickets'
/** Where a new ticket or request starts: the one text box on Get support. */
const NEW = '/dashboard/help'

/**
 * The ticket queue (Phase 1 Task 3 data). RLS applies the role rule: an admin
 * sees every request in the org, a member sees only their own. Admins get the
 * queue (TicketsScreen); members get their own list (MyRequestsScreen). This
 * file fetches and decides; ./ui draws. All real data.
 *
 * Two people on a row of the queue. "From" is who asked. "Who has it" is the
 * admin who took the ticket (migration 031), or "Nobody yet" with the button
 * to take it; that column is the answer to the question a small team
 * otherwise settles in the hallway.
 */
export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''

  const viewer = await getTicketViewer()

  const nowMs = new Date().getTime()
  /** When something happened, on the organization clock: the time of day
   * for today, the date for any other day. The ticket's own page reads from
   * the same helper. */
  const when = (iso: string, timeZone: string) => ticketWhen(iso, nowMs, timeZone)

  // The requester's list has its own rule (settled longer than a week, or
  // removed by hand, drops off) so it takes its own query. Admin lists are
  // untouched by both: every ticket, forever.
  if (!viewer.isAdmin) {
    const showAll = typeof sp.show === 'string' && sp.show === 'all'
    const [{ tickets: mine, hiddenCount }, { timezone: timeZone }] =
      await Promise.all([
        listTicketsForRequester(showAll, nowMs),
        getOrgTimezone(),
      ])
    const counts = summarizeTickets(mine, nowMs, timeZone)
    // With everything shown, the hidden ones are among the rows.
    const recent = showAll ? mine.length - hiddenCount : mine.length
    const everything = showAll ? mine.length : mine.length + hiddenCount
    return (
      <MyRequestsScreen
        sentence={myRequestsSentence({
          shown: mine.length,
          hidden: hiddenCount,
          open: counts.open + counts.inProgress,
          showAll,
        })}
        // Nothing is deleted and nothing moves. The choice changes what is on
        // screen and not what exists.
        tabs={
          everything === 0
            ? null
            : [
                {
                  key: 'recent',
                  label: 'Recent',
                  count: recent,
                  href: LIST,
                  current: !showAll,
                },
                {
                  key: 'all',
                  label: 'All',
                  count: everything,
                  href: `${LIST}?show=all`,
                  current: showAll,
                },
              ]
        }
        rows={mine.map((t) => {
          const line = requestLine(t, nowMs, timeZone)
          return {
            id: t.id,
            title: t.title,
            tone: line.tone,
            status: line.label,
            updated: when(t.updated_at, timeZone),
            updatedIso: t.updated_at,
          }
        })}
        note={showAll ? null : hiddenNote(hiddenCount, MEMBER_LIST_TERMINAL_DAYS)}
        newHref={NEW}
      />
    )
  }

  const filter = parseTicketListFilter({
    status: asString(sp.status),
    who: asString(sp.who),
  })
  const [tickets, { timezone: timeZone }] = await Promise.all([
    listTicketsWithPeople(),
    getOrgTimezone(),
  ])
  // "Resolved today" is the organization's own day, the clock the Since
  // column is written on.
  const counts = summarizeTickets(tickets, nowMs, timeZone)
  const rows = filterTickets(tickets, filter)
  // Set by the take action when somebody else got there a moment earlier.
  const lostRace = asString(sp.notice) === 'already_taken'

  return (
    <TicketsScreen
      sentence={queueSentence({
        total: tickets.length,
        open: counts.open,
        inProgress: counts.inProgress,
        nobody: tickets.filter(needsOwner).length,
        resolvedToday: counts.resolvedToday,
      })}
      // Each count is the number of rows its view would list, counted from
      // the whole queue, so a count never changes with the view that is open.
      tabs={QUEUE_FILTERS.map((view) => ({
        key: view.key,
        label: view.label,
        count: filterTickets(tickets, view.filter).length,
        href: `${LIST}${ticketListFilterQuery(view.filter)}`,
        current: sameFilter(view.filter, filter),
      }))}
      filter={filter}
      rows={rows.map((t) => ({
        id: t.id,
        title: t.title,
        note: ticketNote(t.title, t.description),
        status: t.status as TicketStatus,
        from: t.requesterName,
        via: t.incident_id
          ? 'Raised for an outage'
          : t.conversation_id
            ? 'Raised in a chat'
            : null,
        ownership: describeOwnership(t, viewer, t.ownerName),
        settled: isTerminalTicketStatus(t.status),
        since: when(t.created_at, timeZone),
        sinceIso: t.created_at,
      }))}
      lostRace={lostRace}
      newHref={NEW}
      takeAction={takeTicketAction}
    />
  )
}
