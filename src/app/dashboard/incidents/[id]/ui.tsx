import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import type { TicketStatus } from '@/lib/db/types'

import {
  CRUMB,
  LAST_ROW,
  MORE,
  PILL,
  ROW_NAME,
  ScreenHead,
  ScreenPage,
  SectionHead,
  TablePanel,
  TD,
  TD_EMPTY,
  TH,
} from '../../_shell/table'
import { TicketStatusBadge } from '../../tickets/ui'
import { IncidentBadge, lastedWords, outageDetail, whenLabel } from '../ui'

/**
 * One outage: the record of a system going down and coming back. The list of
 * what happened is the point of the page. Every line on it was written by
 * Talvext when it happened and nobody can edit or remove one.
 *
 * Presentation only. The page fetches and decides.
 *
 * Every time is said on the organization's clock and every length of time
 * in whole words, both as the Outages list says them, so an outage reads
 * the same on the list and here.
 */

export type OutageScreenProps = {
  outage: {
    systemId: string
    systemName: string
    /** Empty when the system has since been deleted. */
    systemUrl: string
    open: boolean
    openedAt: string
    resolvedAt: string | null
  }
  /** Now, for "today" and for how long an open outage has been going. */
  nowMs: number
  /** The organization clock every time here is said on. */
  timeZone: string
  /** Oldest first. */
  events: ReadonlyArray<{
    id: string
    type: string
    at: string
    detail: string | null
  }>
  /** The IT team may open a ticket about the outage. */
  isAdmin: boolean
  /** Where the ticket form opens, already filled in from this outage. */
  createTicketHref: string
  /** Tickets opened about this outage, newest first. */
  tickets: ReadonlyArray<{ id: string; title: string; status: TicketStatus }>
}

/**
 * What each recorded event is called here, and whether it is the system
 * going down or coming back. The page says systems and outages, so these are
 * this screen's own words for the four events.
 */
const EVENT_WORDS: Record<string, { label: string; tone: 'down' | 'up' }> = {
  opened: { label: 'Outage began', tone: 'down' },
  reopened: { label: 'Down again', tone: 'down' },
  recovered: { label: 'System came back', tone: 'up' },
  resolved: { label: 'Outage resolved', tone: 'up' },
}

const TABLE = 'w-full border-collapse text-[14px]'

/** One named fact in the strip. Goes inside the <dl>. */
function Fact({
  name,
  className = '',
  children,
}: {
  name: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={`min-w-0 border-t border-l border-white/8 px-4 py-3 ${className}`}>
      <dt className="text-[12.5px] text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 text-[15px] font-semibold text-foreground">{children}</dd>
    </div>
  )
}

export function OutageScreen({
  outage,
  nowMs,
  timeZone,
  events,
  isAdmin,
  createTicketHref,
  tickets,
}: OutageScreenProps) {
  const when = (iso: string) => (
    <time dateTime={iso}>{whenLabel(iso, nowMs, timeZone)}</time>
  )
  // How long it has been going, or how long it lasted.
  const startMs = Date.parse(outage.openedAt)
  const duration = lastedWords(
    outage.open || outage.resolvedAt === null
      ? Math.max(0, nowMs - startMs)
      : Date.parse(outage.resolvedAt) - startMs,
  )
  return (
    <ScreenPage>
      <p className={CRUMB}>
        <Link href="/dashboard/incidents" className={MORE}>
          Outages
        </Link>{' '}
        <span aria-hidden>/</span> {outage.systemName}
      </p>

      <ScreenHead
        title={outage.systemName}
        sentence={
          <span className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <IncidentBadge status={outage.open ? 'open' : 'resolved'} />
            <span>
              {outage.open
                ? `Down for ${duration} so far.`
                : `It lasted ${duration}.`}
            </span>
          </span>
        }
      >
        {isAdmin ? (
          <Link href={createTicketHref} className={PILL}>
            Open a ticket about this
          </Link>
        ) : null}
      </ScreenHead>

      <section aria-labelledby="facts-title" className="glass-panel mt-5">
        <h2 id="facts-title" className="sr-only">
          About this outage
        </h2>
        <dl className="-mt-px -ml-px grid grid-cols-2 lg:grid-cols-4">
          <Fact name="System" className="col-span-full">
            <Link href={`/dashboard/monitors/${outage.systemId}`} className={MORE}>
              {outage.systemName}
            </Link>
            {outage.systemUrl ? (
              <span className="mt-0.5 block text-[13px] font-normal break-all text-muted-foreground">
                {outage.systemUrl}
              </span>
            ) : null}
          </Fact>
          <Fact name="Began">{when(outage.openedAt)}</Fact>
          <Fact name={outage.open ? 'Going for' : 'Lasted'}>{duration}</Fact>
          <Fact name="Resolved" className="max-lg:col-span-full lg:col-span-2">
            {outage.resolvedAt ? when(outage.resolvedAt) : 'Not yet'}
          </Fact>
        </dl>
      </section>

      <section aria-labelledby="timeline-title">
        <SectionHead id="timeline-title" title="What happened" />
        <p className="mt-1 text-[13px] text-muted-foreground">
          Written by Talvext as it happened, oldest first.
        </p>
        <TablePanel>
          <table aria-labelledby="timeline-title" className={TABLE}>
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  When
                </th>
                <th scope="col" className={TH}>
                  What
                </th>
                <th scope="col" className={`${TH} max-lg:hidden`}>
                  Details
                </th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr className={LAST_ROW}>
                  <td colSpan={3} className={`${TD_EMPTY} py-5`}>
                    Nothing is recorded for this outage.
                  </td>
                </tr>
              ) : (
                events.map((event) => {
                  // An event this screen has no words for is shown under the
                  // name it was stored with, as something going wrong.
                  const words = EVENT_WORDS[event.type] ?? {
                    label: event.type,
                    tone: 'down' as const,
                  }
                  // Stored before the product said "system" and "outage",
                  // or after: either way it reads in today's words.
                  const detail = outageDetail(event.detail)
                  return (
                    <tr key={event.id} className={LAST_ROW}>
                      <td className={`${TD} text-secondary-foreground sm:whitespace-nowrap`}>
                        {when(event.at)}
                      </td>
                      <td className={TD}>
                        <StatusText
                          tone={words.tone}
                          label={words.label}
                          size={10}
                          className="text-[13px] font-semibold"
                        />
                        {/* On a narrow screen the detail has no column of its
                            own, so it sits under the event it explains. */}
                        {detail ? (
                          <p className="mt-px text-[13px] text-muted-foreground lg:hidden">
                            {detail}
                          </p>
                        ) : null}
                      </td>
                      <td className={`${TD} text-[13px] text-muted-foreground max-lg:hidden`}>
                        {detail ?? ''}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </TablePanel>
      </section>

      {isAdmin || tickets.length > 0 ? (
        <section aria-labelledby="tickets-title">
          <SectionHead id="tickets-title" title="Tickets about this outage" />
          {/* An invitation, so it goes once there is a ticket to show. */}
          {isAdmin && tickets.length === 0 ? (
            <p className="mt-1 text-[13px] text-muted-foreground">
              Open a ticket to track the work this outage needs. It stays
              linked here.
            </p>
          ) : null}
          <TablePanel>
            <table aria-labelledby="tickets-title" className={TABLE}>
              <thead>
                <tr>
                  <th scope="col" className={TH}>
                    Ticket
                  </th>
                  <th scope="col" className={TH}>
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {tickets.length === 0 ? (
                  <tr className={LAST_ROW}>
                    <td colSpan={2} className={`${TD_EMPTY} py-5`}>
                      No tickets about this outage yet.
                    </td>
                  </tr>
                ) : (
                  tickets.map((ticket) => (
                    <tr key={ticket.id} className={LAST_ROW}>
                      <td className={TD}>
                        <Link href={`/dashboard/tickets/${ticket.id}`} className={ROW_NAME}>
                          {ticket.title}
                        </Link>
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <TicketStatusBadge status={ticket.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TablePanel>
        </section>
      ) : null}
    </ScreenPage>
  )
}
